/** P3: map external score [-1,1] into feature bump for MC / signals. */
export function sentimentFeature(score: number, weight: number): number {
  const clamped = Math.max(-1, Math.min(1, score));
  return clamped * weight;
}
