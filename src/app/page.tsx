import Link from "next/link";

export default function Home() {
  return <main className="portal">
    <div className="portalGlow" />
    <header className="brand"><span className="brandMark">✦</span><span>MGI <b>ALL STARS</b></span><span className="brandRule"/><small>LIVE SCORING SYSTEM</small></header>
    <section className="portalHero">
      <p className="eyebrow"><i /> THE SHOW IS YOURS</p>
      <h1>Every score.<br/><em>Every moment.</em></h1>
      <p className="heroCopy">One stage. A world of voices. The live scoring and broadcast command center for MGI All Stars.</p>
      <div className="portalLinks">
        <Link className="portalCard adminCard" href="/admin"><span>01 / COMMAND</span><strong>Admin Control</strong><small>Manage the show, judges & results <b>↗</b></small></Link>
        <Link className="portalCard" href="/judge"><span>02 / JURY</span><strong>Judge Scoring</strong><small>Submit your score securely <b>↗</b></small></Link>
        <Link className="portalCard" href="/overlay"><span>03 / BROADCAST</span><strong>OBS Overlay</strong><small>Transparent live graphics <b>↗</b></small></Link>
      </div>
    </section>
    <footer className="portalFoot"><span>BUILT FOR THE SPOTLIGHT</span><span>REAL-TIME · CONNECTED · LIVE</span><span>© MGI ALL STARS</span></footer>
  </main>;
}
