/** Build sample covariance from column matrix (rows = observations, cols = series). */
export function sampleCovariance(matrix: number[][]): number[][] {
  const n = matrix.length;
  if (n < 2) {
    return [[1e-8]];
  }
  const d = matrix[0].length;
  const means = new Array(d).fill(0);
  for (const row of matrix) {
    for (let j = 0; j < d; j++) means[j] += row[j]!;
  }
  for (let j = 0; j < d; j++) means[j]! /= n;
  const cov = Array.from({ length: d }, () => new Array(d).fill(0));
  for (const row of matrix) {
    for (let i = 0; i < d; i++) {
      for (let j = 0; j < d; j++) {
        cov[i]![j]! += (row[i]! - means[i]!) * (row[j]! - means[j]!);
      }
    }
  }
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < d; j++) {
      cov[i]![j]! /= n - 1;
    }
  }
  return ridge(cov, 1e-6);
}

function ridge(cov: number[][], lambda: number): number[][] {
  return cov.map((row, i) => row.map((v, j) => (i === j ? v + lambda : v)));
}

/** Cholesky lower triangular L with LL^T = A (A must be SPD). */
export function cholesky(a: number[][]): number[][] {
  const n = a.length;
  const l = Array.from({ length: n }, () => new Array(n).fill(0) as number[]);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[i]![j]!;
      for (let k = 0; k < j; k++) sum -= l[i]![k]! * l[j]![k]!;
      if (i > j) {
        l[i]![j]! = sum / (l[j]![j]! + 1e-12);
      } else {
        l[i]![j]! = Math.sqrt(Math.max(sum, 1e-12));
      }
    }
  }
  return l;
}

/** z ~ N(0, I) => Lz ~ N(0, LL^T). */
export function multivariateNormalDraw(mean: number[], cov: number[][], rng: () => number): number[] {
  const d = mean.length;
  const L = cholesky(cov);
  const z = new Array(d).fill(0).map(() => boxMuller(rng));
  const out = new Array(d).fill(0);
  for (let i = 0; i < d; i++) {
    let s = 0;
    for (let j = 0; j <= i; j++) s += L[i]![j]! * z[j]!;
    out[i]! = mean[i]! + s;
  }
  return out;
}

function boxMuller(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}
