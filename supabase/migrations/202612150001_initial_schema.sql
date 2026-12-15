-- MGI All Stars: scoring, permissions, and public broadcast projection.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'judge' check (role in ('admin','judge')),
  display_name text not null default 'Judge',
  avatar_url text,
  enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.contestants (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  name text not null,
  country text not null,
  image_url text,
  sort_order integer not null default 0,
  active boolean not null default true,
  locked boolean not null default false,
  scores_revealed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.competition_settings (
  id boolean primary key default true check (id),
  mode text not null default 'no_face' check (mode in ('no_face','normal')),
  current_contestant_id uuid references public.contestants(id) on delete set null,
  score_max numeric(8,2) not null default 10 check (score_max > 0 and score_max <= 1000),
  results_locked boolean not null default false,
  scores_revealed boolean not null default false,
  results_published boolean not null default false,
  overlay_visible boolean not null default false,
  overlay_graphic text not null default 'contestant' check (overlay_graphic in ('contestant','judge_scores','leaderboard','top5','reveal','transition')),
  updated_at timestamptz not null default now()
);

insert into public.competition_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.scorecards (
  contestant_id uuid not null references public.contestants(id) on delete cascade,
  judge_id uuid not null references public.profiles(id) on delete restrict,
  score numeric(8,2) not null check (score >= 0),
  submitted_at timestamptz not null default now(),
  primary key (contestant_id, judge_id)
);
create index if not exists scorecards_judge_idx on public.scorecards(judge_id);

-- This single-row table is safe for public Realtime subscriptions. It contains no scores or PII.
create table if not exists public.broadcast_events (
  id boolean primary key default true check (id),
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
insert into public.broadcast_events (id) values (true) on conflict (id) do nothing;

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists competition_settings_updated_at on public.competition_settings;
create trigger competition_settings_updated_at before update on public.competition_settings
for each row execute function public.touch_updated_at();

create or replace function public.seed_profile_for_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, role, display_name)
  values (new.id, 'judge', coalesce(nullif(new.raw_user_meta_data ->> 'display_name',''), split_part(new.email,'@',1), 'Judge'))
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile after insert on auth.users
for each row execute function public.seed_profile_for_auth_user();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin' and p.enabled);
$$;

create or replace function public.is_enabled_judge()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'judge' and p.enabled);
$$;

create or replace function public.prevent_profile_role_escalation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.role is distinct from old.role and coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres','supabase_admin') then
    raise exception 'Profile roles can only be changed by a trusted service';
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role before update on public.profiles
for each row execute function public.prevent_profile_role_escalation();

create or replace function public.bump_broadcast_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.broadcast_events set revision = revision + 1, updated_at = now() where id = true;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists settings_broadcast_revision on public.competition_settings;
create trigger settings_broadcast_revision after insert or update or delete on public.competition_settings
for each row execute function public.bump_broadcast_revision();
drop trigger if exists contestants_broadcast_revision on public.contestants;
create trigger contestants_broadcast_revision after insert or update or delete on public.contestants
for each row execute function public.bump_broadcast_revision();
drop trigger if exists scores_broadcast_revision on public.scorecards;
create trigger scores_broadcast_revision after insert or update or delete on public.scorecards
for each row execute function public.bump_broadcast_revision();
drop trigger if exists judges_broadcast_revision on public.profiles;
create trigger judges_broadcast_revision after insert or update or delete on public.profiles
for each row execute function public.bump_broadcast_revision();

create or replace function public.submit_score(p_contestant_id uuid, p_score numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_settings public.competition_settings%rowtype;
begin
  if not public.is_enabled_judge() then raise exception 'Enabled judge account required'; end if;
  select * into v_settings from public.competition_settings where id = true for update;
  if not found then raise exception 'Competition settings are not initialized'; end if;
  if v_settings.results_locked then raise exception 'Results are locked'; end if;
  if v_settings.current_contestant_id is distinct from p_contestant_id then raise exception 'This contestant is not currently on stage'; end if;
  if p_score is null or p_score < 0 or p_score > v_settings.score_max then raise exception 'Score must be between 0 and %', v_settings.score_max; end if;
  if not exists (select 1 from public.contestants c where c.id = p_contestant_id and c.active and not c.locked) then raise exception 'Contestant is not active or results are locked'; end if;
  insert into public.scorecards (contestant_id, judge_id, score, submitted_at)
    values (p_contestant_id, (select auth.uid()), p_score, now())
    on conflict (contestant_id, judge_id) do update set score = excluded.score, submitted_at = excluded.submitted_at;
  return jsonb_build_object('submitted',true,'score',p_score,'contestant_id',p_contestant_id);
end;
$$;

create or replace function public.lock_current_results()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_settings public.competition_settings%rowtype; v_expected integer; v_submitted integer;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  select * into v_settings from public.competition_settings where id = true for update;
  if v_settings.current_contestant_id is null then raise exception 'Select a contestant first'; end if;
  select count(*) into v_expected from public.profiles where role = 'judge' and enabled;
  if v_expected = 0 then raise exception 'No active judges are configured'; end if;
  select count(*) into v_submitted from public.scorecards sc join public.profiles p on p.id = sc.judge_id and p.enabled and p.role = 'judge' where sc.contestant_id = v_settings.current_contestant_id;
  if v_submitted < v_expected then raise exception 'All active judges must submit before locking (% of % received)', v_submitted, v_expected; end if;
  update public.contestants set locked = true where id = v_settings.current_contestant_id and active;
  if not found then raise exception 'The selected contestant is not active'; end if;
  update public.competition_settings set results_locked = true where id = true;
  return jsonb_build_object('locked',true,'contestant_id',v_settings.current_contestant_id);
end;
$$;

create or replace function public.reveal_current_scores()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_settings public.competition_settings%rowtype;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  select * into v_settings from public.competition_settings where id = true for update;
  if v_settings.current_contestant_id is null then raise exception 'Select a contestant first'; end if;
  if not v_settings.results_locked then raise exception 'Lock this contestant before revealing scores'; end if;
  update public.contestants set scores_revealed = true where id = v_settings.current_contestant_id and locked;
  if not found then raise exception 'The selected contestant is not locked'; end if;
  update public.competition_settings set scores_revealed = true, overlay_visible = true, overlay_graphic = 'reveal' where id = true;
  return jsonb_build_object('revealed',true,'contestant_id',v_settings.current_contestant_id);
end;
$$;

create or replace function public.publish_competition_results()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_settings public.competition_settings%rowtype; v_judges integer; v_contestants integer;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  select * into v_settings from public.competition_settings where id = true for update;
  select count(*) into v_judges from public.profiles where role = 'judge' and enabled;
  select count(*) into v_contestants from public.contestants where active;
  if v_judges = 0 or v_contestants = 0 then raise exception 'Add active judges and contestants before publishing'; end if;
  if exists (
    select 1 from public.contestants c cross join public.profiles p
    left join public.scorecards sc on sc.contestant_id = c.id and sc.judge_id = p.id
    where c.active and p.role = 'judge' and p.enabled and sc.judge_id is null
  ) then raise exception 'Every active judge must score every active contestant before publishing'; end if;
  update public.contestants set locked = true, scores_revealed = true where active;
  update public.competition_settings set results_locked = true, scores_revealed = true, results_published = true, overlay_visible = true, overlay_graphic = 'leaderboard' where id = true;
  return jsonb_build_object('published',true,'contestants',v_contestants,'judges',v_judges);
end;
$$;

create or replace function public.get_overlay_state()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.competition_settings%rowtype;
  c public.contestants%rowtype;
  v_identity boolean;
  v_scores_visible boolean;
  v_scores jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_ranking jsonb := '[]'::jsonb;
begin
  select * into s from public.competition_settings where id = true;
  if not found then return jsonb_build_object('overlay_visible',false); end if;
  v_identity := s.mode = 'normal' or s.scores_revealed or s.results_published;
  v_scores_visible := s.scores_revealed or s.results_published;
  if s.current_contestant_id is not null then
    select * into c from public.contestants where id = s.current_contestant_id and active;
    if found then
      if v_scores_visible then
        select coalesce(jsonb_agg(jsonb_build_object('judge',p.display_name,'score',sc.score) order by p.display_name),'[]'::jsonb), coalesce(sum(sc.score),0)
          into v_scores, v_total
          from public.scorecards sc join public.profiles p on p.id = sc.judge_id and p.enabled
          where sc.contestant_id = c.id;
      end if;
    end if;
  end if;
  if s.results_published then
    select coalesce(jsonb_agg(jsonb_build_object('rank',r.rank,'number',r.number,'name',r.name,'country',r.country,'image_url',r.image_url,'total',r.total) order by r.rank),'[]'::jsonb)
      into v_ranking from (
        select row_number() over(order by coalesce(sum(case when p.enabled then sc.score else 0 end),0) desc, c.sort_order asc, c.number asc)::integer as rank,
          c.number,c.name,c.country,c.image_url,coalesce(sum(case when p.enabled then sc.score else 0 end),0)::numeric as total
        from public.contestants c left join public.scorecards sc on sc.contestant_id = c.id
        left join public.profiles p on p.id = sc.judge_id and p.enabled
        where c.active group by c.id
      ) r;
  end if;
  return jsonb_build_object(
    'mode',s.mode,'overlay_visible',s.overlay_visible,'overlay_graphic',s.overlay_graphic,
    'results_locked',s.results_locked,'scores_revealed',s.scores_revealed,'results_published',s.results_published,'score_max',s.score_max,
    'contestant',case when c.id is null then null when v_identity then jsonb_build_object('id',c.id,'number',c.number,'name',c.name,'country',c.country,'image_url',c.image_url) else jsonb_build_object('id',c.id,'number',c.number) end,
    'scores',v_scores,'total',v_total,'ranking',v_ranking
  );
end;
$$;

alter table public.profiles enable row level security;
alter table public.contestants enable row level security;
alter table public.competition_settings enable row level security;
alter table public.scorecards enable row level security;
alter table public.broadcast_events enable row level security;

drop policy if exists "profiles read self or admin" on public.profiles;
create policy "profiles read self or admin" on public.profiles for select to authenticated using (id = (select auth.uid()) or public.is_admin());
drop policy if exists "admin update profiles" on public.profiles;
create policy "admin update profiles" on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "authenticated read contestants" on public.contestants;
create policy "authenticated read contestants" on public.contestants for select to authenticated using (public.is_admin() or public.is_enabled_judge());
drop policy if exists "admin insert contestants" on public.contestants;
create policy "admin insert contestants" on public.contestants for insert to authenticated with check (public.is_admin());
drop policy if exists "admin update contestants" on public.contestants;
create policy "admin update contestants" on public.contestants for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "authenticated read competition settings" on public.competition_settings;
create policy "authenticated read competition settings" on public.competition_settings for select to authenticated using (public.is_admin() or public.is_enabled_judge());
drop policy if exists "admin update competition settings" on public.competition_settings;
create policy "admin update competition settings" on public.competition_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "judges read own scores admin read all" on public.scorecards;
create policy "judges read own scores admin read all" on public.scorecards for select to authenticated using (judge_id = (select auth.uid()) or public.is_admin());

drop policy if exists "public read broadcast revision" on public.broadcast_events;
create policy "public read broadcast revision" on public.broadcast_events for select to anon, authenticated using (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update on public.contestants to authenticated;
grant select, update on public.competition_settings to authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.scorecards to authenticated;
grant select on public.broadcast_events to anon, authenticated;
revoke all on function public.submit_score(uuid,numeric) from public;
revoke all on function public.lock_current_results() from public;
revoke all on function public.reveal_current_scores() from public;
revoke all on function public.publish_competition_results() from public;
revoke all on function public.get_overlay_state() from public;
revoke all on function public.is_admin() from public;
revoke all on function public.is_enabled_judge() from public;
grant execute on function public.submit_score(uuid,numeric) to authenticated;
grant execute on function public.lock_current_results() to authenticated;
grant execute on function public.reveal_current_scores() to authenticated;
grant execute on function public.publish_competition_results() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_enabled_judge() to authenticated;
grant execute on function public.get_overlay_state() to anon, authenticated;

do $$ begin
  alter publication supabase_realtime add table public.scorecards;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.competition_settings;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.broadcast_events;
exception when duplicate_object then null;
end $$;

comment on table public.scorecards is 'One private score per judge per contestant. Judges can read only their own submission.';
comment on function public.get_overlay_state() is 'Public, privacy-filtered projection for OBS Browser Source. Raw score tables are never exposed to anon.';

-- After creating the first admin account in Supabase Auth, promote it once from the SQL editor:
-- update public.profiles set role = 'admin', display_name = 'Competition Admin', enabled = true where id = (select id from auth.users where email = 'admin@example.com');
