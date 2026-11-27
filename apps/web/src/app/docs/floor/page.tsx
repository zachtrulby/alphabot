import Link from "next/link";

export default function DocsFloorPage() {
  return (
    <article className="docs-article">
      <h1>Trading Floor get-started</h1>
      <p>
        Authenticated home is the <Link href="/dashboard/campus">Campus</Link> map (Ticker House). The Floor is where
        your quants run. Stay on paper until you deliberately opt into Live later.
      </p>

      <h2>Golden path (paper)</h2>
      <ol>
        <li>
          Finish or skim <Link href="/dashboard/getting-started">Getting Started</Link> — Paper mode, kill{" "}
          <strong>off</strong>, optional broker or <strong>Skip</strong>.
        </li>
        <li>
          Open <Link href="/dashboard/campus">Campus</Link>, then enter the <strong>Trading Floor</strong>.
        </li>
        <li>
          <strong>Hire</strong> a Basic strategy quant (or another preset). Up to 20 quants can trade at once.
        </li>
        <li>
          On the quant card, start trading if needed, then open its <strong>Live desk</strong> for chart, tape, and
          PnL.
        </li>
      </ol>

      <h2>Hire · Modify · Fire</h2>
      <ul>
        <li>
          <strong>Hire</strong> — create a quant from a preset, blank, or clone and optionally activate it.
        </li>
        <li>
          <strong>Modify</strong> — change the contract (symbols, risk dials, published version).
        </li>
        <li>
          <strong>Fire</strong> — stop trading and soft-archive to the{" "}
          <Link href="/dashboard/legacies">Wall of Legacies</Link> (recoverable, not deleted).
        </li>
      </ul>
      <p className="muted">
        You act as Board President: you can Hire / Modify / Fire anytime. The Boardroom may propose HR; you clear those
        proposals. Trading decisions on the Floor can move without President consensus — only HR needs your clearance.
      </p>

      <h2>Kill switch</h2>
      <p>
        The status bar on Campus, Floor, Getting Started, and Connect shows Paper / Kill / Bot. When kill is{" "}
        <strong>on</strong>, bots stop and new orders are blocked (open live orders may be canceled; positions are not
        flattened). Use <strong>Turn kill off to trade</strong> before paper ticks.
      </p>

      <h2>Live desk</h2>
      <p>
        Click a floor card to open that quant’s desk: live chart, algorithm actions, trade tape, and PnL. The desk is
        where you watch holds and fills for one rules-based bot. Deep forensic runs also link out to Mind map.
      </p>

      <h2>Manager’s Office &amp; Boardroom</h2>
      <ul>
        <li>
          <Link href="/dashboard/floor/office">Manager’s Office</Link> — board reports upstairs, hiring candidates, and
          inbox items from the board. Tone can track Floor-wide paper P/L and stakeholder packets.
        </li>
        <li>
          <Link href="/dashboard/committee">Boardroom</Link> — steering evaluations and HR proposals. You clear Hire /
          Modify / Fire as President; trading evals may apply without your OK.
        </li>
      </ul>

      <p className="docs-callout" role="note">
        <strong>Live is optional.</strong> Paper is the default after register. Connect → Live always asks for explicit
        confirmation. Getting Started never enables Live.
      </p>
    </article>
  );
}
