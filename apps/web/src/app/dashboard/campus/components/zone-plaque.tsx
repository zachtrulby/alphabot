"use client";

import Link from "next/link";
import type { ReactNode } from "react";

/** Brass plaque click-area — stamp-press on active; not avatar/block bounce. */
export function ZonePlaque(props: {
  href: string;
  title: string;
  subtitle: string;
  peek?: string;
  zoneClass: string;
  children?: ReactNode;
}) {
  return (
    <Link
      href={props.href}
      className={`campus-zone ${props.zoneClass}`}
      aria-label={`${props.title}. ${props.subtitle}${props.peek ? `. ${props.peek}` : ""}`}
    >
      <span className="campus-zone-deco" aria-hidden>
        {props.children}
      </span>
      <span className="campus-plaque">
        <span className="campus-plaque-title">{props.title}</span>
        <span className="campus-plaque-sub">{props.subtitle}</span>
        {props.peek ? <span className="campus-plaque-peek">{props.peek}</span> : null}
        <span className="campus-plaque-enter">Enter →</span>
      </span>
    </Link>
  );
}
