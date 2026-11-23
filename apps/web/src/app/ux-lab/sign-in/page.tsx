import { Suspense } from "react";
import { LabAuth } from "../lab-auth";
export default function Page() { return <Suspense fallback={<p role="status">Loading sign-in…</p>}><LabAuth /></Suspense>; }
