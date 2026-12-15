"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import AccessGate from "@/components/AccessGate";
import { getSupabase } from "@/lib/supabase";
import type { CompetitionSettings, Contestant, Profile, Scorecard } from "@/lib/types";

function JudgeWorkspace({ profile }: { session: Session; profile: Profile }) {
  const supabase = getSupabase()!;
  const [settings, setSettings] = useState<CompetitionSettings | null>(null);
  const [contestant, setContestant] = useState<Contestant | null>(null);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [score, setScore] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(false);

  const reload = useCallback(async () => {
    const { data: s, error } = await supabase.from("competition_settings").select("*").eq("id", true).single();
    if (error) { setMessage(error.message); setLoading(false); return; }
    setSettings(s as CompetitionSettings);
    if (s.current_contestant_id) {
      const [c, card] = await Promise.all([
        supabase.from("contestants").select("id,number,name,country,image_url,sort_order,active,locked,scores_revealed").eq("id", s.current_contestant_id).eq("active", true).single(),
        supabase.from("scorecards").select("contestant_id,judge_id,score,submitted_at").eq("contestant_id", s.current_contestant_id).eq("judge_id", profile.id).maybeSingle(),
      ]);
      setContestant(c.data as Contestant || null);
      if (card.error) setMessage(card.error.message);
      const existing = card.data as Scorecard | null;
      setScorecard(existing); setScore(existing ? String(existing.score) : "");
    } else { setContestant(null); setScorecard(null); setScore(""); }
    setLoading(false);
  }, [profile.id, supabase]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const channel = supabase.channel(`judge-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "competition_settings" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "contestants" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "scorecards", filter: `judge_id=eq.${profile.id}` }, () => void reload())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [profile.id, reload, supabase]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!settings || !contestant) return;
    const value = Number(score);
    if (!Number.isFinite(value) || value < 0 || value > settings.score_max) { setMessage(`Enter a score between 0 and ${settings.score_max}.`); return; }
    setSending(true); setMessage(""); setSaved(false);
    const { error } = await supabase.rpc("submit_score", { p_contestant_id: contestant.id, p_score: value });
    setSending(false);
    if (error) setMessage(error.message);
    else { setSaved(true); setMessage("Your score has been submitted to the live score room."); await reload(); }
  }

  async function signOut() { await supabase.auth.signOut(); }
  if (loading) return <main className="setupScreen"><div className="spinner"/><span>LOADING JURY DESK</span></main>;
  return <main className="judgeShell"><header className="judgeTop"><a href="/" className="sideBrand"><span className="brandMark">✦</span><span>MGI <b>ALL STARS</b><small>JUDGE PORTAL</small></span></a><div className="juryWelcome"><span className="juryLive"><i/> LIVE JURY DESK</span><div className="userBlock"><div className="userAvatar">{profile.avatar_url?<img src={profile.avatar_url} alt=""/>:profile.display_name.slice(0,1).toUpperCase()}</div><span><b>{profile.display_name}</b><small>JUDGE</small></span><button onClick={signOut} title="Sign out">↗</button></div></div></header>
    <section className="judgeContent"><div className="judgeIntro"><p className="eyebrow">MGI ALL STARS · OFFICIAL JURY</p><h1>Your voice<br/><em>shapes the crown.</em></h1><p>Watch the stage and submit your individual score. Your score is private to you and the admin team.</p></div>
      {!contestant ? <section className="judgeWait panel"><span className="waitStar">✧</span><p className="eyebrow">STAND BY</p><h2>The stage is being prepared.</h2><p>Your selected contestant will appear here as soon as the admin starts the round.</p><span className="waitingPulse"><i/> WAITING FOR ADMIN</span></section> : <div className="judgeDesk"><section className="judgeContestant panel"><div className="contestantVisual">{contestant.image_url?<img src={contestant.image_url} alt={contestant.name}/>:<div className="portraitPlaceholder"><span>✦</span><small>MGI ALL STARS</small></div>}<div className="contestantShade"/><div className="contestantNumber">{contestant.number}</div></div><div className="judgeContestantInfo"><p className="eyebrow">NOW ON STAGE</p><span className="countryFlag">✦ &nbsp; {contestant.country.toUpperCase()}</span><h2>{contestant.name}</h2><div className="fineRule"/><p className="judgeInstructions">Watch the presentation and enter your overall score below.</p><div className="modeNote"><span className="gold">✦</span><span><b>{settings?.mode==="no_face"?"NO FACE ROUND":"NORMAL ROUND"}</b><small>Score confidential · visible only to admin until reveal</small></span></div></div></section>
        <form className="scoreEntry panel" onSubmit={submit}><div className="scoreEntryHead"><div><p className="eyebrow">YOUR OFFICIAL SCORE</p><h2>Make it count<span className="gold">.</span></h2></div><span className="scoreScale">0 — {settings?.score_max}</span></div><label className="fieldLabel">OVERALL PERFORMANCE<input className="bigScoreInput" type="number" min="0" max={settings?.score_max} step="0.1" value={score} onChange={e=>{setScore(e.target.value);setSaved(false);}} placeholder="0.0" disabled={settings?.results_locked}/></label><div className="scoreHint"><span>Lowest</span><div className="scoreGradient"/><span>Highest</span></div>{settings?.results_locked&&<div className="lockedNotice">▣ &nbsp; RESULTS LOCKED — scoring is closed for this contestant.</div>}{message&&<div className={`notice ${saved?"noticeSuccess":"noticeError"}`}>{message}</div>}<button className={`primaryButton submitScore ${saved?"savedButton":""}`} disabled={!settings || settings.results_locked || sending || !score}>{settings?.results_locked?"SCORING CLOSED":sending?"SENDING SCORE…":saved?"✓  SCORE RECEIVED":"SUBMIT SCORE  →"}</button><div className="privacyNote">🔒 &nbsp; Your score is confidential and cannot be viewed by other judges.</div></form></div>}
    </section><footer className="judgeFooter"><span>MGI ALL STARS · LIVE SCORING</span><span>SECURE JUDGE CONNECTION <i/></span></footer>
  </main>;
}

export default function JudgePanel() { return <AccessGate role="judge">{(session,profile)=><JudgeWorkspace session={session} profile={profile}/>}</AccessGate>; }
