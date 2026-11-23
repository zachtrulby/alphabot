import { Suspense } from "react";
import { StrategyLab } from "../../strategy-lab";
export default function Page() { return <Suspense fallback={<p>Loading Strategy Lab…</p>}><StrategyLab /></Suspense>; }
