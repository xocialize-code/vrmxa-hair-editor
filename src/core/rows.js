// Where the loops of a lock go: one row table per lock, shared by all its walls, so walls that share a curve get the
// very same vertices on it and weld cleanly on conversion.
//
// Adapted from Stylized HairMesh Creator V1 1.0.3 by catarackta, with the author's permission
// (see NOTICE): buildRowTables (hair-modeler.html 3640–), spineRows (1882–), rowPlane
// and curveRowF (2351–). The method kept: every curve of the lock resampled to NS points; the spine is their average;
// the loop step shortens on bends by up to `dev` (30° of turn per step is the full effect, never below a quarter step);
// loops are placed by integrating 1/step between the ends; each loop is the plane through the spine point whose normal
// blends the vertical with the spine's tangent by `loopOrient`, cut with every curve near the loop. Left out for later
// phases: neighbours' and welded trunks' loops, guides, junction loops, shells, detail, relaxing.
import { sub, add, scale, dot, length, lengthSq, normalize, lerp, dist, clamp } from './vec.js';
import { resample, polylineLength } from './curve.js';

export const NS = 160;

/** Conversion settings of a group (V1's defaults: deviation 30 %, loop orientation 0.8, point tips; the loop step is
 *  V1's head height / 24, on Spec's head 9.4 mm). */
// tip: 'point' (every column meets in one vertex), 'gradual' (point, with columns merging one per loop towards it:
// V1's taperTip), 'open'
// volume: m pushed off the head (volume.js), 0 for none
export const CONV_DEFAULTS = Object.freeze({ step: 0.0094, dev: 0.3, loopOrient: 0.8, tip: 'point', volume: 0 });

const atF = (C, f) => { const i = clamp(Math.floor(f), 0, C.length - 2); return lerp(C[i], C[i + 1], clamp(f - i, 0, 1)); };

// The curves of one lock running the same way, root first. Curves are drawn from the root to the tip, so the tip is
// where most curves end (V1's tipAtEnd): each curve is lined up with the first (reversed when its ends lie closer to
// the first curve's ends crossed over), then the whole lock is turned if most curves were drawn the other way.
export function orientLock(lines) {
  const ref = lines[0];
  let against = 0;
  const out = lines.map((l, i) => {
    if (i === 0) return l;
    const straight = dist(l[0], ref[0]) + dist(l[l.length - 1], ref[ref.length - 1]);
    const crossed = dist(l[0], ref[ref.length - 1]) + dist(l[l.length - 1], ref[0]);
    if (crossed < straight) { against++; return l.slice().reverse(); }
    return l;
  });
  return against * 2 > lines.length ? out.map((l) => l.slice().reverse()) : out;
}

/** The plane of the loop at fractional spine index f: { p, n }, or null where the spine has no direction. */
export function rowPlane(sp, f, loopOrient) {
  const N = sp.length, i0 = clamp(Math.round(f), 1, N - 2);
  let t = sub(sp[i0 + 1], sp[i0 - 1]);
  if (lengthSq(t) < 1e-16) return null;
  t = normalize(t);
  const w = loopOrient;
  const n = add(scale([0, t[1] >= 0 ? 1 : -1, 0], 1 - w), scale(t, w));
  return lengthSq(n) < 1e-10 ? null : { p: atF(sp, f), n: normalize(n) };
}

/** A guide's weight at distance x from it: 1 inside its radius, fading to 0 over the outer `blend` share with a
 *  smoothstep (V1's zoneWeight), so neighbouring loops move together. */
export function zoneWeight(rad, blend, x) {
  if (!(rad > 0) || x >= rad) return 0;
  const inner = rad * (1 - clamp(blend, 0, 1));
  if (x <= inner) return 1;
  const t = (x - inner) / (rad - inner || 1e-9);
  return 1 - t * t * (3 - 2 * t);
}

/**
 * Loop positions along the spine, as fractional sample indices 0…N−1, root and tip included.
 * `guides`: guide loops on this lock, [{ f, plane, fixed: Map(curve index → f), dens, rad (m), blend }]: a loop goes
 * exactly through each (held there on every curve it hits), and within its radius the loops are `dens` times as many.
 * As V1's spineRows: the ends and the guide loops are fixed, and every gap between them is filled with loops spaced
 * by the local step, as many as the gap measures in local steps, placed evenly in that measure.
 */
export function spineRows(sp, { step, dev, loopOrient }, guides = []) {
  const N = sp.length, L = [0];
  for (let i = 1; i < N; i++) L.push(L[i - 1] + dist(sp[i], sp[i - 1]));
  const tot = L[N - 1] || 1e-9;
  const arcAt = (f) => { const i = clamp(Math.floor(f), 0, N - 2); return L[i] + (L[i + 1] - L[i]) * (f - i); };
  const fAt = (d) => { let i = 0; while (i < N - 2 && L[i + 1] < d) i++; const s = L[i + 1] - L[i]; return i + (s > 0 ? clamp((d - L[i]) / s, 0, 1) : 0); };
  const h = step, dv = clamp(dev, 0, 1);
  const tanAt = (i) => normalize(sub(sp[Math.min(i + 1, N - 1)], sp[Math.max(i - 1, 0)]));
  const angle = (a, b) => Math.acos(clamp(dot(a, b), -1, 1));
  const bendK = new Array(N).fill(0);
  for (let i = 1; i < N - 1; i++) bendK[i] = angle(tanAt(i - 1), tanAt(i + 1)) / Math.max(L[i + 1] - L[i - 1], 1e-9);
  const bendAt = (d) => { const i = clamp(Math.round(fAt(d)), 0, N - 1); let s = 0, n = 0; for (let j = Math.max(0, i - 4); j <= Math.min(N - 1, i + 4); j++) { s += bendK[j]; n++; } return clamp(((s / n) * h) / (Math.PI / 6), 0, 1); };
  const gz = guides.map((g) => ({ d: arcAt(g.f), dens: g.dens ?? 1, rad: g.rad ?? 0, blend: g.blend ?? 1 }));
  const mult = (d) => { let m = 1; for (const g of gz) m += (g.dens - 1) * zoneWeight(g.rad, g.blend, Math.abs(d - g.d)); return Math.max(m, 0.1); };
  const stepAt = (d) => (h * Math.max(1 - dv * bendAt(d), 0.25)) / mult(d);

  // the fixed loops: the root, the guide loops (one too close to the one before it is dropped), the tip
  // (a loop taken over from a welded trunk is kept whatever its spacing: the other lock has those vertices)
  const fixed = [{ f: 0 }, ...guides.map((g) => ({ f: g.f, plane: g.plane, fixed: g.fixed, guide: true, trunk: g.trunk, meta: g.meta }))].sort((a, b) => a.f - b.f);
  const minGap = 0.35 * h, kept = [fixed[0]];
  for (let r = 1; r < fixed.length; r++) { const gap = arcAt(fixed[r].f) - arcAt(kept[kept.length - 1].f); if (gap >= minGap || (fixed[r].trunk && gap > 0.02 * h)) kept.push(fixed[r]); }
  while (kept.length > 1 && ((tot - arcAt(kept[kept.length - 1].f) < minGap && !kept[kept.length - 1].trunk) || tot - arcAt(kept[kept.length - 1].f) < 0.02 * h)) kept.pop();
  kept.push({ f: N - 1 });

  const out = [];
  for (let r = 0; r < kept.length; r++) {
    out.push(kept[r]);
    if (r === kept.length - 1) break;
    const d0 = arcAt(kept[r].f), g = arcAt(kept[r + 1].f) - d0;
    const K = 64, cum = [0];
    for (let q = 1; q <= K; q++) cum.push(cum[q - 1] + g / K / stepAt(d0 + (g * (q - 0.5)) / K));
    const G = cum[K];
    const cnt = Number.isFinite(G) ? clamp(Math.round(G) - 1, 0, 1000) : 0;
    for (let q = 1; q <= cnt; q++) {
      const tgt = (G * q) / (cnt + 1);
      let j = 1;
      while (j < K && cum[j] < tgt) j++;
      const s = (tgt - cum[j - 1]) / (cum[j] - cum[j - 1] || 1);
      out.push({ f: fAt(d0 + (g * (j - 1 + s)) / K) });
    }
  }
  for (const r of out) if (!r.plane) r.plane = rowPlane(sp, r.f, loopOrient);
  return out;
}

/** The point of polyline P nearest to p, as a fractional index. */
export function nearestF(P, p) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], ab = sub(P[i + 1], a), l2 = dot(ab, ab);
    const t = l2 > 0 ? clamp(dot(sub(p, a), ab) / l2, 0, 1) : 0;
    const d = dist(add(a, scale(ab, t)), p);
    if (d < bd) { bd = d; best = i + t; }
  }
  return best;
}

/** Where each row cuts one curve P (resampled to the spine's N): fractional indices, in order along the curve. */
export function curveRowF(P, rows, ci = -1) {
  const N = P.length, win = N * 0.15, R = rows.length;
  const cut = (r) => {
    const pl = r.plane;
    if (!pl) return null;
    let best = null, bd = Infinity;
    for (let i = Math.max(0, Math.floor(r.f - win)); i <= Math.min(N - 2, Math.ceil(r.f + win)); i++) {
      const d0 = dot(sub(P[i], pl.p), pl.n), d1 = dot(sub(P[i + 1], pl.p), pl.n);
      if (d0 === d1 || d0 * d1 > 0) continue;
      if (Math.abs(d1 - d0) < 0.35 * dist(P[i], P[i + 1])) continue; // the curve runs along the plane here: no clean cut
      const f = i + d0 / (d0 - d1), d = Math.abs(f - r.f);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  };
  const held = (k) => rows[k].fixed?.has(ci);
  const delta = rows.map((r, k) => { const s = held(k) ? r.fixed.get(ci) : cut(r); return s == null ? null : s - r.f; });
  delta[0] = 0; delta[R - 1] = 0;
  // a cut out of order tells nothing about where the loop goes on this curve: let go and filled in from the loops
  // around it. A loop held by a guide stays; a free loop before it that it overtakes goes instead.
  const at = (k) => rows[k].f + delta[k];
  const st = [0];
  for (let k = 1; k < R - 1; k++) {
    if (delta[k] == null) continue;
    while (st.length > 1 && at(k) <= at(st[st.length - 1]) + 0.05 && held(k) && !held(st[st.length - 1])) delta[st.pop()] = null;
    if ((at(k) <= at(st[st.length - 1]) + 0.05 || at(k) >= N - 1 - 0.05) && !held(k)) { delta[k] = null; continue; }
    st.push(k);
  }
  let pk = 0;
  for (let k = 1; k < R; k++) if (delta[k] != null) {
    for (let q = pk + 1; q < k; q++) delta[q] = delta[pk] + ((delta[k] - delta[pk]) * (rows[q].f - rows[pk].f)) / (rows[k].f - rows[pk].f || 1);
    pk = k;
  }
  return rows.map((r, k) => clamp(r.f + delta[k], 0, N - 1));
}

/**
 * The row table of a lock: for each curve id, its points at every loop (root first), the loops' centres, the spine,
 * and the lock's length. `lines` are the curves' sampled polylines by id.
 */
export function lockRows(ids, lines, settings = CONV_DEFAULTS, guides = []) {
  const s = { ...CONV_DEFAULTS, ...settings };
  const Ps = orientLock(ids.map((id) => resample(lines.get(id), NS)));
  const sp = Ps[0].map((_, i) => scale(Ps.reduce((acc, P) => add(acc, P[i]), [0, 0, 0]), 1 / Ps.length));
  // guides crossing this lock: where they hit its curves, and the plane of their loop (through the hits, its normal
  // the lock's own loop plane there with the hits' direction taken out, so the loop lies along the guide: V1's
  // lockGuideRows for hits in a row)
  const gRows = [];
  for (const g of guides) {
    const fixed = new Map(), pts = [];
    ids.forEach((id, ci) => { const p = g.points.get(id); if (p) { fixed.set(ci, nearestF(Ps[ci], p)); pts.push(p); } });
    if (!fixed.size) continue;
    const f = [...fixed.values()].reduce((a, b) => a + b, 0) / fixed.size;
    const base = rowPlane(sp, f, s.loopOrient);
    if (!base) continue;
    const c = scale(pts.reduce((a, p) => add(a, p), [0, 0, 0]), 1 / pts.length);
    let n = base.n;
    if (pts.length >= 2) {
      const u = sub(pts[pts.length - 1], pts[0]);
      if (lengthSq(u) > 1e-12) { const uu = normalize(u); const m = sub(n, scale(uu, dot(n, uu))); if (lengthSq(m) > 1e-8) n = normalize(m); }
    }
    gRows.push({ f, plane: { p: c, n }, fixed, dens: g.density, rad: g.radius * s.step, blend: g.blend, trunk: !!g.trunk, meta: g.meta });
  }
  const rows = spineRows(sp, s, gRows);
  const byCurve = new Map();
  ids.forEach((id, ci) => { const fs = curveRowF(Ps[ci], rows, ci); byCurve.set(id, fs.map((f) => atF(Ps[ci], f))); });
  const R = rows.length;
  const cent = Array.from({ length: R }, (_, k) => scale(ids.reduce((acc, id) => add(acc, byCurve.get(id)[k]), [0, 0, 0]), 1 / ids.length));
  return { rows: byCurve, cent, spine: sp, count: R, length: polylineLength(sp), guideRows: rows.map((r, k) => (r.guide ? k : -1)).filter((k) => k >= 0),
    // what each loop was taken from, when a guide row said (a welded trunk: { host, hostRow }), else null
    rowMeta: rows.map((r) => r.meta || null) };
}

export { atF };
