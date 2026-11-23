import { Suspense } from "react";
import { PublicDemo } from "./public-demo";
import "../introduction.css";
export default function Page() {
  return <Suspense fallback={<main className="intro-main"><p role="status">Loading the public sample…</p></main>}><PublicDemo /></Suspense>;
}
