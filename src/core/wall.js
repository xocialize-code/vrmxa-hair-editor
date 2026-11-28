// Walls: the surface stretched between two curves, drawn live while the curves are edited (plan §5, phase 2).
//
// The wall itself (rows across the two curves, an outward side decided once on the widest row and kept continuous, a
// bulge of bulge × width × sin(πs) along it, quads with one winding per wall) is adapted from Stylized HairMesh
// Creator V1 1.0.3 by catarackta, "surfaceData" (hair-modeler.html lines 3998–4070), with the author's permission
// (see NOTICE). Changes: arrays instead of Vector3; crown roots, junction fades and
// second walls are left for later phases.
//
// The rows come from the lock's row table (rows.js), the same the conversion uses.
import { sub, add, scale, addScaled, cross, dot, length, lengthSq, normalize, dist } from './vec.js';
import { sampleCurve } from './curve.js';
import { getCurve, WALL_DEFAULTS } from './document.js';
import { lockTables, lockWalls } from './convert.js';

/** Spec's head in its head-bone space, metres: how large it is and where its middle is (measured on spec.vrm). The
 *  viewport measures the head it loads and passes its own. */
export const SPEC_HEAD = Object.freeze({ scale: 0.226, center: [0, 0.093, 0.002] });


/** Where across a wall the segment lines sit (V1's segPos, with its spread and offset left at 0 for now). */
const segPos = (s) => s;

/** A context for curve maths over a document. */
export function curveContext(doc) {
  return { pos: (id) => doc.anchors[id], curves: doc.curves };
}

/** Every curve's samples, by id. */
export const SAMPLES_PER_SPAN = 16;

export function sampleCurves(doc, per = SAMPLES_PER_SPAN) {
  const ctx = curveContext(doc), out = new Map();
  for (const c of doc.curves) out.set(c.id, sampleCurve(c, ctx, per).map((s) => s.p));
  return out;
}

/** One wall's mesh from its two curves' rows A and B (same length), the lock's row centres and the head's middle. */
export function wallMesh(A, B, cent, settings, head = SPEC_HEAD, closedRows = null) {
  const R = A.length, segs = Math.max(1, settings.segs | 0), M = segs + 1, bulge = settings.bulge ?? WALL_DEFAULTS.bulge;
  const nr = [], wd = [];
  let prev = null;
  for (let k = 0; k < R; k++) {
    const w = sub(B[k], A[k]);
    wd.push(length(w));
    const k0 = Math.max(k - 1, 0), k1 = Math.min(k + 1, R - 1);
    const t = sub(add(A[k1], B[k1]), add(A[k0], B[k0]));
    let n = cross(t, w);
    if (lengthSq(n) < 1e-16) n = prev ? prev.slice() : [0, 0, 1];
    n = normalize(n);
    prev = n;
    nr.push(n);
  }
  // "outward" decided once, on the widest row, then kept continuous along the wall (per-row tests flip near the tip,
  // where the width collapses, and fold the mesh)
  let kr = 0;
  wd.forEach((w, k) => { if (w > wd[kr]) kr = k; });
  const mid = scale(add(A[kr], B[kr]), 0.5);
  let out = cent ? sub(mid, cent[kr]) : null;
  if (!out || lengthSq(out) < 1e-8 * head.scale * head.scale) out = sub(mid, head.center);
  if (dot(nr[kr], out) < 0) nr[kr] = scale(nr[kr], -1);
  for (let k = kr + 1; k < R; k++) if (dot(nr[k], nr[k - 1]) < 0) nr[k] = scale(nr[k], -1);
  for (let k = kr - 1; k >= 0; k--) if (dot(nr[k], nr[k + 1]) < 0) nr[k] = scale(nr[k], -1);
  if (settings.flip) for (let k = 0; k < R; k++) nr[k] = scale(nr[k], -1);

  // a facing wall of joined locks (join.js): `closedRows` are its rows on the shared trunk, left out of the mesh; its
  // bulge fades out towards them over 30 % of its length, so below the fork the two locks' inner sides meet without
  // crossing (V1's junction fade)
  let fade = () => 1;
  if (closedRows?.size && R > 1) {
    const Lf = Math.max(1, (R - 1) * 0.3), dz = new Array(R).fill(Infinity);
    let last = -Infinity;
    for (let k = 0; k < R; k++) { if (closedRows.has(k)) last = k; dz[k] = k - last; }
    last = Infinity;
    for (let k = R - 1; k >= 0; k--) { if (closedRows.has(k)) last = k; dz[k] = Math.min(dz[k], last - k); }
    const ease = (s) => s * s * (3 - 2 * s);
    fade = (k) => ease(Math.min(Math.max(dz[k] / Lf, 0), 1));
  }
  const pos = [];
  for (let k = 0; k < R; k++) {
    const w = sub(B[k], A[k]);
    for (let j = 0; j < M; j++) {
      const s = segPos(j / segs);
      pos.push(addScaled(addScaled(A[k], w, s), nr[k], bulge * fade(k) * wd[k] * Math.sin(Math.PI * s)));
    }
  }
  const faces = [];
  let vote = 0;
  for (let k = 0; k < R - 1; k++) for (let j = 0; j < segs; j++) {
    if (closedRows?.has(k) && closedRows.has(k + 1)) continue; // on the shared trunk: the other lock's surface there
    const q = [k * M + j, k * M + j + 1, (k + 1) * M + j + 1, (k + 1) * M + j];
    const fn = cross(sub(pos[q[2]], pos[q[0]]), sub(pos[q[3]], pos[q[1]]));
    vote += Math.sign(dot(fn, nr[k]));
    faces.push(q);
  }
  if (vote < 0) for (const q of faces) q.reverse(); // one outward winding per wall
  return { pos, faces, rows: R, cols: M, normals: nr };
}

/**
 * The preview walls of a document: [{ wall, group, pos, faces, rows, cols, normals }], one per wall, on each lock's
 * real row table (rows.js), so the preview shows the loops the conversion will make.
 */
export function buildWalls(doc, { head = SPEC_HEAD, samples = sampleCurves(doc) } = {}) {
  const out = [];
  for (const lock of lockTables(doc, { samples })) out.push(...lockWalls(lock, head));
  return out;
}

/** The head's size and middle from points on it (head space): what V1 calls S.scale and S.center. */
export function headFrame(points) {
  if (!points.length) return SPEC_HEAD;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of points) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
  return { scale: Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]), center: [0, 1, 2].map((k) => (mn[k] + mx[k]) / 2) };
}

/** The point on a curve nearest to p, with its distance (for picking and snapping). */
export function nearestOnLine(points, p) {
  let best = { d: Infinity, i: -1 };
  points.forEach((q, i) => { const d = dist(q, p); if (d < best.d) best = { d, i }; });
  return best;
}

export { getCurve };
