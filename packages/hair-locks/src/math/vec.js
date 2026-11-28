// Small 3-vector helpers on plain [x, y, z] arrays. No dependencies.

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
/** a + b * k */
export const madd = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Unit vector, or null when the input is too short to have a direction. */
export function unit(a, eps = 1e-12) {
  const l = length(a);
  return l > eps ? [a[0] / l, a[1] / l, a[2] / l] : null;
}

/** Unit vector, or `fallback` when the input has no direction. */
export const unitOr = (a, fallback) => unit(a) || fallback;

/** The part of `v` that is square to the unit vector `n`. */
export const reject = (v, n) => madd(v, n, -dot(v, n));

/** Rotate `v` about the unit axis `k` by `angle` radians (Rodrigues). */
export function rotateAbout(v, k, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}

/** Signed angle from `a` to `b` about the unit axis `k`; both are taken square to `k`. */
export function signedAngle(a, b, k) {
  return Math.atan2(dot(cross(a, b), k), dot(a, b));
}

/** Unsigned angle between two vectors, 0 when either has no direction. */
export function angleBetween(a, b) {
  const la = length(a), lb = length(b);
  if (la < 1e-12 || lb < 1e-12) return 0;
  return Math.atan2(length(cross(a, b)), dot(a, b));
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const smoothstep = (lo, hi, v) => {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};
