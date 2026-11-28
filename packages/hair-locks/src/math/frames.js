// Twist-free frames along a curve.
//
// A frame is three unit vectors at a point of the curve: the tangent, a normal ("the face of the
// hair points this way") and a side vector (across the hair), with side = tangent x normal.
//
// The normal is carried from one sample to the next by the double reflection method (Wang, Juttler,
// Zheng and Liu, "Computation of Rotation Minimizing Frames", 2008): reflect the frame in the plane
// that bisects the two points, then in the plane that bisects the two tangents. The result does not
// spin about the curve and, unlike a frame recomputed at every point from "outward from the head",
// it cannot collapse where the curve runs straight out from the head.
//
// Hair that lies on the head should still face away from it. So a frame can also follow a centre
// point: wherever "away from the centre" is well defined across the curve, the carried normal is
// turned towards it; where it is not (the curve points at or away from the centre), the carried
// normal is kept as it is. The turn is a rotation about the tangent, so the frame stays a frame.

import { sub, dot, cross, madd, unit, reject, length, rotateAbout, signedAngle, smoothstep } from './vec.js';

const AXES = [[0, 1, 0], [0, 0, 1], [1, 0, 0]];

/** The first usable normal: the hint if it has a part square to the tangent, else a world axis. */
export function firstNormal(tangent, hint) {
  const tries = hint ? [hint, ...AXES] : AXES;
  for (const h of tries) {
    const l = length(h);
    if (l < 1e-12) continue;
    const r = reject(h, tangent);
    // at least ~12 degrees off the tangent; closer than that the choice would be noise
    if (length(r) > 0.2 * l) return unit(r);
  }
  return unit(reject(AXES[0], tangent)) || [0, 0, 1];
}

/**
 * @param {number[][]} points    samples along the curve
 * @param {number[][]} tangents  unit tangents at those samples
 * @param {{hint?: number[], center?: number[], follow?: number}} [options]
 *   hint: preferred first normal. center + follow (0..1): turn the normal away from `center`
 *   wherever that direction is well defined. Without a hint, `points[0] - center` is the hint.
 * @returns {{tangent: number[], normal: number[], side: number[]}[]}
 */
export function transportFrames(points, tangents, options = {}) {
  const { center = null } = options;
  const follow = center ? Math.min(1, Math.max(0, options.follow ?? 1)) : 0;
  const hint = options.hint || (center ? sub(points[0], center) : null);
  const frames = [];
  let normal = firstNormal(tangents[0], hint);
  for (let i = 0; i < points.length; i++) {
    const t = tangents[i];
    if (i > 0) {
      // double reflection from sample i-1 to i
      const v1 = sub(points[i], points[i - 1]);
      const c1 = dot(v1, v1);
      let rL = normal, tL = tangents[i - 1];
      if (c1 > 1e-24) {
        rL = madd(normal, v1, (-2 / c1) * dot(v1, normal));
        tL = madd(tL, v1, (-2 / c1) * dot(v1, tL));
      }
      const v2 = sub(t, tL);
      const c2 = dot(v2, v2);
      normal = c2 > 1e-24 ? madd(rL, v2, (-2 / c2) * dot(v2, rL)) : rL;
      // keep it exactly square to the tangent and of unit length
      normal = unit(reject(normal, t)) || firstNormal(t, normal);
    }
    if (follow > 0) {
      const away = sub(points[i], center);
      const al = length(away);
      if (al > 1e-9) {
        const across = reject(away, t);
        // 0 where the curve points at the centre, 1 where it runs across the view from the centre
        const weight = follow * smoothstep(0.2, 0.6, length(across) / al);
        if (weight > 0) normal = unit(rotateAbout(normal, t, weight * signedAngle(normal, across, t))) || normal;
      }
    }
    frames.push({ tangent: t, normal, side: cross(t, normal) });
  }
  return frames;
}
