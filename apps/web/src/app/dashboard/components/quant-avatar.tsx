"use client";

import { useId } from "react";
import {
  generateQuantAvatarTraits,
  renderQuantAvatarSvg,
  resolveQuantAvatarSeed,
  type QuantAvatarSeedInput,
} from "@/lib/quant-avatar";

export type QuantAvatarStatus = "live" | "idle" | "legacy" | "candidate" | "none";

export type QuantAvatarProps = QuantAvatarSeedInput & {
  /** Pixel size of the avatar square (default 40). */
  size?: number;
  /** Optional status ring that matches Floor / Legacy framing. */
  status?: QuantAvatarStatus;
  /** Accessible label; defaults to name or "Quant". */
  label?: string;
  className?: string;
  title?: string;
};

/**
 * Deterministic procedural SVG avatar for a quant.
 * Same id/slug/name always yields the same face across Floor, Desk, HQ, etc.
 */
export function QuantAvatar({
  id,
  slug,
  name,
  size = 40,
  status = "none",
  label,
  className,
  title,
}: QuantAvatarProps) {
  const uid = useId().replace(/:/g, "");
  const seed = resolveQuantAvatarSeed({ id, slug, name });
  const traits = generateQuantAvatarTraits(seed);
  const alt = label ?? (name?.trim() || "Quant");
  const svg = renderQuantAvatarSvg(traits, { title: title ?? alt, uid });

  const statusClass = status && status !== "none" ? ` quant-avatar--${status}` : "";

  return (
    <span
      className={`quant-avatar${statusClass}${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={alt}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
