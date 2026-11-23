import Link from "next/link";
import catalogue from "./sample-data/public-samples.json";
import { PriceSampleChart } from "./public-sample-view";

export function PublicHeader({ sample }: { sample?: string }) {
  const suffix = sample ? `?${new URLSearchParams({ sample })}` : "";
  return <header className="intro-header"><Link className="ux-brand" href="/"><span className="ux-monogram" aria-hidden="true">A</span><span>Alphabot<small>Ideas worth testing.</small></span></Link><Link className="intro-sign-in" href={`/ux-lab/sign-in${suffix}`}>Sign in</Link></header>;
}
export function Introduction() {
  const sample = catalogue.samples["balanced.ranging"];
  return <div className="ux-lab intro-surface"><PublicHeader /><main id="introduction" className="intro-main">
    <section className="intro-hero"><div className="intro-copy"><p className="ux-eyebrow">A place to develop your trading ideas</p><h1>Build a trading agent.<br /><em>Test your ideas.</em><br />Understand its decisions.</h1><p className="intro-lead">Turn a simple trading rule into an agent you can study. Try generated markets, see why it acts or waits, and improve one setting at a time.</p><div className="intro-cta"><Link className="btn" href="/ux-lab/try">Try Alphabot</Link><span>No account needed for the sample.</span></div><p className="intro-safety">Synthetic simulations only. No real money. No orders.</p></div>
      <aside className="intro-preview" aria-label="Example of the experience"><div className="intro-preview-top"><span className="ux-tag">A real calculation · a synthetic market</span><span className="muted">Ranging</span></div><h2>What does an agent see in a dip?</h2><PriceSampleChart prices={catalogue.datasets.ranging.bars["BTC/USDT"]["1h"].map(b => b.close)} label="Ranging synthetic sample" /><div className="intro-preview-note"><span className="intro-small-label">Balanced price-dip rule</span><p>{sample.signal.action === "buy" ? "This sample proposed a buy. A more patient setting waits." : "This sample waited for a qualifying dip."}</p><small>Precomputed with Alphabot’s existing engine. No trades occurred.</small></div></aside>
    </section>
    <section className="intro-story" aria-labelledby="intro-value"><div><p className="ux-eyebrow">Start with a question</p><h2 id="intro-value">“What if my agent waited for a bigger dip?”</h2><p>You don’t need to know the equations to ask a useful question. Start with one existing price-dip strategy, change its sensitivity, then inspect the evidence.</p></div><div className="intro-loop"><p><strong>Build a rule you understand.</strong><span>An agent is a saved trading configuration, not a promise of intelligence.</span></p><p><strong>Test in a safe setting.</strong><span>Explore trending, ranging, and volatile generated prices.</span></p><p><strong>Learn from the decision.</strong><span>See the inputs and limitations, save a version, and test a change.</span></p></div></section>
    <section className="intro-boundary"><h2>A research starting point.</h2><p>This prototype demonstrates a strategy-building workflow, not investment advice or proof of profitability. Samples use generated data and a simplified model. The sample experience explains those limits before you create an account.</p></section>
  </main><footer className="intro-footer"><span>Alphabot · product-discovery prototype</span><Link href="/dashboard/campus">Ticker House · original experience</Link></footer></div>;
}
