// The crown: the top of the head around the parting (plan §11, phase 3c).
//
// Adapted from Stylized HairMesh Creator V1 1.0.3 by catarackta, "Crown" (hair-modeler.html 10955–11451), with the
// author's permission (see NOTICE). A crown is: the parting line (a curve), the lower
// connector (a curve, a horseshoe open at the front) and crown curves running from the lower connector up to the
// parting line, sharing their end anchors with both. It builds the reference topology: vertical loops from the lower
// connector up to the parting line, rings parallel to the connector, converging in a fan of triangles at the back end of
// the parting (the whorl), at most WHORL_IN loops reaching one parting vertex. A lock whose wall starts on the lower
// connector gets matching columns there, so the crown and the lock meet loop to loop.
// Changes from V1: no exclusion zones, no 'seam' whorl mode, no rings setting in the UI (rings follow the loop step),
// attached-but-not-shared anchors are not used (curves share the connectors' anchors).
import { add, sub, scale, dist, lerp, clamp, cross, dot, normalize } from './vec.js';
import { resample, polylineLength } from './curve.js';

export const WHORL_IN = 2;

// The reference crown, from V1 (CROWN_TMPL: a Maya scene of a crown, in centimetres, y up, the back towards −z): the
// parting line (whorl first), the lower connector front-left → back → front-right, and nine crown curves from the
// connector to the parting line.
export const CROWN_TEMPLATE = Object.freeze({
  part: [[-0.292, 152.001, -7.159], [-0.214, 152.122, -5.566], [-0.178, 152.0, -3.971], [-0.125, 151.931, -2.401], [-0.124, 151.477, -0.875]],
  rad: [
    [[-5.735, 149.179, -1.348], [-3.175, 151.339, -0.846], [-0.124, 151.477, -0.875]],
    [[-6.453, 149.263, -3.354], [-4.716, 151.037, -3.06], [-2.526, 152.181, -2.831], [-0.104, 152.044, -2.731]],
    [[-6.471, 149.467, -7.359], [-4.828, 151.209, -6.546], [-2.642, 152.281, -5.862], [-0.214, 152.122, -5.546]],
    [[-5.019, 149.634, -9.876], [-3.809, 151.168, -8.771], [-2.046, 152.068, -7.713], [-0.219, 152.102, -6.412]],
    [[-0.107, 149.854, -11.674], [-0.096, 151.022, -10.384], [-0.114, 151.859, -8.865], [-0.292, 152.001, -7.159]],
    [[3.096, 149.895, -10.844], [2.21, 151.144, -9.463], [0.999, 152.017, -8.034], [-0.219, 152.102, -6.412]],
    [[6.348, 149.778, -6.906], [4.503, 151.371, -6.274], [2.234, 152.354, -5.786], [-0.214, 152.122, -5.546]],
    [[6.358, 149.591, -3.248], [4.493, 151.161, -2.743], [2.264, 152.222, -2.39], [-0.144, 151.826, -2.094]],
    [[5.768, 149.475, -1.29], [3.2, 151.35, -0.85], [-0.124, 151.477, -0.875]],
  ],
  width: 13.2, // the reference's width at the lower connector's height
  depth: 2.6, // the lower connector, below the top of the head
  back: [0, 149.6, -11.45], // the back point of the lower connector
});

/**
 * The template placed on a head: `fit` = { scale (m per template cm), back: [x, y, z] (where the back point of the
 * lower connector goes, head space) }. The template's back faces −z and its front +z, as Spec's head does.
 * → { part: [p…], rad: [[p…]…] }
 */
export function placeCrown(fit) {
  const T = CROWN_TEMPLATE, b = T.back;
  const to = (p) => [(p[0] - b[0]) * fit.scale + fit.back[0], (p[1] - b[1]) * fit.scale + fit.back[1], (p[2] - b[2]) * fit.scale + fit.back[2]];
  return { part: T.part.map(to), rad: T.rad.map((r) => r.map(to)) };
}

// arc lengths of a polyline, and the point at share t
function arcs(P) { const L = [0]; for (let i = 1; i < P.length; i++) L.push(L[i - 1] + dist(P[i], P[i - 1])); return L; }
function pointAtShare(P, L, t) {
  const d = clamp(t, 0, 1) * L[L.length - 1];
  let i = 0;
  while (i < L.length - 2 && L[i + 1] < d) i++;
  const s = L[i + 1] - L[i];
  return lerp(P[i], P[i + 1], s > 0 ? clamp((d - L[i]) / s, 0, 1) : 0);
}

/**
 * The crown's mesh. `crown` = { part, low } curve ids; `samples` the curves' polylines by id; `doc` for which curves
 * end on the connectors and which walls start on the lower one; `perSpan` samples per curve span; `step` the loop step.
 * → { pos, faces, info } or null.
 */
export function crownMesh(doc, crown, samples, { step, perSpan = 16, rings = 0 }) {
  const partC = doc.curves.find((c) => c.id === crown.part), lowC = doc.curves.find((c) => c.id === crown.low);
  const PP = samples.get(crown.part), LP = samples.get(crown.low);
  if (!partC || !lowC || !PP || !LP || PP.length < 2 || LP.length < 2) return null;
  const PL = arcs(PP), LL = arcs(LP);
  // where an anchor sits on a connector, as a share of its length
  const connT = (c, P, L, a) => { const i = c.anchors.indexOf(a); return i < 0 ? null : L[Math.min(i * perSpan, L.length - 1)] / (L[L.length - 1] || 1); };
  const NV = 33;
  // crown curves: one end on the lower connector, the other on the parting line
  const rad = [];
  for (const c of doc.curves) {
    if (c.id === crown.part || c.id === crown.low || c.anchors.length < 2) continue;
    const a0 = c.anchors[0], a1 = c.anchors[c.anchors.length - 1];
    let u = connT(lowC, LP, LL, a0), s = connT(partC, PP, PL, a1), rev = false;
    if (u == null || s == null) { u = connT(lowC, LP, LL, a1); s = connT(partC, PP, PL, a0); rev = true; }
    if (u == null || s == null) continue;
    const P = samples.get(c.id);
    rad.push({ id: c.id, u, s, P: resample(rev ? P.slice().reverse() : P, NV) });
  }
  if (!rad.length) return null;
  rad.sort((x, y) => x.u - y.u);

  // vertical loops: at both ends of the lower connector, at every crown curve and every lock curve starting on it;
  // longer gaps along the connector are filled at about the loop step
  const Lw = LL[LL.length - 1];
  const us = [0, 1, ...rad.map((r) => r.u)];
  for (const c of doc.curves) {
    if (c.id === crown.part || c.id === crown.low) continue;
    for (const a of [c.anchors[0], c.anchors[c.anchors.length - 1]]) { const t = connT(lowC, LP, LL, a); if (t != null) us.push(t); }
  }
  us.sort((a, b) => a - b);
  const near = (x, y) => Math.abs(x - y) * Lw < step * 0.1;
  const U = [];
  for (const u of us) if (!U.length || !near(u, U[U.length - 1])) U.push(u);
  // a lock wall whose two curves both start on the lower connector: the crown gets the wall's columns there
  const onLow = (id) => { const c = doc.curves.find((x) => x.id === id); if (!c) return null; for (const a of [c.anchors[0], c.anchors[c.anchors.length - 1]]) { const t = connT(lowC, LP, LL, a); if (t != null) return t; } return null; };
  const walls = [];
  for (const w of doc.walls) {
    const ua = onLow(w.a), ub = onLow(w.b);
    if (ua != null && ub != null && Math.abs(ua - ub) > 1e-6) walls.push({ lo: Math.min(ua, ub), hi: Math.max(ua, ub), ua, ub, segs: Math.max(1, w.segs | 0) });
  }
  const corner = (u) => walls.some((w) => near(u, w.lo) || near(u, w.hi));
  const inWall = (u) => !corner(u) && walls.some((w) => u > w.lo && u < w.hi);
  const cols = walls.flatMap((w) => [...Array(w.segs - 1).keys()].map((j) => w.ua + ((w.ub - w.ua) * (j + 1)) / w.segs));
  const U2 = [];
  for (const u of [...U.filter((u) => !inWall(u)), ...cols].sort((a, b) => a - b)) if (!U2.length || !near(u, U2[U2.length - 1])) U2.push(u);
  const loopsU = [];
  for (let i = 0; i < U2.length; i++) {
    loopsU.push(U2[i]);
    if (i === U2.length - 1) continue;
    const mid = (U2[i] + U2[i + 1]) / 2;
    if (walls.some((w) => mid > w.lo && mid < w.hi)) continue; // within a wall: its columns only
    const n = Math.round(((U2[i + 1] - U2[i]) * Lw) / step) - 1;
    for (let k = 1; k <= n; k++) loopsU.push(U2[i] + ((U2[i + 1] - U2[i]) * k) / (n + 1));
  }

  // the parting line: vertices about a loop step apart; every loop ends on the nearest one, in V order (front → whorl →
  // front); several loops on one vertex make the fan at the whorl
  const Lp = PL[PL.length - 1], nP = Math.max(1, Math.round(Lp / step));
  const sAt = (u) => {
    if (u <= rad[0].u) return rad[0].s;
    for (let i = 0; i < rad.length - 1; i++) if (u <= rad[i + 1].u) { const w = (u - rad[i].u) / Math.max(rad[i + 1].u - rad[i].u, 1e-9); return rad[i].s + (rad[i + 1].s - rad[i].s) * w; }
    return rad[rad.length - 1].s;
  };
  const idx = loopsU.map((u) => Math.round(clamp(sAt(u), 0, 1) * nP));
  let mi = 0;
  idx.forEach((v, i) => { if (v < idx[mi]) mi = i; });
  for (let i = mi - 1; i >= 0; i--) idx[i] = Math.max(idx[i], idx[i + 1]);
  for (let i = mi + 1; i < idx.length; i++) idx[i] = Math.max(idx[i], idx[i - 1]);
  const PV = [...Array(nP + 1).keys()].map((j) => pointAtShare(PP, PL, j / nP));
  // each loop's shape: the neighbouring crown curves blended, its ends pinned to the connectors
  const shape = (u, end) => {
    let i = 0;
    while (i < rad.length - 2 && u > rad[i + 1].u) i++;
    const A = rad[i], B = rad[Math.min(i + 1, rad.length - 1)], w = B === A ? 0 : clamp((u - A.u) / Math.max(B.u - A.u, 1e-9), 0, 1);
    const base = A.P.map((p, k) => lerp(p, B.P[k], w)), L0 = pointAtShare(LP, LL, u);
    const c0 = sub(L0, base[0]), c1 = sub(end, base[NV - 1]);
    return base.map((p, k) => { const v = k / (NV - 1); return add(add(p, scale(c0, 1 - v)), scale(c1, v)); });
  };
  const paths = loopsU.map((u, i) => shape(u, PV[idx[i]]));
  const avgLen = paths.reduce((s, P) => s + polylineLength(P), 0) / paths.length;
  const NR = rings > 0 ? rings : Math.max(2, Math.round(avgLen / step));
  const Rs = paths.map((P) => resample(P, NR + 1)), n = paths.length;

  // the whorl: in a run of neighbouring loops ending on one parting vertex, loops end early where they have bunched up
  // (their neighbours closer than about 1.2 steps), so at most WHORL_IN reach the vertex
  const e = new Array(n).fill(NR - 1);
  const onCurve = loopsU.map((u) => rad.some((r) => near(r.u, u)));
  const thin = (a, b) => {
    let alive = [];
    for (let i = a; i <= b; i++) alive.push(i);
    const free = (i) => i > 0 && i < n - 1 && !onCurve[i];
    for (let r = 1; r <= NR - 2 && alive.length > WHORL_IN; r++) {
      const last = r === NR - 2, cand = [];
      for (let q = 1; q < alive.length - 1; q++) if (free(alive[q])) cand.push({ q, d: dist(Rs[alive[q - 1]][r + 1], Rs[alive[q + 1]][r + 1]) });
      cand.sort((x, y) => x.d - y.d);
      const kill = new Set(), taken = new Set();
      for (const x of cand) {
        if (alive.length - kill.size <= WHORL_IN) break;
        if (!last && x.d > step * 1.2) break;
        if (taken.has(x.q - 1) || taken.has(x.q + 1)) continue; // one ending loop between two going on
        taken.add(x.q);
        kill.add(alive[x.q]);
      }
      kill.forEach((i) => { e[i] = r; });
      alive = alive.filter((i) => !kill.has(i));
    }
  };
  for (let i0 = 0; i0 < n;) { let i1 = i0; while (i1 + 1 < n && idx[i1 + 1] === idx[i0]) i1++; if (i1 - i0 + 1 > WHORL_IN) thin(i0, i1); i0 = i1 + 1; }

  const pos = PV.map((p) => p.slice()), vid = [];
  Rs.forEach((R, i) => { const row = []; for (let r = 0; r <= e[i]; r++) { row.push(pos.length); pos.push(R[r].slice()); } vid.push(row); });
  const faces = [], V = (i, r) => vid[i][r];
  for (let r = 0; r < NR - 1; r++) {
    // the loops going on to ring r + 1, and between two of them those ending on ring r
    const up = [];
    for (let i = 0; i < n; i++) if (e[i] > r) up.push(i);
    for (let t = 0; t < up.length - 1; t++) {
      const L = up[t], R = up[t + 1], J = [];
      for (let i = L + 1; i < R; i++) if (e[i] === r) J.push(i);
      if (!J.length) { faces.push([V(L, r), V(R, r), V(R, r + 1), V(L, r + 1)]); continue; }
      const toR = dist(pos[V(J[0], r)], pos[V(R, r)]) < dist(pos[V(L, r)], pos[V(J[0], r)]);
      const B = [L, ...J, R];
      if (toR) { faces.push([V(L, r), V(J[0], r), V(R, r + 1), V(L, r + 1)]); for (let q = 1; q < B.length - 1; q++) faces.push([V(B[q], r), V(B[q + 1], r), V(R, r + 1)]); }
      else { faces.push([V(J[J.length - 1], r), V(R, r), V(R, r + 1), V(L, r + 1)]); for (let q = 1; q < B.length - 1; q++) faces.push([V(B[q - 1], r), V(B[q], r), V(L, r + 1)]); }
    }
  }
  const top = [];
  for (let i = 0; i < n; i++) if (e[i] === NR - 1) top.push(i);
  for (let t = 0; t < top.length - 1; t++) {
    const i = top[t], i2 = top[t + 1];
    const a = vid[i][NR - 1], b = vid[i2][NR - 1], p0 = idx[i], p1 = idx[i2];
    if (p0 === p1) { faces.push([a, b, p1]); continue; }
    const seq = [];
    for (let j = p1; ; j += Math.sign(p0 - p1)) { seq.push(j); if (j === p0) break; }
    faces.push([a, b, seq[0], seq[1]]);
    for (let j = 1; j < seq.length - 1; j++) faces.push([a, seq[j], seq[j + 1]]);
  }
  // outward winding: away from a point well below the crown
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of pos) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
  const cen = scale(add(mn, mx), 0.5);
  cen[1] -= dist(mn, mx);
  let vote = 0;
  for (const f of faces) {
    const p0 = pos[f[0]], p1 = pos[f[1]], p2 = pos[f[2]];
    const fn = cross(sub(p1, p0), sub(p2, p0));
    const fc = scale(f.reduce((s, i) => add(s, pos[i]), [0, 0, 0]), 1 / f.length);
    vote += Math.sign(dot(fn, sub(fc, cen)));
  }
  if (vote < 0) for (const f of faces) f.reverse();
  return { pos, faces, info: { loops: n, rings: NR, part: nP + 1 } };
}

export { normalize };
