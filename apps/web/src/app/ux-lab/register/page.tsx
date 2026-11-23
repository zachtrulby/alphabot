import { Suspense } from "react";
import { LabAuth } from "../lab-auth";
export default function Page() { return <Suspense fallback={<p role="status">Loading account form…</p>}><LabAuth registration /></Suspense>; }
