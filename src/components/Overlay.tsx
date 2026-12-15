"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import type { OverlayState } from "@/lib/types";

const blank: OverlayState = { mode:"no_face", overlay_visible:false, overlay_graphic:"contestant", results_locked:false, scores_revealed:false, results_published:false, score_max:10, contestant:null, scores:[], total:0, ranking:[] };

export default function Overlay() {
  const supabase = getSupabase();
  const [state, setState] = useState<OverlayState>(blank);
  const [connected, setConnected] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [version, setVersion] = useState(0);

  const refresh = useCallback(async () => {
    if (!supabase) { setConfigured(false); return; }
    const { data, error } = await supabase.rpc("get_overlay_state");
    if (!error && data) setState(data as OverlayState);
  }, [supabase]);

  useEffect(() => {
    if (!supabase) { setConfigured(false); return; }
    let alive = true;
    void refresh();
    const channel = supabase.channel("broadcast-overlay")
      .on("postgres_changes", { event:"UPDATE", schema:"public", table:"broadcast_events", filter:"id=eq.true" }, () => { if (alive) { setVersion(v=>v+1); void refresh(); } })
      .subscribe(status => { if (alive) setConnected(status === "SUBSCRIBED"); });
    const fallback = window.setInterval(() => void refresh(), 5000);
    return () => { alive = false; window.clearInterval(fallback); void supabase.removeChannel(channel); };
  }, [refresh, supabase]);

  if (!configured) return <main className="setupScreen"><div className="setupPanel"><p className="eyebrow">BROADCAST SETUP</p><h1>Connect the<br/><em>live signal.</em></h1><p>Configure the public Supabase URL and publishable key to use this browser source.</p><a href="/">← Back</a></div></main>;
  const shown = state.overlay_visible;
  const identified = state.mode === "normal" || state.scores_revealed || state.results_published;
  const title = identified ? state.contestant?.name : state.contestant ? `CONTESTANT #${state.contestant.number}` : "MGI ALL STARS";
  const number = state.contestant?.number;
  const scoresVisible = state.scores_revealed || state.results_published;
  const graphic = state.overlay_graphic;

  return <main className={`overlayCanvas ${shown?"onAir":"offAir"} ${graphic}`} data-version={version}>
    {shown && <>
      {graphic === "transition" ? <div className="transitionGraphic"><span className="transitionLine"/><span className="eyebrow">NEXT ON STAGE</span><strong>CONTESTANT <em>#{number || "—"}</em></strong><span className="transitionLine"/><small>MGI ALL STARS · LIVE</small></div> : null}
      {(graphic === "contestant" || graphic === "judge_scores" || graphic === "reveal") && <section className={`broadcastCard ${state.scores_revealed?"revealed":""}`}>
        <div className="broadcastImage">{identified&&state.contestant?.image_url?<img src={state.contestant.image_url} alt=""/>:<div className="broadcastSilhouette">✦</div>}<div className="imageEdge"/></div>
        <div className="broadcastInfo"><span className="broadcastKicker"><i/> MGI ALL STARS <span>·</span> LIVE RESULT</span><div className="broadcastContestantNo">{identified?`CONTESTANT #${number}`:`CONTESTANT #${number || "—"}`}</div><h1>{title || "Stage is ready"}</h1>{identified&&state.contestant?.country&&<h2>{state.contestant.country}</h2>}
          {scoresVisible && graphic !== "contestant" && <div className="broadcastScores"><div className="broadcastScoreHead"><span>JURY SCORES</span><i/><span>TOTAL</span></div><div className="broadcastJudgeScores">{state.scores.map((s,i)=><div key={`${s.judge}-${i}`}><small>{s.judge}</small><b>{s.score.toFixed(1)}</b></div>)}</div><div className="broadcastTotal"><span>FINAL SCORE</span><strong>{state.total.toFixed(1)}</strong></div></div>}
          {state.mode==="no_face"&&!identified&&<div className="identityHold">IDENTITY WITHHELD <span>·</span> SCORES NOT REVEALED</div>}
        </div><div className="broadcastBrand">✦<small>MGI<br/>ALL STARS</small></div><div className="broadcastGoldLine"/>
      </section>}
      {(graphic === "top5" || graphic === "leaderboard") && <section className="leaderboardCard"><header><span className="eyebrow">MGI ALL STARS · OFFICIAL RESULTS</span><h1>{graphic === "top5"?"THE TOP 5":"FINAL LEADERBOARD"}</h1><p>THE CROWN IS CLOSER THAN EVER</p></header><div className="leaderRows">{(graphic==="top5"?state.ranking.slice(0,5):state.ranking).map((entry,i)=><div className={`leaderRow ${i===0?"leaderWinner":""}`} key={entry.number}><span className="leaderRank">{String(entry.rank).padStart(2,"0")}</span>{identified&&entry.image_url?<img src={entry.image_url} alt=""/>:<span className="leaderThumb">✦</span>}<div><b>{state.mode==="no_face"&&!state.results_published?`CONTESTANT #${entry.number}`:entry.name}</b><small>{state.mode==="no_face"&&!state.results_published?"":""}{state.mode!=="no_face"||state.results_published?entry.country:"IDENTITY WITHHELD"}</small></div><strong>{state.results_published?entry.total.toFixed(1):"—"}</strong></div>)}{!state.results_published&&<div className="resultsPending">FINAL RESULTS WILL BE REVEALED BY THE HOST</div>}</div><span className="leaderBrand">✦ &nbsp; MGI ALL STARS</span><div className="broadcastGoldLine"/></section>}
      <div className="overlayLiveTag"><i/> LIVE</div>
    </>}
    <span className={`connectionTag ${connected?"connected":""}`}>{connected?"LIVE DATA":"CONNECTING"}</span>
    <a className="overlayAdminLink" href="/admin">OPEN CONTROL ↗</a>
  </main>;
}
