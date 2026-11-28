// A stroke: one curve with a profile swept along it.
//
// The profile is a small outline in two dimensions (across the hair, and out from the head). It is
// carried along the curve on twist-free frames, scaled by width and thickness, turned by the twist
// setting, narrowed towards the tip, and optionally closed to a point. Start, middle and end
// profiles blend into each other along the length.

import { buildCurve } from './math/spline.js';
import { transportFrames } from './math/frames.js';
import { add, scale, madd, distance } from './math/vec.js';
import { placeRows, stationCount, ROW_DEFAULTS } from './rows.js';
import { meshSections } from './surface.js';

/** Built-in profiles. x runs across the hair (-0.5 .. 0.5), y out from the head (-0.5 .. 0.5). */
export const PROFILES = Object.freeze({
  flat: { closed: false, points: [[-0.5, 0], [0.5, 0]] },
  crescent: { closed: false, points: [[-0.5, 0], [-0.27, 0.36], [0, 0.5], [0.27, 0.36], [0.5, 0]] },
  diamond: { closed: true, points: [[-0.5, 0], [0, -0.5], [0.5, 0], [0, 0.5]] },
  triangle: { closed: true, points: [[-0.5, -0.25], [0.5, -0.25], [0, 0.5]] },
  round: { closed: true, points: Array.from({ length: 8 }, (_, k) => [-0.5 * Math.cos((k * Math.PI) / 4), -0.5 * Math.sin((k * Math.PI) / 4)]) },
});

export const STROKE_DEFAULTS = Object.freeze({
  width: 0.018,        // metres across; the earlier strand code's default, kept so old strokes look alike
  thickness: 0.004,    // metres out from the head
  twist: 0,            // whole turns over the twisted part of the length
  twistStart: 0.5,     // where along the length the twist begins (0 root .. 1 tip)
  lift: 0.002,         // metres the stroke floats off its curve, away from the head
  profile: 'flat',     // a name from PROFILES, a custom {points, closed}, or {start, middle, end}
  profileMiddle: 0.5,  // where the middle profile sits along the length
  taper: Object.freeze({ start: 0.5, tip: 0.2 }), // narrowing from `start` along the length down to `tip` x the width
  tip: 'open',         // 'open' | 'cap' | 'point'
  root: 'open',        // 'open' | 'cap'
  spacing: ROW_DEFAULTS.spacing,
  bend: ROW_DEFAULTS.bend,
  follow: 1,           // 0..1: how strongly the flat side turns to face away from the head
});

/** Width multiplier at v (0 root .. 1 tip): 1 until `start`, then a quadratic fall to `tip` (a blade outline). */
export function taperScale(v, taper) {
  if (!taper || v <= taper.start) return 1;
  const x = taper.start >= 1 ? 1 : (v - taper.start) / (1 - taper.start);
  return 1 - (1 - taper.tip) * x * x;
}

/** A profile's outline resampled to `count` points evenly along its length. */
export function resampleProfile(profile, count) {
  const pts = profile.points;
  if (pts.length === count) return profile;
  const path = profile.closed ? [...pts, pts[0]] : pts;
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const total = cum[cum.length - 1];
  const out = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const target = profile.closed ? (total * k) / count : (total * k) / (count - 1);
    while (j < path.length - 2 && cum[j + 1] < target) j++;
    const seg = cum[j + 1] - cum[j];
    const t = seg > 0 ? (target - cum[j]) / seg : 0;
    out.push([path[j][0] + (path[j + 1][0] - path[j][0]) * t, path[j][1] + (path[j + 1][1] - path[j][1]) * t]);
  }
  return { closed: profile.closed, points: out };
}

const named = (p) => (typeof p === 'string' ? PROFILES[p] : p);

/** Start, middle and end profiles with the same number of points. Throws if they cannot be blended. */
export function resolveProfiles(profile) {
  const one = named(profile);
  let set;
  if (one && Array.isArray(one.points)) set = [one, one, one];
  else {
    const start = named(profile?.start), end = named(profile?.end ?? profile?.start);
    const middle = named(profile?.middle) || null;
    set = [start, middle, end];
  }
  if (!set[0] || !set[2]) throw new RangeError('unknown profile');
  const closed = set[0].closed;
  if (set.some((p) => p && p.closed !== closed)) throw new RangeError('profiles of one stroke must all be open or all closed');
  const count = Math.max(...set.map((p) => (p ? p.points.length : 0)));
  const [s, m, e] = set.map((p) => (p ? resampleProfile(p, count).points : null));
  return { closed, count, start: s, middle: m, end: e };
}

function profileAt(profiles, v, middleAt) {
  const { start, middle, end } = profiles;
  const mix = (a, b, t) => a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t]);
  const ease = (t) => t * t * (3 - 2 * t);
  if (!middle) return mix(start, end, ease(v));
  if (v <= middleAt) return mix(start, middle, middleAt > 0 ? ease(v / middleAt) : 1);
  return mix(middle, end, middleAt < 1 ? ease((v - middleAt) / (1 - middleAt)) : 1);
}

/**
 * @param {{anchors: number[][], corners?: number[], settings?: object}} stroke
 * @param {{headCenter?: number[]}} [context]
 */
export function buildStroke(stroke, context = {}) {
  const s = { ...STROKE_DEFAULTS, ...(stroke.settings || {}) };
  const taper = { ...STROKE_DEFAULTS.taper, ...(s.taper || {}) };
  const curve = buildCurve(stroke.anchors, { corners: stroke.corners });
  const profiles = resolveProfiles(s.profile);

  // loops along the curve
  const stations = stationCount(curve.length, s.spacing, curve.spans);
  const track = [];
  for (let j = 0; j < stations; j++) track.push(curve.pointAtLength((curve.length * j) / (stations - 1)));
  const at = placeRows([track], { spacing: s.spacing, bend: s.bend }).map((x) => (curve.length * x) / (stations - 1));
  const points = at.map((l) => curve.pointAtLength(l));
  const tangents = at.map((l) => curve.tangentAtLength(l));
  const frames = transportFrames(points, tangents, { center: context.headCenter || null, follow: s.follow });

  const last = at.length - 1;
  const rows = at.map((l, r) => {
    const v = curve.length > 0 ? l / curve.length : r / last;
    const f = frames[r];
    const angle = 2 * Math.PI * s.twist * Math.max(0, s.twistStart >= 1 ? 0 : (v - s.twistStart) / (1 - s.twistStart));
    const c = Math.cos(angle), sn = Math.sin(angle);
    const across = add(scale(f.side, c), scale(f.normal, sn));
    const out = add(scale(f.normal, c), scale(f.side, -sn));
    const k = r === last && s.tip === 'point' ? 0 : taperScale(v, taper);
    const centre = madd(points[r], f.normal, s.lift);
    return {
      center: centre, tangent: f.tangent, normal: out, along: 0,
      points: profileAt(profiles, v, s.profileMiddle).map(([x, y]) => add(centre, add(scale(across, x * s.width * k), scale(out, y * s.thickness * k)))),
    };
  });
  for (let r = 1; r <= last; r++) rows[r].along = rows[r - 1].along + distance(rows[r].center, rows[r - 1].center);

  const wallCount = profiles.closed ? profiles.count : profiles.count - 1;
  return meshSections({
    rows, closed: profiles.closed,
    walls: Array.from({ length: wallCount }, () => ({ columns: 1, bulge: 0 })),
    merge: false,
    rootEnd: s.root === 'cap' ? 'cap' : 'open',
    tipEnd: s.tip === 'cap' ? 'cap' : 'open',
  });
}
