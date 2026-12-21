/**
 * Deterministic procedural quant avatar traits + SVG.
 * Seed from a stable agent id (preferred), then slug, then display name.
 * Pure module — safe for Job Board / candidate identity reuse.
 */

export type QuantAvatarSeedInput = {
  id?: string | null;
  slug?: string | null;
  name?: string | null;
};

export type QuantAvatarFaceTone = "warm" | "cool" | "deep" | "pale" | "olive" | "chrome" | "ember";
export type QuantAvatarHairStyle =
  | "buzz"
  | "side_part"
  | "spiky"
  | "bun"
  | "bald"
  | "mohawk"
  | "bob"
  | "fluff";
export type QuantAvatarEyeStyle = "dots" | "almond" | "visor" | "glow";
export type QuantAvatarMouth = "smile" | "smirk" | "flat" | "open" | "grin";
export type QuantAvatarAccessory =
  | "none"
  | "round_glasses"
  | "square_glasses"
  | "visor"
  | "monocle"
  | "headset"
  | "eyepatch";
export type QuantAvatarCollar = "turtleneck" | "blazer" | "hoodie" | "vest" | "polo";
export type QuantAvatarFaceShape = "round" | "oval" | "square";
export type QuantAvatarMark = "none" | "freckles" | "scar" | "dot";

export type QuantAvatarTraits = {
  seed: string;
  hash: number;
  bg: string;
  bgAccent: string;
  faceTone: QuantAvatarFaceTone;
  faceShape: QuantAvatarFaceShape;
  hairStyle: QuantAvatarHairStyle;
  hairColor: string;
  eyeStyle: QuantAvatarEyeStyle;
  eyeColor: string;
  mouth: QuantAvatarMouth;
  accessory: QuantAvatarAccessory;
  collar: QuantAvatarCollar;
  collarColor: string;
  accent: string;
  mark: QuantAvatarMark;
  brow: boolean;
};

const FACE_TONES: QuantAvatarFaceTone[] = [
  "warm",
  "cool",
  "deep",
  "pale",
  "olive",
  "chrome",
  "ember",
];
const HAIR_STYLES: QuantAvatarHairStyle[] = [
  "buzz",
  "side_part",
  "spiky",
  "bun",
  "bald",
  "mohawk",
  "bob",
  "fluff",
];
const EYE_STYLES: QuantAvatarEyeStyle[] = ["dots", "almond", "visor", "glow"];
const MOUTHS: QuantAvatarMouth[] = ["smile", "smirk", "flat", "open", "grin"];
const ACCESSORIES: QuantAvatarAccessory[] = [
  "none",
  "round_glasses",
  "square_glasses",
  "visor",
  "monocle",
  "headset",
  "eyepatch",
];
const COLLARS: QuantAvatarCollar[] = ["turtleneck", "blazer", "hoodie", "vest", "polo"];
const FACE_SHAPES: QuantAvatarFaceShape[] = ["round", "oval", "square"];
const MARKS: QuantAvatarMark[] = ["none", "freckles", "scar", "dot"];

/** Dark-floor friendly backgrounds — high contrast at 32px. */
const BACKGROUNDS = [
  ["#1a2740", "#2d4a7a"],
  ["#1e2a22", "#3d5c45"],
  ["#2a1f18", "#5c4030"],
  ["#241828", "#4a3560"],
  ["#0f2430", "#1e4d5c"],
  ["#2a2210", "#6b5420"],
  ["#1c2438", "#3a5080"],
  ["#201818", "#5a3030"],
  ["#142018", "#2a5040"],
  ["#181828", "#383868"],
] as const;

const HAIR_COLORS = [
  "#1a1a1e",
  "#2c1810",
  "#4a3020",
  "#8b6914",
  "#c4a35a",
  "#d4d0c8",
  "#3b82f6",
  "#22c55e",
  "#ef4444",
  "#a78bfa",
  "#f0d48a",
  "#0ea5e9",
];

const EYE_COLORS = ["#0a1210", "#1e3a5f", "#14532d", "#7c2d12", "#22c55e", "#3b82f6", "#f0d48a"];

const COLLAR_COLORS = [
  "#1a2332",
  "#243044",
  "#1a3d32",
  "#3b2a1a",
  "#2a2040",
  "#1e293b",
  "#0f172a",
  "#334155",
];

const ACCENTS = ["#3b82f6", "#22c55e", "#c4a35a", "#ef4444", "#f0d48a", "#0ea5e9", "#a78bfa", "#f59e0b"];

const FACE_FILL: Record<QuantAvatarFaceTone, string> = {
  warm: "#d4a574",
  cool: "#c4b5a0",
  deep: "#8b5a3c",
  pale: "#e8d5c4",
  olive: "#b08968",
  chrome: "#9aa8b8",
  ember: "#c4785a",
};

const FACE_STROKE: Record<QuantAvatarFaceTone, string> = {
  warm: "#a07040",
  cool: "#8a7a68",
  deep: "#5c3824",
  pale: "#c4a890",
  olive: "#7a5a40",
  chrome: "#6a7888",
  ember: "#8a4830",
};

/** Resolve a stable seed string from available quant identifiers. */
export function resolveQuantAvatarSeed(input: QuantAvatarSeedInput): string {
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (id) return id;
  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (slug) return slug;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name) return name.toLowerCase();
  return "quant-unknown";
}

/** FNV-1a 32-bit hash — stable across JS runtimes. */
export function hashQuantAvatarSeed(seed: string): number {
  let h = 0x811c9dc5;
  const s = seed.length === 0 ? "quant-unknown" : seed;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)!]!;
}

/** Generate deterministic visual traits from a seed string. */
export function generateQuantAvatarTraits(seedInput: string | QuantAvatarSeedInput): QuantAvatarTraits {
  const seed =
    typeof seedInput === "string" ? resolveQuantAvatarSeed({ id: seedInput }) : resolveQuantAvatarSeed(seedInput);
  const hash = hashQuantAvatarSeed(seed);
  const rng = mulberry32(hash);

  const [bg, bgAccent] = pick(rng, BACKGROUNDS);
  const faceTone = pick(rng, FACE_TONES);
  const faceShape = pick(rng, FACE_SHAPES);
  const hairStyle = pick(rng, HAIR_STYLES);
  const hairColor = pick(rng, HAIR_COLORS);
  const eyeStyle = pick(rng, EYE_STYLES);
  const eyeColor = pick(rng, EYE_COLORS);
  const mouth = pick(rng, MOUTHS);
  // Bias accessories toward something visible (~72% chance of gear).
  const accessory = rng() < 0.28 ? "none" : pick(rng, ACCESSORIES.filter((a) => a !== "none"));
  const collar = pick(rng, COLLARS);
  const collarColor = pick(rng, COLLAR_COLORS);
  const accent = pick(rng, ACCENTS);
  const mark = rng() < 0.55 ? "none" : pick(rng, MARKS.filter((m) => m !== "none"));
  const brow = rng() < 0.65;

  return {
    seed,
    hash,
    bg,
    bgAccent,
    faceTone,
    faceShape,
    hairStyle,
    hairColor,
    eyeStyle,
    eyeColor,
    mouth,
    accessory,
    collar,
    collarColor,
    accent,
    mark,
    brow,
  };
}

/** Compact fingerprint for tests / uniqueness checks. */
export function quantAvatarTraitKey(traits: QuantAvatarTraits): string {
  return [
    traits.bg,
    traits.faceTone,
    traits.faceShape,
    traits.hairStyle,
    traits.hairColor,
    traits.eyeStyle,
    traits.mouth,
    traits.accessory,
    traits.collar,
    traits.mark,
  ].join("|");
}

function faceGeometry(shape: QuantAvatarFaceShape): { cx: number; cy: number; rx: number; ry: number } {
  if (shape === "oval") return { cx: 32, cy: 30, rx: 14, ry: 17 };
  if (shape === "square") return { cx: 32, cy: 31, rx: 15, ry: 15 };
  return { cx: 32, cy: 30, rx: 15, ry: 15.5 };
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Render a self-contained SVG string (64×64 viewBox). */
export function renderQuantAvatarSvg(
  traits: QuantAvatarTraits,
  opts?: { title?: string; /** Unique suffix so multiple avatars on one page don't clash gradient ids. */ uid?: string },
): string {
  const face = faceGeometry(traits.faceShape);
  const fill = FACE_FILL[traits.faceTone];
  const stroke = FACE_STROKE[traits.faceTone];
  const title = opts?.title ? `<title>${escapeXml(opts.title)}</title>` : "";
  const gradId = `qa-bg-${traits.hash.toString(16)}${opts?.uid ? `-${escapeXml(opts.uid)}` : ""}`;

  const hair = renderHair(traits);
  const eyes = renderEyes(traits);
  const brows = traits.brow
    ? `<path d="M20 26 q6 -3 10 0" fill="none" stroke="${traits.hairColor}" stroke-width="1.4" stroke-linecap="round"/>
       <path d="M34 26 q6 -3 10 0" fill="none" stroke="${traits.hairColor}" stroke-width="1.4" stroke-linecap="round"/>`
    : "";
  const mouth = renderMouth(traits);
  const mark = renderMark(traits);
  const accessory = renderAccessory(traits);
  const collar = renderCollar(traits);
  const faceEl =
    traits.faceShape === "square"
      ? `<rect x="${face.cx - face.rx}" y="${face.cy - face.ry}" width="${face.rx * 2}" height="${face.ry * 2}" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`
      : `<ellipse cx="${face.cx}" cy="${face.cy}" rx="${face.rx}" ry="${face.ry}" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-hidden="${opts?.title ? "false" : "true"}">${title}
  <defs>
    <linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${traits.bg}"/>
      <stop offset="100%" stop-color="${traits.bgAccent}"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="12" fill="url(#${gradId})"/>
  <circle cx="12" cy="10" r="18" fill="${traits.bgAccent}" opacity="0.35"/>
  <circle cx="54" cy="52" r="16" fill="${traits.bg}" opacity="0.45"/>
  ${collar}
  ${hair}
  ${faceEl}
  ${mark}
  ${brows}
  ${eyes}
  ${mouth}
  ${accessory}
</svg>`;
}

function renderHair(t: QuantAvatarTraits): string {
  const c = t.hairColor;
  switch (t.hairStyle) {
    case "bald":
      return "";
    case "buzz":
      return `<path d="M17 28 c2 -14 28 -14 30 0 c-2 -8 -28 -8 -30 0z" fill="${c}"/>`;
    case "side_part":
      return `<path d="M16 30 c1 -16 14 -18 20 -16 c8 2 12 8 13 16 c-6 -10 -18 -12 -33 0z" fill="${c}"/>
              <path d="M30 14 c8 0 14 6 16 16" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`;
    case "spiky":
      return `<path d="M18 28 L22 10 L26 26 L32 8 L38 26 L42 10 L46 28 Q32 18 18 28z" fill="${c}"/>`;
    case "bun":
      return `<ellipse cx="32" cy="12" rx="7" ry="6" fill="${c}"/>
              <path d="M17 28 c2 -12 28 -12 30 0 c-4 -7 -26 -7 -30 0z" fill="${c}"/>`;
    case "mohawk":
      return `<path d="M28 30 L30 6 L34 6 L36 30 Q32 24 28 30z" fill="${c}"/>
              <path d="M20 28 c2 -6 22 -6 24 0 c-4 -4 -20 -4 -24 0z" fill="${c}" opacity="0.85"/>`;
    case "bob":
      return `<path d="M15 24 c2 -14 32 -14 34 0 v14 c-2 4 -8 6 -17 6 s-15 -2 -17 -6z" fill="${c}"/>`;
    case "fluff":
      return `<circle cx="20" cy="20" r="8" fill="${c}"/>
              <circle cx="32" cy="14" r="9" fill="${c}"/>
              <circle cx="44" cy="20" r="8" fill="${c}"/>
              <path d="M16 28 c4 -10 28 -10 32 0" fill="${c}"/>`;
    default:
      return "";
  }
}

function renderEyes(t: QuantAvatarTraits): string {
  const c = t.eyeColor;
  switch (t.eyeStyle) {
    case "dots":
      return `<circle cx="25" cy="30" r="2.2" fill="${c}"/><circle cx="39" cy="30" r="2.2" fill="${c}"/>`;
    case "almond":
      return `<ellipse cx="25" cy="30" rx="3.2" ry="2.4" fill="${c}"/>
              <ellipse cx="39" cy="30" rx="3.2" ry="2.4" fill="${c}"/>
              <circle cx="25.5" cy="29.5" r="0.8" fill="#e8eef7"/>
              <circle cx="39.5" cy="29.5" r="0.8" fill="#e8eef7"/>`;
    case "visor":
      return `<rect x="20" y="27" width="24" height="6" rx="2" fill="${t.accent}" opacity="0.95"/>
              <rect x="21" y="28" width="10" height="4" rx="1" fill="#0a1210" opacity="0.35"/>
              <rect x="33" y="28" width="10" height="4" rx="1" fill="#0a1210" opacity="0.35"/>`;
    case "glow":
      return `<circle cx="25" cy="30" r="3" fill="${t.accent}" opacity="0.9"/>
              <circle cx="39" cy="30" r="3" fill="${t.accent}" opacity="0.9"/>
              <circle cx="25" cy="30" r="1.4" fill="#e8eef7"/>
              <circle cx="39" cy="30" r="1.4" fill="#e8eef7"/>`;
    default:
      return "";
  }
}

function renderMouth(t: QuantAvatarTraits): string {
  const stroke = FACE_STROKE[t.faceTone];
  switch (t.mouth) {
    case "smile":
      return `<path d="M26 38 q6 5 12 0" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round"/>`;
    case "smirk":
      return `<path d="M27 38 q8 4 12 -1" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round"/>`;
    case "flat":
      return `<path d="M27 39 h10" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round"/>`;
    case "open":
      return `<ellipse cx="32" cy="39.5" rx="3.5" ry="2.5" fill="#3a2030" stroke="${stroke}" stroke-width="1"/>`;
    case "grin":
      return `<path d="M25 37.5 q7 7 14 0" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round"/>
              <path d="M27 38.5 h10" fill="none" stroke="#e8eef7" stroke-width="1" opacity="0.7"/>`;
    default:
      return "";
  }
}

function renderMark(t: QuantAvatarTraits): string {
  const stroke = FACE_STROKE[t.faceTone];
  switch (t.mark) {
    case "none":
      return "";
    case "freckles":
      return `<circle cx="22" cy="34" r="0.9" fill="${stroke}" opacity="0.55"/>
              <circle cx="25" cy="36" r="0.8" fill="${stroke}" opacity="0.5"/>
              <circle cx="41" cy="34" r="0.9" fill="${stroke}" opacity="0.55"/>
              <circle cx="39" cy="36" r="0.8" fill="${stroke}" opacity="0.5"/>`;
    case "scar":
      return `<path d="M40 24 l4 6" fill="none" stroke="${stroke}" stroke-width="1.2" opacity="0.7"/>`;
    case "dot":
      return `<circle cx="38" cy="35" r="1.3" fill="${t.accent}"/>`;
    default:
      return "";
  }
}

function renderAccessory(t: QuantAvatarTraits): string {
  const a = t.accent;
  switch (t.accessory) {
    case "none":
      return "";
    case "round_glasses":
      return `<circle cx="25" cy="30" r="5.5" fill="none" stroke="${a}" stroke-width="1.5"/>
              <circle cx="39" cy="30" r="5.5" fill="none" stroke="${a}" stroke-width="1.5"/>
              <path d="M30.5 30 h3" stroke="${a}" stroke-width="1.4"/>
              <path d="M19.5 29 h-3 M44.5 29 h3" stroke="${a}" stroke-width="1.3"/>`;
    case "square_glasses":
      return `<rect x="19.5" y="26.5" width="11" height="8" rx="1.5" fill="none" stroke="${a}" stroke-width="1.5"/>
              <rect x="33.5" y="26.5" width="11" height="8" rx="1.5" fill="none" stroke="${a}" stroke-width="1.5"/>
              <path d="M30.5 30 h3" stroke="${a}" stroke-width="1.4"/>`;
    case "visor":
      // Skip if eyes already drew a visor bar.
      if (t.eyeStyle === "visor") {
        return `<path d="M18 24 h28" stroke="${a}" stroke-width="2" stroke-linecap="round" opacity="0.8"/>`;
      }
      return `<rect x="18" y="26" width="28" height="8" rx="3" fill="${a}" opacity="0.85"/>
              <rect x="20" y="27.5" width="24" height="5" rx="2" fill="#0a1210" opacity="0.45"/>`;
    case "monocle":
      return `<circle cx="39" cy="30" r="5.5" fill="none" stroke="${a}" stroke-width="1.6"/>
              <path d="M39 35.5 v6" stroke="${a}" stroke-width="1.2"/>
              <circle cx="39" cy="42.5" r="1" fill="${a}"/>`;
    case "headset":
      return `<path d="M16 28 c0 -12 32 -12 32 0" fill="none" stroke="${a}" stroke-width="2.2"/>
              <rect x="13" y="28" width="5" height="10" rx="2" fill="${a}"/>
              <rect x="46" y="28" width="5" height="10" rx="2" fill="${a}"/>
              <circle cx="18" cy="42" r="2.5" fill="${a}"/>`;
    case "eyepatch":
      return `<path d="M18 28 h16 l-2 5 h-12z" fill="#0a1210" opacity="0.85"/>
              <path d="M18 28 h28" stroke="#0a1210" stroke-width="1.5"/>`;
    default:
      return "";
  }
}

function renderCollar(t: QuantAvatarTraits): string {
  const c = t.collarColor;
  const a = t.accent;
  switch (t.collar) {
    case "turtleneck":
      return `<path d="M14 52 c6 -10 30 -10 36 0 v12 H14z" fill="${c}"/>
              <rect x="28" y="48" width="8" height="4" rx="1" fill="${a}" opacity="0.7"/>`;
    case "blazer":
      return `<path d="M10 54 c8 -14 36 -14 44 0 v10 H10z" fill="${c}"/>
              <path d="M32 44 l-8 20 M32 44 l8 20" fill="none" stroke="${a}" stroke-width="1.4"/>
              <circle cx="32" cy="52" r="1.6" fill="${a}"/>`;
    case "hoodie":
      return `<path d="M12 50 c8 -12 32 -12 40 0 v14 H12z" fill="${c}"/>
              <path d="M22 48 q10 6 20 0" fill="none" stroke="${a}" stroke-width="1.5" opacity="0.6"/>`;
    case "vest":
      return `<path d="M14 52 c6 -10 30 -10 36 0 v12 H14z" fill="${c}"/>
              <path d="M24 48 v18 M40 48 v18" stroke="${a}" stroke-width="1.5"/>
              <path d="M24 56 h16" stroke="${a}" stroke-width="1.2" opacity="0.7"/>`;
    case "polo":
      return `<path d="M14 52 c6 -10 30 -10 36 0 v12 H14z" fill="${c}"/>
              <path d="M28 46 l4 8 l4 -8" fill="${a}" opacity="0.85"/>`;
    default:
      return "";
  }
}
