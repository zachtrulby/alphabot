#!/usr/bin/env bash
# Assemble showcase product trailer from Playwright scene clips + title cards.
# Every title card plays *before* its matching UI scene.
# Usage: bash scripts/showcase/assemble-trailer.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLIPS="${SHOWCASE_CLIP_DIR:-/tmp/alphabot-showcase/clips}"
WORK="/tmp/alphabot-showcase/trailer-work"
OUT_DOCS="$ROOT/docs/site/assets/showcase"
OUT_MEDIA="$ROOT/media/showcase"
ART="/opt/cursor/artifacts"
FONT_BOLD="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG="/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

mkdir -p "$WORK" "$OUT_DOCS" "$OUT_MEDIA" "$ART"

make_title() {
  local name="$1"
  local head="$2"
  local sub="$3"
  local out="$WORK/${name}.mp4"
  ffmpeg -y -f lavfi -i "color=c=0x0c0f14:s=1440x900:d=1.8" \
    -vf "drawtext=fontfile=${FONT_BOLD}:text='${head}':fontcolor=0xf0d48a:fontsize=46:x=(w-text_w)/2:y=h*0.38,drawtext=fontfile=${FONT_REG}:text='${sub}':fontcolor=0x8b9bb4:fontsize=24:x=(w-text_w)/2:y=h*0.52" \
    -c:v libx264 -pix_fmt yuv420p -t 1.8 "$out" </dev/null
  printf '%s\n' "$out"
}

echo "Building title cards…"
T_INTRO=$(make_title "title-open" "Alphabot · Ticker House" "Paper trading that feels like a firm")
T_SETUP=$(make_title "title-setup" "Easy paper setup" "~\$100k sim · no broker keys required")
T_CAMPUS=$(make_title "title-campus" "Ticker House Campus" "Firm HQ map · enter any wing")
T_FLOOR=$(make_title "title-floor" "Hire quants on the Floor" "Multi-desk pilots · Hire · Modify · Fire")
T_DESK=$(make_title "title-desk" "Live desk · Why" "Chart · tape · structured decision traces")
T_HQ=$(make_title "title-hq" "Trading HQ · Simulation Lab" "Event queue · thoughts · animated handoffs")
T_CLOSE=$(make_title "title-close" "Ready when you are" "Opt into custodial live trading later")

echo "Normalizing scene clips…"
# Cap each UI scene so title+scenes stay in the ~45–60s trailer window.
declare -A SCENE_MAX=(
  [scene-setup]=8
  [scene-campus]=7
  [scene-floor]=7
  [scene-desk]=8
  [scene-hq]=9
)
SCENE_ORDER=(scene-setup scene-campus scene-floor scene-desk scene-hq)
SCENE_PATHS=()
for s in "${SCENE_ORDER[@]}"; do
  f="$CLIPS/${s}.webm"
  if [[ ! -f "$f" ]]; then
    echo "Missing clip: $f" >&2
    exit 1
  fi
  out="$WORK/${s}.mp4"
  max="${SCENE_MAX[$s]}"
  ffmpeg -y -i "$f" -t "$max" -an -c:v libx264 -pix_fmt yuv420p \
    -vf "scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2,fps=30" \
    "$out" </dev/null
  SCENE_PATHS+=("$out")
done

# Title → matching UI scene, strictly ordered.
LIST="$WORK/concat.txt"
{
  echo "file '${T_INTRO}'"
  echo "file '${T_SETUP}'"
  echo "file '${SCENE_PATHS[0]}'"
  echo "file '${T_CAMPUS}'"
  echo "file '${SCENE_PATHS[1]}'"
  echo "file '${T_FLOOR}'"
  echo "file '${SCENE_PATHS[2]}'"
  echo "file '${T_DESK}'"
  echo "file '${SCENE_PATHS[3]}'"
  echo "file '${T_HQ}'"
  echo "file '${SCENE_PATHS[4]}'"
  echo "file '${T_CLOSE}'"
} >"$LIST"

MP4="$OUT_DOCS/alphabot-product-trailer.mp4"
WEBM="$OUT_DOCS/alphabot-product-trailer.webm"

echo "Concatenating trailer…"
ffmpeg -y -f concat -safe 0 -i "$LIST" -c:v libx264 -pix_fmt yuv420p \
  -movflags +faststart -crf 23 -preset medium "$MP4" </dev/null
ffmpeg -y -i "$MP4" -c:v libvpx-vp9 -b:v 600k -an "$WEBM" </dev/null

cp -f "$MP4" "$OUT_MEDIA/"
cp -f "$WEBM" "$OUT_MEDIA/"
cp -f "$MP4" "$ART/alphabot_product_trailer.mp4"
cp -f "$WEBM" "$ART/alphabot_product_trailer.webm"

for f in "$OUT_DOCS"/*.png; do
  [[ -f "$f" ]] || continue
  base="$(basename "$f" .png)"
  cp -f "$f" "$OUT_MEDIA/${base}.png"
  cp -f "$f" "$ART/showcase_${base}.png"
done

echo "Trailer written:"
ls -lh "$MP4" "$WEBM"
ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$MP4"
