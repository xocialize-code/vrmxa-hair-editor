// A lock: two or more curves with walls stretched between neighbours.
//
// Open (walls between consecutive curves only) it is a sheet, a hair card. Closed (a wall from the
// last curve back to the first as well) it is a tube. Two curves can be closed too: the two walls
// bow opposite ways and enclose a lens-shaped section.
//
// The curves are matched to each other station by station. If every curve of the lock has the same
// number of anchors, anchors with the same position in their curves belong together, and each span
// between them is divided by arc length: the artist controls the ribs. Otherwise each whole curve is
// divided by arc length. The average of the matched points is the lock's spine.

import { buildCurve } from './math/spline.js';
import { transportFrames } from './math/frames.js';
import { add, sub, scale, madd, distance, unit } from './math/vec.js';
import { placeRows, stationCount, ROW_DEFAULTS } from './rows.js';
import { meshSections } from './surface.js';
import { taperScale } from './stroke.js';

export const LOCK_DEFAULTS = Object.freeze({
  spacing: ROW_DEFAULTS.spacing,
  bend: ROW_DEFAULTS.bend,
  taper: Object.freeze({ start: 0.6, tip: 1 }), // tip 1 = no extra narrowing; the curves give the shape
  merge: true,     // merge columns where the lock narrows towards its tip
  root: 'open',    // 'open' | 'cap' (caps apply to closed locks only)
  tip: 'cap',      // 'open' | 'cap' | 'point'
  follow: 1,       // 0..1: how strongly the lock's face turns away from the head
});

export const WALL_DEFAULTS = Object.freeze({
  // Columns across one wall. Three gives a wall one all-quad merge towards the tip (3 -> 1).
  columns: 3,
  // How far the wall bows outward, as a share of its width at each loop (0.5 is a half circle).
  // 0.15 is a gentle arch: enough to catch toon shading, not enough to read as a pipe.
  bulge: 0.15,
});

function orientedCurves(lock) {
  const make = (anchors, corners) => buildCurve(anchors, { corners });
  const list = lock.curves.map((c) => ({ pts: c.anchors.map((i) => lock.anchors[i]), corners: c.corners || [] }));
  const first = list[0].pts;
  return list.map(({ pts, corners }, k) => {
    if (k > 0) {
      const same = distance(pts[0], first[0]) + distance(pts[pts.length - 1], first[first.length - 1]);
      const flipped = distance(pts[0], first[first.length - 1]) + distance(pts[pts.length - 1], first[0]);
      // a curve drawn tip to root is turned round so every curve runs the same way
      if (flipped < same) return make(pts.slice().reverse(), corners.map((i) => pts.length - 1 - i));
    }
    return make(pts, corners);
  });
}

/**
 * @param {{anchors: number[][], curves: {anchors: number[], corners?: number[]}[], closed?: boolean,
 *          walls?: {columns?: number, bulge?: number}[], settings?: object}} lock
 * @param {{headCenter?: number[]}} [context]
 */
export function buildLock(lock, context = {}) {
  const s = { ...LOCK_DEFAULTS, ...(lock.settings || {}) };
  const taper = { ...LOCK_DEFAULTS.taper, ...(s.taper || {}) };
  const closed = !!lock.closed;
  const curves = orientedCurves(lock);
  const m = curves.length;
  if (m < 2) throw new RangeError('a lock needs at least 2 curves');
  const wallCount = closed ? m : m - 1;
  const walls = Array.from({ length: wallCount }, (_, w) => ({ ...WALL_DEFAULTS, ...(lock.walls?.[w] || {}) }));

  // stations: shared positions along all curves
  const ribs = curves.every((c) => c.spans === curves[0].spans);
  const spans = ribs ? curves[0].spans : 1;
  const lengthAt = (c, sigma) => {
    if (!ribs) return c.length * sigma;
    const i = Math.min(spans - 1, Math.floor(sigma));
    return c.anchorLength[i] + (c.anchorLength[i + 1] - c.anchorLength[i]) * (sigma - i);
  };
  const longest = Math.max(...curves.map((c) => c.length));
  const stations = stationCount(longest, s.spacing, spans);
  const sigmaOf = (x) => (spans * x) / (stations - 1);
  const tracks = curves.map((c) => Array.from({ length: stations }, (_, j) => c.pointAtLength(lengthAt(c, sigmaOf(j)))));
  const spineTrack = Array.from({ length: stations }, (_, j) => {
    let p = [0, 0, 0];
    for (const t of tracks) p = add(p, t[j]);
    return scale(p, 1 / m);
  });
  const at = placeRows([...tracks, spineTrack], { spacing: s.spacing, bend: s.bend }).map(sigmaOf);

  // cross-sections
  const last = at.length - 1;
  const sections = at.map((sigma) => {
    const lengths = curves.map((c) => lengthAt(c, sigma));
    const points = curves.map((c, i) => c.pointAtLength(lengths[i]));
    let centre = [0, 0, 0], tangent = [0, 0, 0];
    curves.forEach((c, i) => { centre = add(centre, points[i]); tangent = add(tangent, c.tangentAtLength(lengths[i])); });
    return { points, center: scale(centre, 1 / m), tangent: unit(tangent, 1e-6) };
  });
  sections.forEach((sec, r) => {
    if (sec.tangent) return; // the curves' tangents cancelled out: use the spine's own direction
    const a = sections[Math.max(0, r - 1)].center, b = sections[Math.min(last, r + 1)].center;
    sec.tangent = unit(sub(b, a)) || [0, -1, 0];
  });
  const frames = transportFrames(sections.map((x) => x.center), sections.map((x) => x.tangent), { center: context.headCenter || null, follow: s.follow });

  let along = 0;
  const total = sections.reduce((sum, sec, r) => sum + (r ? distance(sec.center, sections[r - 1].center) : 0), 0);
  const rows = sections.map((sec, r) => {
    if (r) along += distance(sec.center, sections[r - 1].center);
    const v = total > 0 ? along / total : r / last;
    const k = r === last && s.tip === 'point' ? 0 : taperScale(v, taper);
    return {
      center: sec.center, tangent: sec.tangent, normal: frames[r].normal, along,
      points: k === 1 ? sec.points : sec.points.map((p) => madd(sec.center, sub(p, sec.center), k)),
    };
  });

  return meshSections({
    rows, closed, walls, merge: s.merge,
    rootEnd: s.root === 'cap' ? 'cap' : 'open',
    tipEnd: s.tip === 'cap' ? 'cap' : 'open',
  });
}
