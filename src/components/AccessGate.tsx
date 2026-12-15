"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import type { Profile, Role } from "@/lib/types";
import { getSupabase } from "@/lib/supabase";

export default function AccessGate({ role, children }: { role: Role; children: (session: Session, profile: Profile) => ReactNode }) {
  const supabase = getSupabase();
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function resolve(next: Session | null) {
    setSession(next);
    setProfile(null);
    if (!next || !supabase) { setError(""); setBusy(false); return; }
    const { data, error: profileError } = await supabase.from("profiles").select("id,role,display_name,avatar_url,enabled").eq("id", next.user.id).maybeSingle();
    if (profileError) setError(profileError.message);
    else if (!data || !data.enabled || data.role !== role) setError(data?.enabled === false ? "บัญชีนี้ถูกปิดใช้งาน" : `บัญชีนี้ไม่มีสิทธิ์เข้า ${role === "admin" ? "Admin Control" : "Judge Scoring"}`);
    else { setError(""); setProfile(data as Profile); }
    setBusy(false);
  }

  useEffect(() => {
    if (!supabase) { setBusy(false); return; }
    supabase.auth.getSession().then(({ data }) => resolve(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!next) { setSession(null); setProfile(null); setBusy(false); }
      else { window.setTimeout(() => void resolve(next), 0); }
    });
    return () => listener.subscription.unsubscribe();
    // Client is a stable singleton.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function signIn(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    const { data, error: signInError } = await supabase!.auth.signInWithPassword({ email, password });
    if (signInError) { setError(signInError.message); setBusy(false); }
    else await resolve(data.session);
  }

  if (!supabase) return <main className="setupScreen"><div className="setupPanel"><div className="brandMark">✦</div><p className="eyebrow">SYSTEM SETUP</p><h1>Connect your<br/><em>Supabase project.</em></h1><p>Add the public project URL and publishable key to your local <code>.env.local</code> and Vercel environment variables to activate authentication and live data.</p><pre>NEXT_PUBLIC_SUPABASE_URL=…<br/>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=…</pre><a href="/">← Back to portal</a></div></main>;
  if (busy) return <main className="setupScreen"><div className="spinner"/><span>CONNECTING TO THE SHOW</span></main>;
  if (session && profile) return <>{children(session, profile)}</>;
  return <main className="setupScreen"><form className="loginPanel" onSubmit={signIn}><a href="/" className="backLink">← MGI ALL STARS</a><p className="eyebrow">{role === "admin" ? "COMMAND CENTER" : "JURY PORTAL"}</p><h1>{role === "admin" ? <>Take control<br/><em>of the show.</em></> : <>Your voice.<br/><em>Your score.</em></>}</h1><label>Email address<input autoComplete="username" type="email" value={email} onChange={e => setEmail(e.target.value)} required/></label><label>Password<input autoComplete="current-password" type="password" value={password} onChange={e => setPassword(e.target.value)} required/></label>{error && <p className="errorText">{error}</p>}{session&&<button type="button" className="textButton" onClick={() => void supabase.auth.signOut()}>SIGN OUT OF THIS ACCOUNT</button>}<button className="primaryButton fullButton" disabled={busy}>{busy ? "CONNECTING…" : "SIGN IN  →"}</button><small className="muted">Access is managed by the competition administrator.</small></form></main>;
}
