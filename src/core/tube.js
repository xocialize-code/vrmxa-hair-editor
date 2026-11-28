// Profile locks ("tubes"): a lock made from ONE curve by sweeping a cross-section along it, and twist painted along it
// (plan §5, phase 4a). The method is Stylized HairMesh Creator V1 1.0.3's, by catarackta (see NOTICE): its profile
// modifier and Twist extra (hair-modeler.html 9574–10153: BUILTIN_PROFILES, tri, tubeRadius, framesAlong, profAt,
// tubeRings, the twist branch of applyExtras, maskAt).
//
// Changes from V1: the tube stays live (V1 converts it into curves and walls to make the mesh; here conversion meshes
// it directly, so it stays editable); its loops are placed by the group's loop settings like a walled lock's
// (spineRows), not 96 or 200 even rings; one twist per tube, stored on it, instead of a list of extras.
//
// A tube: { id, group, name, curve, profs: [start, middle, end], r: [start, middle, end] (m), rot: [start, middle,
// end] (degrees), collapse, tipLen, twist: { deg, mask: [MASK_N numbers −1…1] } }
// A profile is [[x, y], …] in −1…1: x across the lock, y outward (away from the head's vertical axis); the three
// profiles have the same number of points, and each point goes from one to the next along the lock.
import { resample, polylineLength } from './curve.js';
import { spineRows, atF, CONV_DEFAULTS } from './rows.js';
import { sub, add, scale, dot, cross, normalize, lengthSq, dist, clamp } from './vec.js';
import { lifted } from './volume.js';

export const PROFILES = Object.freeze({
  Quad: [[-1, -0.35], [1, -0.35], [1, 0.35], [-1, 0.35]],
  Trapezoid: [[-1, -0.35], [1, -0.35], [0.55, 0.35], [-0.55, 0.35]],
  Triangle: [[-1, -0.35], [1, -0.35], [0, 0.5]],
  Circle: [...Array(8).keys()].map((k) => [Math.cos((k * Math.PI) / 4 - Math.PI / 2), Math.sin((k * Math.PI) / 4 - Math.PI / 2)]),
  'Half circle': [...Array(6).keys()].map((k) => [Math.cos((k * Math.PI) / 5), Math.sin((k * Math.PI) / 5) * 0.8 - 0.35]),
});
export const TUBE_DEFAULTS = Object.freeze({ rot: [0, 0, 0], collapse: true, tipLen: 0.25 });
export const TWIST_DEFAULTS = Object.freeze({ deg: 180 });
export const MASK_N = 96; // V1's MASK_N: weights at even shares of the curve's length
const TWIST_CW = -1; // V1: weight +1 turns the profile `deg` clockwise, seen from the root
const NS = 160;

const ease = (s) => s * s * (3 - 2 * s);
/** Start → middle → end, smooth in between (V1's tri). */
export const tri = (a, b, c, t) => (t < 0.5 ? a + (b - a) * ease(t * 2) : b + (c - b) * ease(t * 2 - 1));

/** The radius at a share t of the length; with the tip collapsing, the last `tipLen` narrows to a point. */
export function tubeRadius(tube, t) {
  let r = tri(tube.r[0], tube.r[1], tube.r[2], t);
  const L = clamp(tube.tipLen ?? 0.25, 0.01, 1);
  if (tube.collapse && t > 1 - L) { const u = (1 - t) / L; r *= u * (2 - u); }
  return Math.max(r, 0);
}

export function profAt(tube, t) {
  const [A, B, C] = tube.profs;
  return A.map((q, j) => [tri(q[0], B[j][0], C[j][0], t), tri(q[1], B[j][1], C[j][1], t)]);
}

/** The twist weight at a share t of the length (V1's maskAt: linear between the samples). */
export function maskAt(mask, t) {
  if (!mask?.length) return 0;
  const x = clamp(t, 0, 1) * (mask.length - 1), i = Math.min(Math.floor(x), mask.length - 2);
  return mask[i] + (mask[i + 1] - mask[i]) * (x - i);
}

/**
 * Frames along a polyline, carried without twisting (parallel transport). The first normal points away from the head's
 * vertical axis through `center` (up when the line runs along that axis): V1's framesAlong. → [{ p, T, N, B }]
 */
export function framesAlong(P, center = [0, 0, 0]) {
  const n = P.length;
  const T = P.map((_, i) => { const t = sub(P[Math.min(i + 1, n - 1)], P[Math.max(i - 1, 0)]); return lengthSq(t) > 1e-20 ? normalize(t) : [0, -1, 0]; });
  const perp = (v, t) => sub(v, scale(t, dot(v, t)));
  const h = [P[0][0] - center[0], 0, P[0][2] - center[2]];
  let N = perp(h, T[0]);
  if (lengthSq(h) < 1e-12 || lengthSq(N) < 0.09 * lengthSq(h)) N = perp([0, 1, 0], T[0]);
  if (lengthSq(N) < 1e-12) N = perp([1, 0, 0], T[0]);
  N = normalize(N);
  return P.map((p, i) => {
    if (i) {
      N = rotateBetween(N, T[i - 1], T[i]);
      N = perp(N, T[i]);
      if (lengthSq(N) < 1e-12) N = perp([0, 1, 0], T[i]);
      N = normalize(N);
    }
    return { p, T: T[i], N, B: normalize(cross(N, T[i])) };
  });
}

// v turned by the rotation that takes unit vector a onto unit vector b (Rodrigues)
function rotateBetween(v, a, b) {
  const k = cross(a, b), s = Math.hypot(...k), c = dot(a, b);
  if (s < 1e-12) return c > 0 ? v.slice() : scale(v, -1);
  const u = scale(k, 1 / s);
  return add(add(scale(v, c), scale(cross(u, v), s)), scale(u, dot(u, v) * (1 - c)));
}

/** A sensible start radius: half the median wall width in the document, else 6 % of the curve; 2–20 % of its length. */
export function autoRadius(doc, line, samples) {
  const L = polylineLength(line) || 0.1;
  const widths = [];
  for (const w of doc.walls) {
    const A = samples.get(w.a), B = samples.get(w.b);
    if (A?.length && B?.length) widths.push(dist(A[Math.floor(A.length / 2)], B[Math.floor(B.length / 2)]));
  }
  widths.sort((a, b) => a - b);
  const r = widths.length ? widths[Math.floor(widths.length / 2)] / 2 : L * 0.06;
  return clamp(r, L * 0.02, L * 0.2);
}

// ---- curls and waves (V1's Curls and Noise extras, hair-modeler.html 9652–9750) -----------------------------------
// curl: { r: [4 coil radii, m], d: [4 turns per quarter], phase (degrees), follow } — the centre line winds round its
// path: r and d at the root, 1/3, 2/3 and the tip, smooth between (V1's four); with follow the profile turns with it.
// wave: { amp (m), freq (waves over the lock), rot (degrees: the plane it waves in, turned about the line), pure (0…1:
// from V1's irregular mix of waves to one clean sine), seed } — the centre line waves to and fro in one plane.
export const CURL_DEFAULTS = Object.freeze({ d: [1.5, 1.5, 1.5, 1.5], phase: 0, follow: false }); // r: 1.5 × the radius
export const WAVE_DEFAULTS = Object.freeze({ freq: 3, rot: 0, pure: 1, seed: 1 }); // amp: the radius
const four = (v, t) => { const u = clamp(t, 0, 1) * 3, k = Math.min(Math.floor(u), 2), s = ease(u - k); return v[k] + (v[k + 1] - v[k]) * s; };
const rootIn = (t) => ease(clamp(t / 0.08, 0, 1)); // the root stays where it is
export const curlTurns = (c) => c.d.reduce((s, v) => s + v, 0);

// the centre line displaced by the curl and wave, and the extra turn of the profile: V1's applyExtras (curl, noise)
function applyCurlWave(tube, F) {
  const n = F.length, off = F.map(() => [0, 0, 0]), turn = new Array(n).fill(0);
  const w = tube.wave;
  if (w && w.amp > 0) {
    const seed = (w.seed ?? 1) * 12.9898, ph = (k) => (Math.sin(seed * (k + 1) * 78.233) * 43758.5453) % (2 * Math.PI);
    const a = ((w.rot || 0) * Math.PI) / 180, k1 = clamp(w.pure ?? 1, 0, 1);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), q = 2 * Math.PI * (w.freq || 1) * t, f = F[i];
      const U = add(scale(f.N, Math.cos(a)), scale(f.B, Math.sin(a)));
      const s1 = (0.75 * Math.sin(q + ph(0)) + 0.25 * Math.sin(2.13 * q + ph(1))) * (1 - k1) + Math.sin(q + ph(0)) * k1;
      off[i] = add(off[i], scale(U, w.amp * rootIn(t) * s1));
    }
  }
  const c = tube.curl;
  if (c) {
    let th = ((c.phase || 0) * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      if (i) th += (2 * Math.PI * four(c.d, t) * 4) / (n - 1); // d turns per quarter of the lock
      const R = four(c.r, t) * rootIn(t), f = F[i];
      off[i] = add(off[i], add(scale(f.N, R * Math.cos(th)), scale(f.B, R * Math.sin(th))));
      if (c.follow) turn[i] += th;
    }
  }
  return { P: F.map((f, i) => add(f.p, off[i])), turn };
}

/**
 * The rings of a tube: its loops placed along its centre line (curled and waved when it has them) by the group's loop
 * settings, each the profile at that share of the curve, sized, turned (rotation, twist, a following curl) and carried
 * on the line's frames. → { rings: [[[x, y, z], …], …], cent: ring centres, along: distance along the line (m) } or null
 */
export function tubeRings(tube, line, { conv = CONV_DEFAULTS, center = [0, 0, 0] } = {}) {
  if (!line || line.length < 2 || polylineLength(line) < 1e-6) return null;
  // more samples for a lock that curls or waves a lot (V1's extraRings)
  let n = NS;
  if (tube.curl) n = Math.max(n, curlTurns(tube.curl) * 24 + 24);
  if (tube.wave?.amp > 0) n = Math.max(n, (tube.wave.freq || 1) * 16 + 24);
  n = Math.min(Math.round(n), 900);
  const P0 = resample(line, n);
  let F = framesAlong(P0, center), turn = null;
  if (tube.curl || tube.wave?.amp > 0) { const r = applyCurlWave(tube, F); F = framesAlong(r.P, center); turn = r.turn; }
  const P = F.map((f) => f.p);
  const L = [0];
  for (let i = 1; i < n; i++) L.push(L[i - 1] + dist(P[i], P[i - 1]));
  const rows = spineRows(P, { ...CONV_DEFAULTS, ...conv });
  const tw = tube.twist;
  const rings = [], cent = [], along = [];
  for (const r of rows) {
    const i = clamp(Math.floor(r.f), 0, n - 2), s = r.f - i;
    const p = atF(P, r.f);
    // t: the share of the curve (the samples are even along it), which the profiles, radius and painted weights follow
    const t = r.f / (n - 1), a0 = L[i] + (L[i + 1] - L[i]) * s;
    // the frame between samples i and i+1, carried on (no twist of its own)
    const f0 = F[i], f1 = F[i + 1];
    const T = normalize(add(scale(f0.T, 1 - s), scale(f1.T, s)));
    const Nm = add(scale(f0.N, 1 - s), scale(f1.N, s));
    const N = normalize(sub(Nm, scale(T, dot(Nm, T))));
    const B = normalize(cross(N, T));
    const ang = (tri(tube.rot[0], tube.rot[1], tube.rot[2], t) * Math.PI) / 180
      + (tw ? ((tw.deg ?? 180) * Math.PI / 180) * TWIST_CW * maskAt(tw.mask, t) : 0)
      + (turn ? turn[i] + (turn[i + 1] - turn[i]) * s : 0);
    const nn = add(scale(N, Math.cos(ang)), scale(B, Math.sin(ang))), b = sub(scale(B, Math.cos(ang)), scale(N, Math.sin(ang)));
    const rad = tubeRadius(tube, t);
    rings.push(profAt(tube, t).map(([x, y]) => add(add(p, scale(b, x * rad)), scale(nn, y * rad))));
    cent.push(p);
    along.push(a0);
  }
  return { rings, cent, along };
}

/**
 * The tube's surface: rings × profile points, closed around, open at the ends; faces turned outward.
 * → { pos, faces, rows, cols, cent, along } or null
 */
export function tubeMesh(tube, line, opts = {}) {
  const R = tubeRings(tube, line, opts);
  if (!R || R.rings.length < 2) return null;
  const n = R.rings[0].length, rows = R.rings.length;
  const pos = R.rings.flat();
  const faces = [];
  let vote = 0;
  for (let k = 0; k < rows - 1; k++) for (let j = 0; j < n; j++) {
    const q = [k * n + j, k * n + ((j + 1) % n), (k + 1) * n + ((j + 1) % n), (k + 1) * n + j];
    const fn = cross(sub(pos[q[2]], pos[q[0]]), sub(pos[q[3]], pos[q[1]]));
    const mid = scale(q.reduce((acc, i) => add(acc, pos[i]), [0, 0, 0]), 0.25);
    vote += Math.sign(dot(fn, sub(mid, R.cent[k])));
    faces.push(q);
  }
  if (vote < 0) for (const q of faces) q.reverse();
  const vol = opts.conv?.volume;
  const out = vol > 0 ? pos.map((p, v) => lifted(p, R.along[Math.floor(v / n)], vol, opts.center || [0, 0, 0])) : pos;
  return { pos: out, faces, rows, cols: n, cent: R.cent, along: R.along };
}

/** A new tube's profiles: three copies of a preset. */
export const profilesOf = (name) => [0, 1, 2].map(() => (PROFILES[name] || PROFILES.Quad).map((q) => [...q]));

/**
 * A point inserted after point j in every profile (they keep the same count): halfway along the edge j → j+1.
 */
export function insertProfilePoint(profs, j) {
  return profs.map((P) => { const a = P[j], b = P[(j + 1) % P.length]; const out = P.map((q) => [...q]); out.splice(j + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); return out; });
}
/** Point j removed from every profile; a profile keeps at least three. */
export function removeProfilePoint(profs, j) {
  if (profs[0].length <= 3) return profs;
  return profs.map((P) => P.filter((_, k) => k !== j).map((q) => [...q]));
}

/** Paint the twist mask: samples within `reach(i)` (0…1, a falloff) move toward `target` by `amount` (V1's Absolute mode)
 *  or, with `smooth`, toward their neighbours' average. → a new mask */
export function paintMask(mask, weightOf, { target = 0.5, amount = 0.5, smooth = false } = {}) {
  const m = (mask?.length === MASK_N ? mask : new Array(MASK_N).fill(0)).slice();
  const src = m.slice();
  for (let i = 0; i < MASK_N; i++) {
    const w = weightOf(i);
    if (w <= 0) continue;
    if (smooth) {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - 3); k <= Math.min(MASK_N - 1, i + 3); k++) { s += src[k]; c++; }
      m[i] = src[i] + (s / c - src[i]) * w * 0.5;
    } else m[i] = clamp(src[i] + (target - src[i]) * w * amount, -1, 1);
  }
  return m.map((v) => Math.round(v * 1000) / 1000);
}
