// Volume (plan §11.1, phase 4c): hair stands off the skull; hugging it reads as a helmet. A group's `conv.volume` (m)
// pushes its surfaces out from the head, little at the root and the full amount from VOLUME_RAMP along: each point
// moves away from the head's middle by volume × ease(d / VOLUME_RAMP), d its distance from its curve's root. Measured
// along each curve from its own first anchor, so locks sharing a trunk from the root lift it alike (and stitch).
// Ours; V1's nearest is its "offset" extra.
import { add, sub, scale, normalize, lengthSq } from './vec.js';

export const VOLUME_RAMP = 0.06; // the lift builds up over the first 6 cm from the root
const ease = (s) => s * s * (3 - 2 * s);

/** p lifted for a distance d from its root. */
export function lifted(p, d, volume, center) {
  if (!(volume > 0)) return p;
  const out = sub(p, center);
  if (lengthSq(out) < 1e-12) return p;
  return add(p, scale(normalize(out), volume * ease(Math.min(Math.max(d / VOLUME_RAMP, 0), 1))));
}

/** Distances along a polyline from its first point. */
export function alongOf(pts) {
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
  return d;
}
