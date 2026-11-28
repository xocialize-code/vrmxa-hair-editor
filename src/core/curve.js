// Curves through anchors: cubic Bézier spans with automatic handles.
// Adapted from Stylized HairMesh Creator V1 1.0.3 by catarackta, "Curve math" (hair-modeler.html lines 909–1133), with
// the author's permission (see NOTICE). Changes: plain [x, y, z] arrays instead of
// three's Vector3; anchors are ids into the document's anchor table, so curves that share an anchor share its position;
// junction curves, rotated junctions and frozen handles are left for later phases.
//
// A curve is { anchors: [id, …], round, fair, closed }. `ctx` is { pos(id) → [x, y, z], curves: [all curves] }.
import { add, sub, scale, addScaled, dot, cross, length, lengthSq, dist, normalize, lerp, clamp } from './vec.js';

/** A point on the cubic Bézier p0 p1 p2 p3 at t. */
export function bez(p0, p1, p2, p3, t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [p0[0] * a + p1[0] * b + p2[0] * c + p3[0] * d, p0[1] * a + p1[1] * b + p2[1] * c + p3[1] * d, p0[2] * a + p1[2] * b + p2[2] * c + p3[2] * d];
}

/**
 * The Bessel tangent at inner anchor i of positions P: the direction of the parabola through it and its neighbours.
 * The shorter chord weighs more, so unevenly spaced anchors still give a clean arc instead of a kink.
 */
export function autoTangent(P, i) {
  const d0 = sub(P[i], P[i - 1]), d1 = sub(P[i + 1], P[i]);
  const h0 = length(d0), h1 = length(d1);
  if (h0 < 1e-9) return normalize(d1);
  if (h1 < 1e-9) return normalize(d0);
  const t = add(scale(d0, h1 / h0), scale(d1, h0 / h1));
  return lengthSq(t) < 1e-14 ? normalize(sub(P[i + 1], P[i - 1])) : normalize(t);
}

const positions = (c, ctx) => c.anchors.map((id) => ctx.pos(id));

// Curves welded along a run of anchors (a shared trunk) share one tangent at every anchor of the run, so their shared
// spans are the very same curve. Curves that only cross at one anchor don't affect each other.
function sharedTangent(c, i, ctx, P) {
  const A = c.anchors, own = autoTangent(P, i);
  let sum = own, n = 1;
  for (const h of ctx.curves) {
    if (h === c) continue;
    const k = h.anchors.indexOf(A[i]);
    if (k <= 0 || k >= h.anchors.length - 1) continue;
    const hp = h.anchors[k - 1], hn = h.anchors[k + 1];
    let s = 0;
    if (hp === A[i - 1] || hn === A[i + 1]) s = 1;
    else if (hp === A[i + 1] || hn === A[i - 1]) s = -1;
    if (!s) continue;
    sum = addScaled(sum, autoTangent(positions(h, ctx), k), s);
    n++;
  }
  return n > 1 && lengthSq(sum) > 1e-12 ? normalize(sum) : own;
}

/** The circle through three points: { o, n, r }, or null when they lie on one line. */
export function circleThrough(a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), n = cross(ab, ac), n2 = lengthSq(n);
  if (n2 < 1e-10 * lengthSq(ab) * lengthSq(ac)) return null;
  const o = add(scale(add(scale(cross(n, ab), lengthSq(ac)), scale(cross(ac, n), lengthSq(ab))), 1 / (2 * n2)), a);
  return { o, n: normalize(n), r: dist(o, a) };
}

/** The handle length that makes a Bézier span a circular arc of radius r between two points d apart. */
export const arcHandle = (d, r) => { const th = 2 * Math.asin(clamp(d / (2 * r), 0, 1)); return (4 / 3) * Math.tan(th / 4) * r; };

const shared = (c, id, ctx) => ctx.curves.some((h) => h !== c && h.anchors.includes(id));

// Roundness (curve.round, 0–1): each anchor's tangent and handle lengths move towards those of the circular arc
// through it and its neighbours: with three anchors, a parabola at 0 and a circle at 1. Shared anchors keep the common
// tangent (welded trunks must stay identical).
function roundAt(c, i, dir, lenIn, lenOut, ctx, P) {
  const n = P.length, k = c.round || 0;
  if (!(k > 0) || c.closed || n < 3 || shared(c, c.anchors[i], ctx)) return null;
  const j = clamp(i, 1, n - 2), C = circleThrough(P[j - 1], P[j], P[j + 1]);
  if (!C) return null;
  let t = normalize(cross(C.n, sub(P[i], C.o)));
  if (dot(t, sub(P[j + 1], P[j - 1])) < 0) t = scale(t, -1);
  return {
    dir: normalize(lerp(dir, t, k)),
    lenIn: i > 0 ? lenIn + (arcHandle(dist(P[i], P[i - 1]), C.r) - lenIn) * k : lenIn,
    lenOut: i < n - 1 ? lenOut + (arcHandle(dist(P[i], P[i + 1]), C.r) - lenOut) * k : lenOut,
  };
}

// The derivatives of the natural C2 cubic spline through the anchors (chord-length parameters).
export function fairSpline(P) {
  const n = P.length, h = [];
  for (let i = 0; i < n - 1; i++) h.push(Math.max(dist(P[i], P[i + 1]), 1e-9));
  const d = h.map((hh, i) => scale(sub(P[i + 1], P[i]), 1 / hh));
  const a = [], b = [], cc = [], r = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) { a.push(0); b.push(2); cc.push(1); r.push(scale(d[0], 3)); }
    else if (i === n - 1) { a.push(1); b.push(2); cc.push(0); r.push(scale(d[n - 2], 3)); }
    else { a.push(h[i]); b.push(2 * (h[i - 1] + h[i])); cc.push(h[i - 1]); r.push(addScaled(scale(d[i - 1], 3 * h[i]), d[i], 3 * h[i - 1])); }
  }
  for (let i = 1; i < n; i++) { const w = a[i] / b[i - 1]; b[i] -= w * cc[i - 1]; r[i] = addScaled(r[i], r[i - 1], -w); } // Thomas algorithm
  const D = new Array(n);
  D[n - 1] = scale(r[n - 1], 1 / b[n - 1]);
  for (let i = n - 2; i >= 0; i--) D[i] = scale(addScaled(r[i], D[i + 1], -cc[i]), 1 / b[i]);
  return { D, h };
}

/** The handles at anchor i: { hin, hout }. */
export function curveHandles(c, i, ctx, P = positions(c, ctx), fair = null) {
  const n = P.length, p = P[i];
  let lenIn = i > 0 ? dist(p, P[i - 1]) / 3 : 0;
  let lenOut = i < n - 1 ? dist(p, P[i + 1]) / 3 : 0;
  let dir;
  if (c.closed && n > 2) { // a ring: neighbours wrap around
    const T = [P[(i + n - 1) % n], p, P[(i + 1) % n]];
    dir = autoTangent(T, 1);
    lenIn = dist(p, T[0]) / 3;
    lenOut = dist(p, T[2]) / 3;
  } else if (i > 0 && i < n - 1) {
    dir = sharedTangent(c, i, ctx, P);
    const r = roundAt(c, i, dir, lenIn, lenOut, ctx, P);
    if (r) ({ dir, lenIn, lenOut } = r);
  } else if (n < 2) {
    return { hin: p, hout: p };
  } else {
    // a natural end: aim at the neighbour's facing handle, so the end span is a smooth arc
    const k = i === 0 ? 1 : n - 2;
    let aim = normalize(sub(P[k], p));
    if (n > 2) {
      const hk = curveHandles(c, k, ctx, P, fair);
      const t = sub(i === 0 ? hk.hin : hk.hout, p);
      if (lengthSq(t) > 1e-14) aim = normalize(t);
    }
    dir = i === 0 ? aim : scale(aim, -1);
    const r = roundAt(c, i, dir, lenIn, lenOut, ctx, P);
    if (r) ({ dir, lenIn, lenOut } = r);
  }
  let hin = addScaled(p, dir, -lenIn), hout = addScaled(p, dir, lenOut);
  // Smoothing (curve.fair, 0–1): the handles move towards those of the C2 spline through the same anchors, the
  // smoothest curve the anchors allow. Shared anchors stay as they are.
  const k = c.fair || 0;
  if (k > 0 && !c.closed && n >= 3 && !shared(c, c.anchors[i], ctx)) {
    const F = fair || fairSpline(P);
    if (i > 0) hin = lerp(hin, addScaled(p, F.D[i], -F.h[i - 1] / 3), k);
    if (i < n - 1) hout = lerp(hout, addScaled(p, F.D[i], F.h[i] / 3), k);
  }
  return { hin, hout };
}

/** The curve's Bézier spans, [[p0, p1, p2, p3], …]. */
export function curveSegs(c, ctx) {
  const P = positions(c, ctx);
  if (P.length < 2) return [];
  const fair = (c.fair || 0) > 0 && P.length >= 3 ? fairSpline(P) : null;
  const H = P.map((_, i) => curveHandles(c, i, ctx, P, fair));
  const segs = [];
  for (let i = 0; i < P.length - 1; i++) segs.push([P[i], H[i].hout, H[i + 1].hin, P[i + 1]]);
  if (c.closed && P.length > 2) { const l = P.length - 1; segs.push([P[l], H[l].hout, H[0].hin, P[0]]); }
  return segs;
}

/** Points along the curve, `per` to a span, ending on the last anchor: [{ p, seg }]. */
export function sampleCurve(c, ctx, per = 24) {
  const segs = curveSegs(c, ctx), out = [];
  if (!segs.length) return c.anchors.length ? [{ p: ctx.pos(c.anchors[0]), seg: 0 }] : [];
  segs.forEach((s, si) => { for (let k = 0; k < per; k++) out.push({ p: bez(s[0], s[1], s[2], s[3], k / per), seg: si }); });
  out.push({ p: segs[segs.length - 1][3], seg: segs.length - 1 });
  return out;
}

/** A polyline resampled to `count` points evenly spaced by arc length. */
export function resample(points, count) {
  if (points.length < 2 || count < 2) return points.slice(0, Math.max(1, count)).map((p) => p.slice());
  const L = [0];
  for (let i = 1; i < points.length; i++) L.push(L[i - 1] + dist(points[i], points[i - 1]));
  const total = L[L.length - 1];
  if (total < 1e-12) return Array.from({ length: count }, () => points[0].slice());
  const out = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = (total * k) / (count - 1);
    while (j < L.length - 2 && L[j + 1] < s) j++;
    const span = L[j + 1] - L[j];
    out.push(lerp(points[j], points[j + 1], span > 0 ? (s - L[j]) / span : 0));
  }
  return out;
}

/** The length of a polyline. */
export function polylineLength(points) {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += dist(points[i], points[i - 1]);
  return s;
}
