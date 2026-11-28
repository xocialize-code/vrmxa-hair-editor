// A smooth curve through editable anchors.
//
// The anchors are the only stored data. Tangents are derived: each span is a cubic Hermite piece,
// knots are spaced by the square root of the chord (centripetal spacing, which is known not to loop
// or overshoot between unevenly spaced points), and the tangent at an inner anchor is the slope of
// the parabola through it and its two neighbours in that knot spacing. An end anchor, or an anchor
// marked as a corner, takes the tangent that makes its span a parabola, so ends leave cleanly and
// corners stay sharp.
//
// Arc length is measured on a dense sampling of the curve (a running sum of sample distances) and
// looked up by binary search. Everything else in the module addresses a curve by arc length.

import { sub, scale, madd, distance, unit, lerp } from './vec.js';

/** Samples per span used for the arc-length table. 16 keeps the length error of a quarter-circle span under 0.1 %. */
export const SAMPLES_PER_SPAN = 16;

/**
 * @param {number[][]} anchors  at least 2 points [x, y, z]
 * @param {{corners?: Iterable<number>, samplesPerSpan?: number}} [options]  `corners`: anchor indices that are sharp
 */
export function buildCurve(anchors, options = {}) {
  const n = anchors.length;
  if (n < 2) throw new RangeError('a curve needs at least 2 anchors');
  const per = Math.max(2, options.samplesPerSpan || SAMPLES_PER_SPAN);
  const corner = new Set(options.corners || []);
  const spans = n - 1;

  // knot steps and chord slopes
  const step = new Array(spans), slope = new Array(spans);
  for (let i = 0; i < spans; i++) {
    const chord = distance(anchors[i], anchors[i + 1]);
    step[i] = Math.sqrt(chord);
    slope[i] = step[i] > 0 ? scale(sub(anchors[i + 1], anchors[i]), 1 / step[i]) : [0, 0, 0];
  }
  // slope of the parabola through anchors i-1, i, i+1 at anchor i
  const smooth = new Array(n).fill(null);
  for (let i = 1; i < n - 1; i++) {
    if (corner.has(i)) continue;
    const a = step[i - 1], b = step[i];
    if (a + b <= 0) continue;
    smooth[i] = [0, 1, 2].map((c) => (b * slope[i - 1][c] + a * slope[i][c]) / (a + b));
  }
  // per span: tangent leaving its first anchor and tangent arriving at its second
  const out = new Array(spans), into = new Array(spans);
  for (let i = 0; i < spans; i++) {
    const s0 = smooth[i], s1 = smooth[i + 1];
    if (s0 && s1) { out[i] = s0; into[i] = s1; }
    else if (s1) { into[i] = s1; out[i] = madd(scale(slope[i], 2), s1, -1); }
    else if (s0) { out[i] = s0; into[i] = madd(scale(slope[i], 2), s0, -1); }
    else { out[i] = slope[i]; into[i] = slope[i]; }
  }

  const clampT = (t) => (t <= 0 ? 0 : t >= spans ? spans : t);
  const locate = (t) => {
    const tt = clampT(t);
    const i = Math.min(spans - 1, Math.floor(tt));
    return [i, tt - i];
  };

  /** Point at parameter t in [0, anchors - 1]; whole numbers are the anchors. */
  function point(t) {
    const [i, u] = locate(t);
    const u2 = u * u, u3 = u2 * u, h = step[i];
    const a = 2 * u3 - 3 * u2 + 1, b = (u3 - 2 * u2 + u) * h, c = -2 * u3 + 3 * u2, d = (u3 - u2) * h;
    const p = anchors[i], q = anchors[i + 1], m0 = out[i], m1 = into[i];
    return [0, 1, 2].map((k) => a * p[k] + b * m0[k] + c * q[k] + d * m1[k]);
  }

  /** Unit tangent at parameter t. Never null: falls back to the span's chord, then to +Y. */
  function tangent(t) {
    const [i, u] = locate(t);
    const u2 = u * u, h = step[i];
    const a = 6 * u2 - 6 * u, b = (3 * u2 - 4 * u + 1) * h, c = -a, d = (3 * u2 - 2 * u) * h;
    const p = anchors[i], q = anchors[i + 1], m0 = out[i], m1 = into[i];
    const v = [0, 1, 2].map((k) => a * p[k] + b * m0[k] + c * q[k] + d * m1[k]);
    return unit(v) || unit(sub(q, p)) || unit(sub(anchors[n - 1], anchors[0])) || [0, 1, 0];
  }

  // the arc-length table
  const count = spans * per + 1;
  const tableT = new Float64Array(count), tableLen = new Float64Array(count);
  let prev = point(0);
  for (let j = 1; j < count; j++) {
    const t = j / per;
    const p = point(t);
    tableT[j] = t;
    tableLen[j] = tableLen[j - 1] + distance(prev, p);
    prev = p;
  }
  const total = tableLen[count - 1];
  const anchorLength = Array.from({ length: n }, (_, i) => tableLen[i * per]);

  /** Parameter t at arc length s (clamped to the curve). */
  function paramAtLength(s) {
    if (s <= 0) return 0;
    if (s >= total) return spans;
    let lo = 0, hi = count - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tableLen[mid] <= s) lo = mid; else hi = mid;
    }
    const seg = tableLen[hi] - tableLen[lo];
    return tableT[lo] + (seg > 0 ? (s - tableLen[lo]) / seg : 0) * (tableT[hi] - tableT[lo]);
  }

  /** Arc length at parameter t. */
  function lengthAtParam(t) {
    const x = clampT(t) * per;
    const j = Math.min(count - 2, Math.floor(x));
    return tableLen[j] + (tableLen[j + 1] - tableLen[j]) * (x - j);
  }

  return {
    anchors, spans, length: total, anchorLength,
    point, tangent, paramAtLength, lengthAtParam,
    pointAtLength: (s) => point(paramAtLength(s)),
    tangentAtLength: (s) => tangent(paramAtLength(s)),
  };
}

/** `count` points evenly spaced by arc length, ends included. */
export function resampleCurve(curve, count) {
  const out = [];
  for (let i = 0; i < count; i++) out.push(curve.pointAtLength((curve.length * i) / (count - 1)));
  return out;
}

/** Total length of a polyline. */
export function polylineLength(points) {
  let l = 0;
  for (let i = 1; i < points.length; i++) l += distance(points[i - 1], points[i]);
  return l;
}

/** Distance from point p to the segment a-b. */
export function distanceToSegment(p, a, b) {
  const ab = sub(b, a), ap = sub(p, a);
  const d = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = d > 0 ? Math.min(1, Math.max(0, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / d)) : 0;
  return distance(p, lerp(a, b, t));
}
