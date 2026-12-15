# MGI All Stars Scoring System

Responsive Next.js control room, judge portal, and transparent OBS Browser Source backed by Supabase Auth, Postgres RLS, RPCs, and Realtime.

## Local setup

1. Create a new Supabase project named `mgi-all-stars` (keep it separate from Banoffee).
2. Run [`supabase/migrations/202612150001_initial_schema.sql`](supabase/migrations/202612150001_initial_schema.sql) in the Supabase SQL Editor.
3. Disable public sign-ups in Supabase Authentication. Create the first admin user in Supabase Authentication, then run the promotion statement at the bottom of the migration with that account's email; set `enabled = true` in that statement too.
4. Copy `.env.example` to `.env.local` and add the Supabase project URL and publishable key.
5. Install dependencies and start the app with `npm install` and `npm run dev`.
6. Deploy the `create-judge` Supabase Edge Function (`supabase functions deploy create-judge`). The function uses the server-only Supabase Secret API key (service role) and is required for creating judge accounts from Admin.
7. Add the same two public Supabase values to the Vercel project environment, then deploy.

## Routes

- `/admin` — secure admin command center, contestant and judge management, live scoring monitor, result lock/reveal/publish, and OBS controls.
- `/judge` — private judge login and one-score submission desk.
- `/overlay` — transparent 1920 × 1080 OBS Browser Source; set the browser source to this route, 1920 width and 1080 height.

Admin can choose either competition mode, set the overall score maximum (default 10), manage the active lineup and judges, lock submitted scores, reveal an individual round, publish final rankings, and select contestant, judge score, top-five, leaderboard, reveal, or transition graphics. The overlay receives its public data through `get_overlay_state()`. It never reads raw scorecards anonymously; No Face identity stays hidden until reveal, and rankings are returned only after publication.

## Initial decisions

- Overall score per judge: 0–10 by default. Admin can adjust the maximum up to 1000.
- Judge count: managed by adding/enabling/disabling accounts in Admin.
- OBS graphics: contestant introduction, score reveal, full leaderboard, top five, and contestant transition.
- Images: supply public image URLs. Consider Supabase Storage with a public contestants bucket for managed uploads.
