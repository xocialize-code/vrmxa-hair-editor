// Fit a freehand polyline with a few anchors.
//
// One mechanism does the work: measure the stroke against the very curve the anchors produce
// (spline.js), and add the stroke point that lies farthest from it as a new anchor. Repeat until
// every stroke point is within tolerance, then try taking anchors away again. Sharp turns are found
// first and kept as corner anchors, so a zigzag is not rounded off.

import { buildCurve, distanceToSegment, polylineLength } from './spline.js';
import { sub, distance, angleBetween } from './vec.js';

export const FIT_DEFAULTS = Object.freeze({
  // Tolerance as a share of the stroke's length: a short fringe and a long tail end up with a
  // similar number of anchors. 1 % of a 20 cm stroke is 2 mm, about the width of a pen wobble.
  tolerance: 0.01,
  // Never chase detail finer than this (metres), whatever the stroke length.
  minTolerance: 0.0004,
  // A turn sharper than this, measured over a short window, is a corner. Smooth hair bends
  // stay well under 60 degrees inside a window that small; zigzag tips do not.
  cornerAngle: 65,
  maxAnchors: 24,
  // Strokes are thinned to at most this many points before fitting (bounds the work).
  maxPoints: 512,
});

/** Drop points closer than `gap` to the last kept one; the last point is always kept. */
export function thinPolyline(points, gap) {
  const out = [];
  for (const p of points) if (!out.length || distance(p, out[out.length - 1]) >= gap) out.push(p);
  const last = points[points.length - 1];
  if (out.length && last !== out[out.length - 1]) {
    if (out.length > 1 && distance(last, out[out.length - 1]) < gap) out[out.length - 1] = last;
    else out.push(last);
  }
  return out;
}

function findCorners(pts, cum, window, limitRad) {
  const n = pts.length, turn = new Float64Array(n);
  let a = 0, b = 0;
  for (let i = 1; i < n - 1; i++) {
    while (a < i - 1 && cum[i] - cum[a + 1] >= window) a++;
    if (b < i + 1) b = i + 1;
    while (b < n - 1 && cum[b] - cum[i] < window) b++;
    turn[i] = angleBetween(sub(pts[i], pts[a]), sub(pts[b], pts[i]));
  }
  const corners = [];
  for (let i = 1; i < n - 1; i++) {
    if (turn[i] < limitRad) continue;
    // the sharpest point of its neighbourhood only
    let best = true;
    for (let j = i - 1; j >= 1 && cum[i] - cum[j] < window; j--) if (turn[j] > turn[i]) best = false;
    for (let j = i + 1; j < n - 1 && cum[j] - cum[i] < window; j++) if (turn[j] >= turn[i]) best = false;
    if (best) corners.push(i);
  }
  return corners;
}

// worst stroke point per span, measured against the sampled span of the trial curve
function measure(pts, kept, cornerSet) {
  const anchors = kept.map((i) => pts[i]);
  const corners = [];
  kept.forEach((i, k) => { if (cornerSet.has(i)) corners.push(k); });
  const curve = buildCurve(anchors, { corners, samplesPerSpan: 8 });
  let worst = -1, worstErr = 0;
  for (let k = 0; k < kept.length - 1; k++) {
    if (kept[k + 1] - kept[k] < 2) continue;
    const samples = [];
    for (let j = 0; j <= 8; j++) samples.push(curve.point(k + j / 8));
    for (let i = kept[k] + 1; i < kept[k + 1]; i++) {
      let d = Infinity;
      for (let j = 0; j < 8; j++) d = Math.min(d, distanceToSegment(pts[i], samples[j], samples[j + 1]));
      if (d > worstErr) { worstErr = d; worst = i; }
    }
  }
  return { worst, error: worstErr };
}

/**
 * @param {number[][]} polyline  the stroke as drawn, at least 2 points
 * @param {Partial<typeof FIT_DEFAULTS>} [options]
 * @returns {{anchors: number[][], corners: number[], error: number, tolerance: number}}
 */
export function fitAnchors(polyline, options = {}) {
  const o = { ...FIT_DEFAULTS, ...options };
  if (!Array.isArray(polyline) || polyline.length < 2) throw new RangeError('a stroke needs at least 2 points');
  const rawLength = polylineLength(polyline);
  const tol = Math.max(o.minTolerance, o.tolerance * rawLength);
  let pts = thinPolyline(polyline, Math.max(tol * 0.25, rawLength / o.maxPoints));
  if (pts.length < 2) pts = [polyline[0], polyline[polyline.length - 1]];
  const n = pts.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + distance(pts[i - 1], pts[i]);

  const cornerSet = new Set(findCorners(pts, cum, tol * 4, (o.cornerAngle * Math.PI) / 180));
  let kept = [...new Set([0, ...cornerSet, n - 1])].sort((a, b) => a - b);

  // grow: add the worst point until the stroke is within tolerance
  let state = measure(pts, kept, cornerSet);
  while (state.error > tol && kept.length < o.maxAnchors && state.worst >= 0) {
    kept.push(state.worst);
    kept.sort((a, b) => a - b);
    state = measure(pts, kept, cornerSet);
  }
  // shrink: an anchor the curve does not need is removed
  for (let k = kept.length - 2; k >= 1; k--) {
    if (cornerSet.has(kept[k])) continue;
    const trial = kept.slice(0, k).concat(kept.slice(k + 1));
    const m = measure(pts, trial, cornerSet);
    if (m.error <= tol) { kept = trial; state = m; }
  }

  const corners = [];
  kept.forEach((i, k) => { if (cornerSet.has(i)) corners.push(k); });
  return { anchors: kept.map((i) => pts[i].slice()), corners, error: state.error, tolerance: tol };
}
