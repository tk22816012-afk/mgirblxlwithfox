"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import AccessGate from "@/components/AccessGate";
import { getSupabase } from "@/lib/supabase";
import type { CompetitionSettings, Contestant, Profile, Scorecard } from "@/lib/types";

type Tab = "overview" | "contestants" | "judges" | "scores" | "graphics";
const emptySettings: CompetitionSettings = { id: true, mode: "no_face", current_contestant_id: null, score_max: 10, results_locked: false, scores_revealed: false, results_published: false, overlay_visible: false, overlay_graphic: "contestant", updated_at: "" };

function Console({ session, profile }: { session: Session; profile: Profile }) {
  const supabase = getSupabase()!;
  const [tab, setTab] = useState<Tab>("overview");
  const [contestants, setContestants] = useState<Contestant[]>([]);
  const [judges, setJudges] = useState<Profile[]>([]);
  const [cards, setCards] = useState<Scorecard[]>([]);
  const [settings, setSettings] = useState<CompetitionSettings>(emptySettings);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [contestForm, setContestForm] = useState({ number: "", name: "", country: "", image_url: "" });
  const [judgeForm, setJudgeForm] = useState({ display_name: "", email: "", password: "" });
  const [scoreMaxDraft, setScoreMaxDraft] = useState("10");

  const reload = useCallback(async () => {
    const [c, j, s, sc] = await Promise.all([
      supabase.from("contestants").select("id,number,name,country,image_url,sort_order,active,locked,scores_revealed").order("sort_order"),
      supabase.from("profiles").select("id,role,display_name,avatar_url,enabled").eq("role", "judge").order("display_name"),
      supabase.from("competition_settings").select("*").eq("id", true).single(),
      supabase.from("scorecards").select("contestant_id,judge_id,score,submitted_at"),
    ]);
    const err = c.error || j.error || s.error || sc.error;
    if (err) setNotice(err.message);
    else {
      setContestants((c.data || []) as Contestant[]); setJudges((j.data || []) as Profile[]); setSettings(s.data as CompetitionSettings); setScoreMaxDraft(String(s.data.score_max)); setCards((sc.data || []) as Scorecard[]); setNotice("");
    }
  }, [supabase]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const channel = supabase.channel("admin-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "scorecards" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "competition_settings" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "contestants" }, () => void reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => void reload())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [reload, supabase]);

  const activeJudges = useMemo(() => judges.filter(j => j.enabled), [judges]);
  const activeContestants = useMemo(() => contestants.filter(c => c.active), [contestants]);
  const activeCards = cards.filter(s => activeJudges.some(j => j.id === s.judge_id) && activeContestants.some(c => c.id === s.contestant_id));
  const current = contestants.find(c => c.id === settings.current_contestant_id) || null;
  const currentCards = activeCards.filter(s => s.contestant_id === settings.current_contestant_id);
  const currentComplete = activeJudges.length > 0 && activeJudges.every(j => currentCards.some(c => c.judge_id === j.id));
  const allComplete = activeContestants.length > 0 && activeContestants.every(c => activeJudges.length > 0 && activeJudges.every(j => activeCards.some(s => s.contestant_id === c.id && s.judge_id === j.id)));

  async function changeSettings(patch: Partial<CompetitionSettings>, message: string) {
    setBusy(true); setNotice("");
    const { error } = await supabase.from("competition_settings").update(patch).eq("id", true);
    setBusy(false); if (error) setNotice(error.message); else { setNotice(message); await reload(); }
  }
  async function selectContestant(id: string, message: string) {
    const target = contestants.find(c => c.id === id);
    await changeSettings({ current_contestant_id: id || null, results_locked: target?.locked || false, scores_revealed: target?.scores_revealed || false }, message);
  }
  async function lockCurrentRound() {
    setBusy(true); setNotice("");
    const { error } = await supabase.rpc("lock_current_results");
    setBusy(false); if (error) setNotice(error.message); else { setNotice("This contestant's scores are locked."); await reload(); }
  }
  async function revealCurrentRound() {
    setBusy(true); setNotice("");
    const { error } = await supabase.rpc("reveal_current_scores");
    setBusy(false); if (error) setNotice(error.message); else { setNotice("Scores revealed on the overlay."); await reload(); }
  }
  async function publishResults() {
    setBusy(true); setNotice("");
    const { error } = await supabase.rpc("publish_competition_results");
    setBusy(false); if (error) setNotice(error.message); else { setNotice("Final results published to the broadcast."); await reload(); }
  }
  async function addContestant(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    const { error } = await supabase.from("contestants").insert({ ...contestForm, image_url: contestForm.image_url || null, sort_order: contestants.length + 1 });
    setBusy(false); if (error) setNotice(error.message); else { setContestForm({ number: "", name: "", country: "", image_url: "" }); setNotice("Contestant added to the lineup."); await reload(); }
  }
  async function updateContestant(item: Contestant, patch: Partial<Contestant>) {
    const { error } = await supabase.from("contestants").update(patch).eq("id", item.id);
    if (error) setNotice(error.message); else await reload();
  }
  async function removeContestant(item: Contestant) {
    const { error } = await supabase.from("contestants").update({ active: false }).eq("id", item.id);
    if (error) setNotice(error.message); else {
      if (settings.current_contestant_id === item.id) await supabase.from("competition_settings").update({ current_contestant_id: null, results_locked: false, scores_revealed: false }).eq("id", true);
      setNotice(`${item.name} removed from active lineup.`); await reload();
    }
  }
  async function addJudge(event: FormEvent) {
    event.preventDefault(); setBusy(true); setNotice("");
    const { error } = await supabase.functions.invoke("create-judge", { body: judgeForm });
    setBusy(false); if (error) setNotice(error.message); else { setJudgeForm({ display_name: "", email: "", password: "" }); setNotice("Judge account created."); await reload(); }
  }
  async function updateJudge(judge: Profile, patch: Partial<Profile>) {
    const { error } = await supabase.from("profiles").update(patch).eq("id", judge.id);
    if (error) setNotice(error.message); else await reload();
  }
  async function saveScoreMax(event: FormEvent) {
    event.preventDefault(); const max = Number(scoreMaxDraft);
    if (!(max > 0 && max <= 1000)) { setNotice("Score maximum must be between 0.1 and 1000."); return; }
    if (cards.length) { setNotice("The scoring scale is fixed after the first submission. Set it before the round begins."); return; }
    await changeSettings({ score_max: max }, `Scoring scale saved: 0–${max}.`);
  }
  async function nextContestant() {
    if (!activeContestants.length) return;
    const at = activeContestants.findIndex(c => c.id === current?.id);
    const next = activeContestants[(at + 1) % activeContestants.length];
    await changeSettings({ current_contestant_id: next.id, results_locked: next.locked, scores_revealed: next.scores_revealed }, `Now scoring contestant #${next.number}.`);
  }
  async function signOut() { await supabase.auth.signOut(); }

  return <main className="appShell adminShell">
    <aside className="sideNav"><a className="sideBrand" href="/"><span className="brandMark">✦</span><span>MGI <b>ALL STARS</b><small>SCORING COMMAND</small></span></a><div className="navCaption">CONTROL ROOM</div>
      {([ ["overview","◈","Overview"], ["contestants","♕","Contestants"], ["judges","♙","Judges"], ["scores","▤","Score monitor"], ["graphics","▣","OBS graphics"] ] as [Tab,string,string][]).map(([key, icon, label]) => <button key={key} className={
avItem ${tab===key?"selected":""}`} onClick={() => setTab(key)}><span>{icon}</span>{label}{key==="scores" && currentComplete && <i className="navCheck">✓</i>}</button>)}
      <div className="sideSpacer"/><div className="liveIndicator"><i/> SYSTEM ONLINE<small>SUPABASE REALTIME</small></div><div className="userBlock"><div className="userAvatar">{profile.avatar_url?<img src={profile.avatar_url} alt=""/>:profile.display_name.slice(0,1).toUpperCase()}</div><span><b>{profile.display_name}</b><small>ADMINISTRATOR</small></span><button title="Sign out" onClick={signOut}>↗</button></div>
    </aside>
    <section className="mainArea"><header className="topBar"><div><span className="eyebrow">MGI ALL STARS / SEASON 01</span><h1>{({overview:"Show overview", contestants:"Contestant lineup", judges:"Judging panel", scores:"Live score monitor", graphics:"Broadcast graphics"} as Record<Tab,string>)[tab]}</h1></div><div className="topStatus"><span className="livePill"><i/> LIVE CONTROL</span><time>{new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</time></div></header>
      {notice && <div className={
otice ${notice.toLowerCase().includes("error") || notice.toLowerCase().includes("failed") ? "noticeError" : ""}`}><span>{notice}</span><button onClick={() => setNotice("")}>×</button></div>}
      {tab === "overview" && <div className="pageContent"><div className="welcomeLine"><div><p className="eyebrow">THE STAGE IS READY</p><h2>Good evening, {profile.display_name.split(" ")[0]}<span className="gold">.</span></h2><p>Here is your live competition snapshot.</p></div><span className="seasonBadge">✦ &nbsp; MGI ALL STARS</span></div>
        <div className="statGrid"><article className="statCard"><span>CONTESTANTS</span><strong>{activeContestants.length.toString().padStart(2,"0")}</strong><small>ACTIVE IN LINEUP</small><i className="statIcon">♕</i></article><article className="statCard"><span>JUDGES</span><strong>{activeJudges.length.toString().padStart(2,"0")}</strong><small>{judges.length-activeJudges.length} DISABLED</small><i className="statIcon">♙</i></article><article className="statCard"><span>SUBMISSIONS</span><strong>{activeCards.length.toString().padStart(2,"0")}</strong><small>OF {activeContestants.length*activeJudges.length} TOTAL SCORES</small><i className="statIcon">▤</i></article><article className="statCard highlightStat"><span>ON STAGE</span><strong>{current ? `#${current.number}` : "—"}</strong><small>{current?.name || "NO CONTESTANT SELECTED"}</small><i className="statIcon">✦</i></article></div>
        <div className="overviewGrid"><section className="panel currentPanel"><div className="panelHead"><div><span className="eyebrow">LIVE SHOW CONTROL</span><h3>On the stage</h3></div><span className={`modeTag ${settings.mode}`}>{settings.mode === "no_face" ? "NO FACE" : "NORMAL"}</span></div><div className="stageCard"><div className="stageNumber">{current?.number || "—"}</div><div className="stageInfo"><small>CURRENT CONTESTANT</small><h2>{current?.name || "Select a contestant"}</h2><span>{current?.country || ""}</span></div><div className="stageMeta"><b>{currentCards.length}<small> / {activeJudges.length}</small></b><span>JUDGES IN</span></div></div><div className="controlRow"><label className="fieldLabel">CURRENT CONTESTANT<select value={settings.current_contestant_id || ""} onChange={e => void selectContestant(e.target.value,"Stage contestant updated.")}><option value="">Select contestant…</option>{activeContestants.map(c=><option key={c.id} value={c.id}>#{c.number} — {c.name}</option>)}</select></label><label className="fieldLabel">COMPETITION MODE<select value={settings.mode} onChange={e => void changeSettings({mode:e.target.value as "no_face"|"normal"},"Competition mode updated.")}><option value="no_face">NO FACE COMPETITION</option><option value="normal">NORMAL COMPETITION</option></select></label></div></section>
          <section className="panel actionPanel"><div className="panelHead"><div><span className="eyebrow">RESULT CONTROL</span><h3>Run of show</h3></div><span className="liveDotLabel"><i/> LIVE</span></div><div className="runList"><div className="runItem"><span className="runIcon">✓</span><span><b>Judge submissions</b><small>{currentComplete?"All active judges submitted":"Waiting for all active judges"}</small></span><b className="runCount">{currentCards.length}/{activeJudges.length}</b></div><div className="runItem"><span className="runIcon">Ⅱ</span><span><b>Result lock</b><small>{settings.results_locked?"Scores are locked":"Scores can still be edited"}</small></span><b className={`statePill ${settings.results_locked?"locked":"open"}`}>{settings.results_locked?"LOCKED":"OPEN"}</b></div></div><button className={`primaryButton ${settings.results_locked?"dangerButton":""}`} disabled={!current || !currentComplete || busy || settings.results_locked} onClick={() => void lockCurrentRound()}>▣ &nbsp; LOCK RESULTS</button><button className="secondaryButton" disabled={!settings.results_locked || busy} onClick={() => void revealCurrentRound()}>✦ &nbsp; REVEAL SCORES</button><button className="secondaryButton" disabled={!allComplete || busy || settings.results_published} onClick={() => void publishResults()}>PUBLISH FINAL RESULTS</button><button className="textButton" disabled={!settings.results_locked || busy || settings.results_published} onClick={() => void nextContestant()}>NEXT CONTESTANT <span>→</span></button></section></div>
        <section className="panel compactPanel"><div className="panelHead"><div><span className="eyebrow">RECENT ACTIVITY</span><h3>Judge submission status</h3></div><button className="textButton" onClick={()=>setTab("scores")}>VIEW MONITOR →</button></div><div className="miniJudgeGrid">{activeJudges.slice(0,8).map(j=>{const done=Boolean(currentCards.find(s=>s.judge_id===j.id));return <div key={j.id} className="miniJudge"><span className={`judgeStatus ${done?"done":"pending"}`}>{done?"✓":"·"}</span><span><b>{j.display_name}</b><small>{done?"SCORE RECEIVED":"WAITING FOR SCORE"}</small></span></div>})}{!activeJudges.length&&<p className="emptyNote">Add judge accounts to start receiving scores.</p>}</div></section>
      </div>}
      {tab === "contestants" && <div className="pageContent"><div className="sectionIntro"><div><p className="eyebrow">THE LINEUP</p><h2>Contestants <span className="gold">({contestants.length})</span></h2><p>Manage contestant details and running order.</p></div></div><section className="panel formPanel"><h3>Add contestant</h3><form className="inlineForm fourCols" onSubmit={addContestant}><label>NUMBER<input value={contestForm.number} onChange={e=>setContestForm({...contestForm,number:e.target.value})} placeholder="01" required/></label><label>NAME<input value={contestForm.name} onChange={e=>setContestForm({...contestForm,name:e.target.value})} placeholder="Contestant name" required/></label><label>COUNTRY<input value={contestForm.country} onChange={e=>setContestForm({...contestForm,country:e.target.value})} placeholder="Country" required/></label><label>IMAGE URL<input value={contestForm.image_url} onChange={e=>setContestForm({...contestForm,image_url:e.target.value})} placeholder="https://…"/></label><button className="primaryButton" disabled={busy}>ADD TO LINEUP +</button></form></section><section className="panel tablePanel"><div className="tableHeader"><span>ORDER / NUMBER</span><span>CONTESTANT</span><span>COUNTRY</span><span>STATUS</span><span>ACTIONS</span></div>{contestants.map((c,i)=><div className={`dataRow ${!c.active?"inactiveRow":""}`} key={c.id}><div className="orderCell"><span>{String(i+1).padStart(2,"0")}</span><input aria-label="Contestant number" defaultValue={c.number} onBlur={e=>void updateContestant(c,{number:e.target.value})}/></div><div className="nameCell">{c.image_url?<img src={c.image_url} alt=""/>:<span className="initialAvatar">{c.name.slice(0,1)}</span>}<input aria-label="Contestant name" defaultValue={c.name} onBlur={e=>void updateContestant(c,{name:e.target.value})}/></div><input className="plainInput" aria-label="Country" defaultValue={c.country} onBlur={e=>void updateContestant(c,{country:e.target.value})}/><span className={`statePill ${c.active?"open":"locked"}`}>{c.active?"ACTIVE":"REMOVED"}</span><div className="rowActions"><button title="Move up" disabled={i===0} onClick={()=>{const prev=contestants[i-1];void Promise.all([updateContestant(c,{sort_order:prev.sort_order}),updateContestant(prev,{sort_order:c.sort_order})]);}}>↑</button><button title="Move down" disabled={i===contestants.length-1} onClick={()=>{const next=contestants[i+1];void Promise.all([updateContestant(c,{sort_order:next.sort_order}),updateContestant(next,{sort_order:c.sort_order})]);}}>↓</button><button title={c.active?"Remove from lineup":"Restore to lineup"} onClick={()=>void (c.active?removeContestant(c):updateContestant(c,{active:true}))}>{c.active?"×":"↻"}</button></div></div>)}{!contestants.length&&<p className="emptyNote">Your contestant lineup will appear here.</p>}</section></div>}
      {tab === "judges" && <div className="pageContent"><div className="sectionIntro"><div><p className="eyebrow">THE JURY</p><h2>Judges <span className="gold">({judges.length})</span></h2><p>Create individual login credentials and manage judge access.</p></div></div><section className="panel formPanel"><h3>Create judge account</h3><form className="inlineForm fourCols" onSubmit={addJudge}><label>DISPLAY NAME<input value={judgeForm.display_name} onChange={e=>setJudgeForm({...judgeForm,display_name:e.target.value})} placeholder="Judge name" required/></label><label>EMAIL<input type="email" value={judgeForm.email} onChange={e=>setJudgeForm({...judgeForm,email:e.target.value})} placeholder="judge@example.com" required/></label><label>TEMPORARY PASSWORD<input type="password" minLength={8} value={judgeForm.password} onChange={e=>setJudgeForm({...judgeForm,password:e.target.value})} placeholder="At least 8 characters" required/></label><button className="primaryButton" disabled={busy}>CREATE ACCOUNT +</button></form><small className="muted">Requires the Supabase Edge Function <code>create-judge</code> deployed with service role access.</small></section><section className="panel tablePanel"><div className="tableHeader judgeColumns"><span>JUDGE</span><span>DISPLAY NAME</span><span>AVATAR URL</span><span>ACCESS</span><span>STATUS</span></div>{judges.map((j,i)=><div className={`dataRow judgeColumns ${!j.enabled?"inactiveRow":""}`} key={j.id}><div className="nameCell">{j.avatar_url?<img className="initialAvatar" src={j.avatar_url} alt=""/>:<span className="initialAvatar goldAvatar">{j.display_name.slice(0,1).toUpperCase()}</span>}<span className="judgeOrdinal">JUDGE {String(i+1).padStart(2,"0")}</span></div><input className="plainInput" aria-label="Judge display name" defaultValue={j.display_name} onBlur={e=>void updateJudge(j,{display_name:e.target.value})}/><input className="plainInput" aria-label="Judge avatar URL" defaultValue={j.avatar_url||""} placeholder="Not set" onBlur={e=>void updateJudge(j,{avatar_url:e.target.value||null})}/><button className="textButton smallAction" onClick={()=>void updateJudge(j,{enabled:!j.enabled})}>{j.enabled?"DISABLE":"ENABLE"}</button><span className={`statePill ${j.enabled?"open":"locked"}`}>{j.enabled?"ACTIVE":"DISABLED"}</span></div>)}{!judges.length&&<p className="emptyNote">No judge accounts have been created.</p>}</section></div>}
      {tab === "scores" && <div className="pageContent"><div className="sectionIntro"><div><p className="eyebrow">LIVE MONITOR</p><h2>Score submissions</h2><p>Live status by contestant and judge. Scores remain visible to admins only until reveal.</p></div><span className="livePill"><i/> REALTIME</span></div><section className="panel monitorPanel"><div className="monitorHead"><label className="fieldLabel">CONTESTANT<select value={settings.current_contestant_id||""} onChange={e=>void selectContestant(e.target.value,"Monitor contestant changed.")}>{activeContestants.map(c=><option key={c.id} value={c.id}>#{c.number} — {c.name}</option>)}</select></label><div className="monitorProgress"><strong>{currentCards.length}<small> / {activeJudges.length}</small></strong><span>SUBMITTED</span><div className="progressTrack"><i style={{width:`${activeJudges.length?Math.min(100,currentCards.length/activeJudges.length*100):0}%`}}/></div></div></div><div className="scoreStatusGrid">{activeJudges.map((judge,index)=>{const score=currentCards.find(s=>s.judge_id===judge.id);return <article className={`scoreStatusCard ${score?"scoreReceived":""}`} key={judge.id}><div className="scoreJudgeHead"><span className="initialAvatar">{judge.display_name.slice(0,1).toUpperCase()}</span><span><b>{judge.display_name}</b><small>JUDGE {String(index+1).padStart(2,"0")}</small></span><span className={`judgeStatus ${score?"done":"pending"}`}>{score?"✓":"·"}</span></div><div className="scoreValue">{score?<><strong>{score.score}</strong><small> / {settings.score_max}</small></>:<span>AWAITING SCORE</span>}</div>{score&&<small className="submittedTime">RECEIVED {new Date(score.submitted_at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</small>}</article>})}{!activeJudges.length&&<p className="emptyNote">Enable at least one judge account to receive scores.</p>}</div></section><section className="panel allProgress"><div className="panelHead"><div><span className="eyebrow">COMPETITION PROGRESS</span><h3>All contestant entries</h3></div><b>{activeCards.length} <small>/ {activeContestants.length*activeJudges.length} SCORES</small></b></div>{activeContestants.map(c=>{const count=activeCards.filter(s=>s.contestant_id===c.id).length;return <div className="contestProgress" key={c.id}><span>#{c.number} &nbsp; {c.name}</span><div className="progressTrack"><i style={{width:`${activeJudges.length?Math.min(100,count/activeJudges.length*100):0}%`}}/></div><small>{count}/{activeJudges.length}</small></div>})}</section></div>}
      {tab === "graphics" && <div className="pageContent"><div className="sectionIntro"><div><p className="eyebrow">BROADCAST CONTROL</p><h2>OBS graphics</h2><p>Browser Source overlay · 1920 × 1080 · transparent canvas.</p></div><a className="secondaryButton linkButton" href="/overlay" target="_blank">OPEN OVERLAY ↗</a></div><div className="graphicsGrid"><section className="panel graphicSettings"><div className="panelHead"><div><span className="eyebrow">ON-AIR SETTINGS</span><h3>Overlay output</h3></div><span className={`statePill ${settings.overlay_visible?"open":"locked"}`}>{settings.overlay_visible?"ON AIR":"HIDDEN"}</span></div><label className="fieldLabel">ACTIVE GRAPHIC<select value={settings.overlay_graphic} onChange={e=>void changeSettings({overlay_graphic:e.target.value},"Overlay graphic changed.")}><option value="contestant">Contestant introduction</option><option value="judge_scores">Judge score monitor</option><option value="reveal">Score reveal animation</option><option value="leaderboard">Full leaderboard</option><option value="top5">Top 5 finalists</option><option value="transition">Contestant transition</option></select></label><button className={`primaryButton ${settings.overlay_visible?"secondaryTone":""}`} onClick={()=>void changeSettings({overlay_visible:!settings.overlay_visible},settings.overlay_visible?"Overlay hidden.":"Overlay is now on air.")}>{settings.overlay_visible?"HIDE FROM BROADCAST":"✦ &nbsp; TAKE GRAPHIC TO AIR"}</button><div className="smallSwitchRow"><span><b>Competition mode</b><small>Controls identity reveal for No Face</small></span><strong>{settings.mode==="no_face"?"NO FACE":"NORMAL"}</strong></div></section><section className="panel previewPanel"><div className="previewHead"><span className="eyebrow">LIVE PREVIEW</span><span>16 : 9</span></div><div className="overlayPreview"><div className="previewAura"/><div className="previewCrown">✦</div><small>MGI ALL STARS · LIVE</small><b>{current?`#${current.number}`:"CONTESTANT"}</b><span>{settings.mode==="no_face"&&!settings.scores_revealed?"IDENTITY WITHHELD":current?.name?.toUpperCase()||"COMPETITION LIVE"}</span><i/><em>YOUR MOMENT. YOUR CROWN.</em></div></section></div><section className="panel scalePanel"><div><span className="eyebrow">SCORING CONFIGURATION</span><h3>Judge score range</h3><p>Each judge submits one overall score for each contestant.</p></div><form onSubmit={saveScoreMax}><label className="fieldLabel">MAXIMUM SCORE<input type="number" min="0.1" max="1000" step="0.1" value={scoreMaxDraft} onChange={e=>setScoreMaxDraft(e.target.value)}/></label><button className="secondaryButton">SAVE SCALE</button></form><small className="muted">Current range: 0–{settings.score_max}. Default is 0–10.</small></section></div>}
      <footer className="mainFoot"><span>MGI ALL STARS · SCORING COMMAND</span><span>CONNECTED TO SUPABASE REALTIME</span></footer>
    </section>
  </main>;
}

export default function AdminPanel() { return <AccessGate role="admin">{(session,profile)=><Console session={session} profile={profile}/>}</AccessGate>; }
