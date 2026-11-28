// The editor's document (plan §6.2): what is saved, undone and later stored inside the hair item.
//
//   { format: 'vrmxa-hair-editor', version: 1, editorVersion,
//     head: 'spec',                                     the head the points were drawn on
//     anchors: { [id]: [x, y, z] },                     head-bone space of that head, metres; curves share anchors by id
//     groups:  [{ id, name, color, conv, sym }],        a group becomes one hair mesh with one colour; conv: how it
//                                                       converts { step (m), dev, loopOrient, tip: 'point' | 'gradual' |
//                                                       'open' }; sym: mirrored across the head's middle (x = 0)
//     curves:  [{ id, group, name, anchors: [id…], round, fair, closed }],
//     walls:   [{ id, group, name, a, b, bulge, segs, flip }],   a wall between curves a and b
//     crowns:  [{ id, group, name, part, low }],        the top of the head: the parting line and the lower connector
//                                                       (curve ids); crown curves run between them, sharing their anchors
//     guides:  [{ id, name, hits: [{ curve, t }], density, radius, blend }],   a line across locks: a loop goes exactly
//                                                       through its hits (t: share of the curve's length from its first
//                                                       anchor); within `radius` loop steps the loops are `density` times
//                                                       as many, fading out over the outer `blend` share of the radius
//     tubes:   [{ id, group, name, curve, profs, r, rot, collapse, tipLen, twist, curl, wave }],   a lock swept along
//                                                       one curve (a profile modifier, tube.js); twist: { deg, mask },
//                                                       curl: { r, d, phase, follow }, wave: { amp, freq, rot, pure, seed }, or null
//     ribbons: [{ id, group, name, curve, k: { [anchor]: { w, r } }, smooth, tip, view, ends }],   a flat lock along one
//                                                       curve (V1's Lock mode, ribbon.js); ends: null or the two anchors
//                                                       a branch starts between
//     nextId }
//
// Anchors are the only stored geometry: curves, walls and meshes are worked out from them. Every default is written
// out (fillDefaults), so a stored document rebuilds the same way whatever the defaults later become.
// The curve defaults (roundness 60 %, smoothing 50 %) and the wall's (bulge 0.15, one segment) are V1's
// (Stylized HairMesh Creator 1.0.3 by catarackta: NEW_CURVE, makeSurface).
import { EDITOR_VERSION } from './version.js';
import { CONV_DEFAULTS } from './rows.js';
import { TUBE_DEFAULTS, TWIST_DEFAULTS, MASK_N, profilesOf, autoRadius, CURL_DEFAULTS, WAVE_DEFAULTS } from './tube.js';
import { RIBBON_DEFAULTS, ribbonEdges } from './ribbon.js';

export const FORMAT = 'vrmxa-hair-editor';
export const VERSION = 1;

export const CURVE_DEFAULTS = Object.freeze({ round: 0.6, fair: 0.5, closed: false });
export const WALL_DEFAULTS = Object.freeze({ bulge: 0.15, segs: 1, flip: false });
// V1's guide defaults: density 1 (it only lines the loops up), radius 4 loop steps, blend 1 (V1: guideDefaults)
export const GUIDE_DEFAULTS = Object.freeze({ density: 1, radius: 4, blend: 1 });
export const GROUP_COLORS = ['#6b4a3a', '#3a3f6b', '#7a5b2e', '#2f5d50', '#6b3a5c', '#4d4d4d'];

export const LIMITS = Object.freeze({
  anchors: 20000,
  curves: 2000,
  walls: 4000,
  guides: 1000,
  crowns: 16,
  tubes: 2000,
  ribbons: 2000,
  profilePoints: 32,
  radius: 0.5, // metres: a profile lock wider than a metre is not hair
  groups: 64,
  anchorsPerCurve: 400,
  coordinate: 2, // metres from the head bone: anything farther is not hair
  segs: 16,
  name: 80,
  minStep: 0.001, // a loop step under 1 mm would make thousands of loops
  maxStep: 0.1,
  bytes: 8 * 1024 * 1024,
});

/** An empty document with one group. */
export function newDocument({ head = 'spec' } = {}) {
  const doc = { format: FORMAT, version: VERSION, editorVersion: EDITOR_VERSION, head, anchors: {}, groups: [], curves: [], walls: [], guides: [], crowns: [], tubes: [], ribbons: [], nextId: 1 };
  addGroup(doc);
  return doc;
}

const newId = (doc, prefix) => `${prefix}${doc.nextId++}`;
const byId = (list, id) => list.find((x) => x.id === id) || null;

export const getCurve = (doc, id) => byId(doc.curves, id);
export const getWall = (doc, id) => byId(doc.walls, id);
export const getGroup = (doc, id) => byId(doc.groups, id);
export const getGuide = (doc, id) => byId(doc.guides || [], id);
export const getCrown = (doc, id) => byId(doc.crowns || [], id);
export const getTube = (doc, id) => byId(doc.tubes || [], id);
export const tubeOfCurve = (doc, curveId) => (doc.tubes || []).find((t) => t.curve === curveId) || null;
export const getRibbon = (doc, id) => byId(doc.ribbons || [], id);
export const ribbonOfCurve = (doc, curveId) => (doc.ribbons || []).find((r) => r.curve === curveId) || null;
/** A curve that is already a lock of its own (walls, a profile or a flat lock): it takes no other. */
export const curveTaken = (doc, curveId) => doc.walls.some((w) => w.a === curveId || w.b === curveId) || !!tubeOfCurve(doc, curveId) || !!ribbonOfCurve(doc, curveId);

/** The name a new item of a kind gets: one more than the highest "<Kind> N" still there (V1's rule). */
function nextName(list, kind) {
  const re = new RegExp(`^${kind} (\\d+)$`);
  let mx = 0;
  for (const it of list) { const m = re.exec(it.name || ''); if (m) mx = Math.max(mx, +m[1]); }
  return `${kind} ${mx + 1}`;
}

export function addGroup(doc, { name, color } = {}) {
  const g = { id: newId(doc, 'g'), name: name || nextName(doc.groups, 'Group'), color: color || GROUP_COLORS[doc.groups.length % GROUP_COLORS.length], conv: { ...CONV_DEFAULTS }, sym: false };
  doc.groups.push(g);
  return g;
}

export function addAnchor(doc, p) {
  const id = newId(doc, 'a');
  doc.anchors[id] = [p[0], p[1], p[2]];
  return id;
}

/** A curve through new anchors at `points` (head space), in `group` (default: the first). */
export function addCurve(doc, points, { group, ...settings } = {}) {
  const c = { id: newId(doc, 'c'), group: group || doc.groups[0]?.id || addGroup(doc).id, name: nextName(doc.curves, 'Curve'), anchors: points.map((p) => addAnchor(doc, p)), ...CURVE_DEFAULTS, ...settings };
  doc.curves.push(c);
  return c;
}

export function appendAnchor(doc, curveId, p) {
  const c = getCurve(doc, curveId);
  if (!c) return null;
  const id = addAnchor(doc, p);
  c.anchors.push(id);
  return id;
}

/** Add an anchor that already exists (another curve's) to the end of a curve: the two curves share it (a Y fork, a
 *  shared root or tip). Nothing happens when it is already the curve's last anchor. */
export function appendExisting(doc, curveId, anchorId) {
  const c = getCurve(doc, curveId);
  if (!c || !doc.anchors[anchorId] || c.anchors[c.anchors.length - 1] === anchorId) return false;
  c.anchors.push(anchorId);
  return true;
}

/** A curve that starts on an existing anchor. */
export function addCurveFrom(doc, anchorId, { group, ...settings } = {}) {
  const c = { id: newId(doc, 'c'), group: group || doc.groups[0]?.id || addGroup(doc).id, name: nextName(doc.curves, 'Curve'), anchors: [anchorId], ...CURVE_DEFAULTS, ...settings };
  doc.curves.push(c);
  return c;
}

/**
 * Weld anchors into one, at their middle: every curve that used any of them uses the first. A curve left running into
 * the same anchor twice in a row loses the repeat; one left with fewer than two anchors goes (with its walls).
 * → the kept anchor's id, or null.
 */
export function weldAnchors(doc, ids) {
  const list = [...new Set(ids)].filter((id) => doc.anchors[id]);
  if (list.length < 2) return null;
  const keep = list[0], gone = new Set(list.slice(1));
  const mid = [0, 1, 2].map((k) => list.reduce((s, id) => s + doc.anchors[id][k], 0) / list.length);
  doc.anchors[keep] = mid;
  for (const c of doc.curves) {
    const out = [];
    for (const a of c.anchors.map((x) => (gone.has(x) ? keep : x))) if (out[out.length - 1] !== a) out.push(a);
    c.anchors = out;
  }
  removeItems(doc, [...gone]);
  return keep;
}

/**
 * A crown from placed template curves ({ part: [p…], rad: [[p…]…] }, head space): in a new group "Crown N", the parting
 * line, nine crown curves, and the lower connector running through the crown curves' lower ends (shared anchors), as
 * V1's createCrown. → { crown, group }
 */
export function addCrown(doc, placed, { step } = {}) {
  const g = addGroup(doc, { name: nextName(doc.groups, 'Crown') });
  if (step) g.conv.step = step;
  const part = addCurve(doc, placed.part, { group: g.id, name: 'Parting line' });
  const rads = placed.rad.map((pts, i) => addCurve(doc, pts, { group: g.id, name: `Crown curve ${i + 1}` }));
  // every crown curve ends ON the parting line: where the template has a parting anchor there it is shared; otherwise
  // the end anchor is put into the parting line where it lies along it (V1's insertIntoConnector), and two crown curves
  // ending on one point share it
  const same = (x, y) => Math.hypot(...doc.anchors[x].map((v, k) => v - doc.anchors[y][k])) < 1e-6;
  const along = (pt) => { // the parting line's anchor polyline: the segment a point lies nearest to, and how far along
    let best = { i: 0, t: 0, d: Infinity };
    for (let i = 0; i < part.anchors.length - 1; i++) {
      const A = doc.anchors[part.anchors[i]], B = doc.anchors[part.anchors[i + 1]], ab = B.map((v, k) => v - A[k]);
      const l2 = ab.reduce((q, v) => q + v * v, 0), t = l2 > 0 ? Math.max(0, Math.min(1, ab.reduce((q, v, k) => q + v * (pt[k] - A[k]), 0) / l2)) : 0;
      const d = Math.hypot(...A.map((v, k) => v + ab[k] * t - pt[k]));
      if (d < best.d) best = { i, t, d };
    }
    return best;
  };
  for (const c of rads) {
    const last = c.anchors[c.anchors.length - 1];
    const on = part.anchors.find((a) => same(a, last));
    if (on) { if (on !== last) { c.anchors[c.anchors.length - 1] = on; delete doc.anchors[last]; } continue; }
    const at = along(doc.anchors[last]);
    part.anchors.splice(at.i + 1, 0, last); // (its order among anchors inserted in the same segment follows below)
    part.anchors = part.anchors.slice(0, at.i + 1).concat(
      part.anchors.slice(at.i + 1, at.i + 2).concat(part.anchors.slice(at.i + 2).filter((x) => x !== last)),
    );
  }
  // inserted anchors in one segment, in order along it; then ends on one point merged
  const order = part.anchors.map((a, k) => ({ a, k, key: (() => { const r = along(doc.anchors[a]); return r.i + r.t; })() }));
  part.anchors = order.sort((x, y) => x.key - y.key || x.k - y.k).map((x) => x.a);
  for (let i = part.anchors.length - 1; i > 0; i--) {
    const x = part.anchors[i], y = part.anchors[i - 1];
    if (same(x, y)) { for (const c of rads) c.anchors = c.anchors.map((v) => (v === x ? y : v)); part.anchors.splice(i, 1); delete doc.anchors[x]; }
  }
  const low = { id: newId(doc, 'c'), group: g.id, name: 'Lower connector', anchors: rads.map((c) => c.anchors[0]), ...CURVE_DEFAULTS };
  doc.curves.push(low);
  const k = { id: newId(doc, 'k'), group: g.id, name: nextName(doc.crowns || [], 'Crown'), part: part.id, low: low.id };
  (doc.crowns ||= []).push(k);
  return { crown: k, group: g };
}

/** A guide across curves: hits [{ curve, t }] on at least two different curves. → the guide, or null. */
export function addGuide(doc, hits, settings = {}) {
  const ok = hits.filter((h) => getCurve(doc, h.curve) && h.t >= 0 && h.t <= 1);
  if (new Set(ok.map((h) => h.curve)).size < 2) return null;
  const g = { id: newId(doc, 'u'), name: nextName(doc.guides || [], 'Guide'), hits: ok.map((h) => ({ curve: h.curve, t: h.t })), ...GUIDE_DEFAULTS, ...settings };
  (doc.guides ||= []).push(g);
  return g;
}

/**
 * Cut a curve in two at one of its inner anchors: the first part keeps the curve, the second is a new curve starting on
 * the same anchor. A curve with walls isn't cut (its walls would have nowhere to go). → the new curve, or null.
 */
export function splitCurve(doc, curveId, anchorId) {
  const c = getCurve(doc, curveId);
  if (!c) return null;
  const i = c.anchors.indexOf(anchorId);
  if (i <= 0 || i >= c.anchors.length - 1) return null;
  if (doc.walls.some((w) => w.a === c.id || w.b === c.id)) return null;
  const n = { ...c, id: newId(doc, 'c'), name: nextName(doc.curves, 'Curve'), anchors: c.anchors.slice(i) };
  c.anchors = c.anchors.slice(0, i + 1);
  doc.curves.splice(doc.curves.indexOf(c) + 1, 0, n);
  for (const g of doc.guides || []) g.hits = g.hits.filter((h) => h.curve !== c.id); // its hits no longer measure the same curve
  doc.guides = (doc.guides || []).filter((g) => g.hits.length >= 2);
  return n;
}

/**
 * Split a wall in two along a new curve through `points` (its middle line, worked out by the caller): the wall now
 * runs from its first curve to the new one and a second wall from the new one to its second curve; both are flat
 * (bulge 0) with half the segments, as V1's "width segments → curves" does. → { curve, walls: [w1, w2] } or null.
 */
export function splitWall(doc, wallId, points) {
  const w = getWall(doc, wallId);
  if (!w || points.length < 2) return null;
  const c = addCurve(doc, points, { group: getCurve(doc, w.a)?.group || w.group });
  const segs = Math.max(1, Math.floor((w.segs || 1) / 2));
  const b = w.b;
  Object.assign(w, { b: c.id, bulge: 0, segs });
  const w2 = { id: newId(doc, 'w'), group: w.group, name: nextName(doc.walls, 'Wall'), a: c.id, b, bulge: 0, segs, flip: w.flip };
  doc.walls.splice(doc.walls.indexOf(w) + 1, 0, w2);
  return { curve: c, walls: [w, w2] };
}

/**
 * Bake a group's mirror into real curves, walls and guides, in a new group "<name> mirror" with the same colour and
 * conversion settings; anchors on the middle plane (|x| under 0.1 mm) are shared, not copied. The group's mirror is
 * switched off. As V1's applySymmetry. → the new group, or null.
 */
export function bakeMirror(doc, groupId) {
  const g = getGroup(doc, groupId);
  if (!g) return null;
  const m = addGroup(doc, { name: `${g.name} mirror`, color: g.color });
  m.conv = { ...(g.conv || CONV_DEFAULTS) };
  doc.groups.splice(doc.groups.indexOf(m), 1);
  doc.groups.splice(doc.groups.indexOf(g) + 1, 0, m);
  const amap = new Map();
  const copy = (id) => {
    if (!amap.has(id)) { const p = doc.anchors[id]; amap.set(id, Math.abs(p[0]) < 1e-4 ? id : addAnchor(doc, [-p[0], p[1], p[2]])); }
    return amap.get(id);
  };
  const cmap = new Map();
  for (const c of doc.curves.filter((x) => x.group === g.id)) {
    const n = { ...c, id: newId(doc, 'c'), group: m.id, name: `${c.name} mirror`, anchors: c.anchors.map(copy) };
    doc.curves.push(n);
    cmap.set(c.id, n.id);
  }
  for (const w of doc.walls.filter((x) => x.group === g.id && cmap.has(x.a) && cmap.has(x.b))) {
    doc.walls.push({ ...w, id: newId(doc, 'w'), group: m.id, name: `${w.name} mirror`, a: cmap.get(w.a), b: cmap.get(w.b) });
  }
  for (const u of (doc.guides || []).filter((x) => x.hits.every((h) => cmap.has(h.curve)))) {
    doc.guides.push({ ...u, id: newId(doc, 'u'), name: `${u.name} mirror`, hits: u.hits.map((h) => ({ curve: cmap.get(h.curve), t: h.t })) });
  }
  // profile locks: the profile turned over (x → −x, so its order reverses), rotation and twist the other way
  for (const u of (doc.tubes || []).filter((x) => x.group === g.id && cmap.has(x.curve))) {
    doc.tubes.push({
      ...structuredClone(u), id: newId(doc, 't'), group: m.id, name: `${u.name} mirror`, curve: cmap.get(u.curve),
      profs: u.profs.map((P) => P.map(([x, y]) => [-x, y]).reverse()), rot: u.rot.map((d) => -d),
      twist: u.twist ? { ...u.twist, deg: -u.twist.deg, mask: [...u.twist.mask] } : null,
      // a mirror image coils and waves the other way round
      curl: u.curl ? { ...u.curl, r: [...u.curl.r], d: u.curl.d.map((v) => -v), phase: -u.curl.phase } : null,
      wave: u.wave ? { ...u.wave, rot: -u.wave.rot } : null,
    });
  }
  for (const r of (doc.ribbons || []).filter((x) => x.group === g.id && cmap.has(x.curve))) {
    const k = {};
    for (const [a, v] of Object.entries(r.k)) k[copy(a)] = { w: v.w, r: -(v.r ?? 0) };
    doc.ribbons.push({ ...structuredClone(r), id: newId(doc, 'r'), group: m.id, name: `${r.name} mirror`, curve: cmap.get(r.curve), k, view: [-r.view[0], r.view[1], r.view[2]], ends: r.ends ? [copy(r.ends[1]), copy(r.ends[0])] : null });
  }
  g.sym = false;
  return m;
}

export function moveAnchor(doc, id, p) {
  if (!doc.anchors[id]) return false;
  doc.anchors[id] = [p[0], p[1], p[2]];
  return true;
}

const hasWall = (doc, a, b) => doc.walls.some((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a));

/** A wall between two curves; null if they are the same curve, missing, or already walled. */
export function addWall(doc, a, b, settings = {}) {
  if (a === b || !getCurve(doc, a) || !getCurve(doc, b) || hasWall(doc, a, b)) return null;
  const w = { id: newId(doc, 'w'), group: getCurve(doc, a).group, name: nextName(doc.walls, 'Wall'), a, b, ...WALL_DEFAULTS, ...settings };
  doc.walls.push(w);
  return w;
}

// Block out (plan §11.1): start from a few big sections, then the main clumps in them
export const BLOCK_OUT = Object.freeze([
  { name: 'Fringe', color: '#7a5b2e' },
  { name: 'Sides', color: '#6b4a3a', sym: true },
  { name: 'Back', color: '#4d3a30' },
]);

/** A starting document: the Fringe, Sides (mirrored) and Back groups, and the crown fitted on the head (`placed`). */
export function blockOutDocument(placed, { step } = {}) {
  const doc = newDocument();
  doc.groups[0].name = BLOCK_OUT[0].name;
  doc.groups[0].color = BLOCK_OUT[0].color;
  for (const b of BLOCK_OUT.slice(1)) { const g = addGroup(doc, { name: b.name, color: b.color }); if (b.sym) g.sym = true; }
  if (placed) { const r = addCrown(doc, placed, { step }); r.group.color = '#5e4434'; }
  return doc;
}

/**
 * A profile lock on one curve (V1's profile modifier): a preset profile at all three places, a radius from the walls
 * already drawn (autoRadius), V1's tip. A curve has at most one; one with walls has none. → the tube or null
 */
export function addTube(doc, curveId, { profile = 'Quad', radius = null, samples = null } = {}) {
  const c = getCurve(doc, curveId);
  if (!c || curveTaken(doc, curveId)) return null;
  const line = samples?.get(curveId) || c.anchors.map((a) => doc.anchors[a]);
  const r = radius ?? autoRadius(doc, line, samples || new Map());
  const tube = {
    id: newId(doc, 't'), group: c.group, name: nextName(doc.tubes || [], 'Profile'), curve: c.id,
    profs: profilesOf(profile), r: [r, r * 0.8, r * 0.6], rot: [...TUBE_DEFAULTS.rot], collapse: TUBE_DEFAULTS.collapse, tipLen: TUBE_DEFAULTS.tipLen, twist: null, curl: null, wave: null, // tapering root to tip (V1 starts them equal)
  };
  (doc.tubes ||= []).push(tube);
  return tube;
}

/**
 * A flat lock on one curve (V1's Lock mode): `w` the half width at every anchor, `view` the direction it faces.
 * `ends`: the two anchors a branch starts between (its root sits halfway between them). → the ribbon or null
 */
export function addRibbon(doc, curveId, { w = 0.006, view = [0, 0, 1], ends = null } = {}) {
  const c = getCurve(doc, curveId);
  if (!c || curveTaken(doc, curveId)) return null;
  const k = {};
  c.anchors.forEach((a, i) => { k[a] = { w: ends && i === 0 ? Math.hypot(...[0, 1, 2].map((q) => doc.anchors[ends[1]][q] - doc.anchors[ends[0]][q])) / 2 : w, r: 0 }; });
  const r = { id: newId(doc, 'r'), group: c.group, name: nextName(doc.ribbons || [], 'Flat lock'), curve: c.id, k, smooth: RIBBON_DEFAULTS.smooth, tip: RIBBON_DEFAULTS.tip, view: [...view], ends: ends ? [...ends] : null };
  (doc.ribbons ||= []).push(r);
  return r;
}

/** A branch's root follows its two end anchors: the curve's first anchor kept halfway between them. */
export function followEnds(doc) {
  for (const r of doc.ribbons || []) {
    if (!r.ends) continue;
    const c = getCurve(doc, r.curve), a = doc.anchors[r.ends[0]], b = doc.anchors[r.ends[1]];
    if (c && a && b) doc.anchors[c.anchors[0]] = [0, 1, 2].map((q) => (a[q] + b[q]) / 2);
  }
}

/**
 * V1's "Convert to 2 curves and a wall": the flat lock's edges become curves (a branch's edges start on its end anchors,
 * continuing their curves back to the root), a wall between them with no bulge; the middle curve and the ribbon go.
 * `samples`: sampleCurves(doc). → { left, right, wall } or null
 */
export function convertRibbon(doc, ribbonId, samples, { per = 16 } = {}) {
  const r = getRibbon(doc, ribbonId), c = r && getCurve(doc, r.curve);
  if (!c || !samples.get(c.id)) return null;
  const ends = r.ends && r.ends.every((a) => doc.anchors[a]) ? r.ends : null;
  const e = ribbonEdges(r, samples.get(c.id), c.anchors, { per, ends: ends && ends.map((a) => doc.anchors[a]) });
  const tip = e.sharedTip ? addAnchor(doc, e.tipPoint) : null;
  const edge = (pts, end) => {
    const ids = pts.map((p, i) => (i === 0 && end ? end : i === pts.length - 1 && tip ? tip : addAnchor(doc, p)));
    if (end) { // the host curve's anchors before the end anchor: a common trunk, a Y where the lock leaves
      const host = doc.curves.find((h) => h.id !== c.id && h.anchors.indexOf(end) > 0);
      if (host) ids.unshift(...host.anchors.slice(0, host.anchors.indexOf(end)));
    }
    const n = { id: newId(doc, 'c'), group: c.group, name: nextName(doc.curves, 'Curve'), anchors: ids, ...CURVE_DEFAULTS };
    doc.curves.push(n);
    return n;
  };
  const left = edge(e.left, ends?.[0]), right = edge(e.right, ends?.[1]);
  const wall = addWall(doc, left.id, right.id, { bulge: 0 });
  doc.ribbons = doc.ribbons.filter((x) => x.id !== r.id);
  removeItems(doc, [c.id]);
  return { left, right, wall };
}

/** Curls on a tube: V1's defaults, the coil 1.5 times the lock's start radius, 1.5 turns a quarter. */
export function addCurl(doc, tubeId) {
  const t = getTube(doc, tubeId);
  if (!t) return null;
  const r = t.r[0] * 1.5;
  t.curl ||= { r: [r, r, r, r], d: [...CURL_DEFAULTS.d], phase: CURL_DEFAULTS.phase, follow: CURL_DEFAULTS.follow };
  return t.curl;
}
/** Waves on a tube: one clean sine in one plane, as deep as the lock's start radius, three over its length. */
export function addWave(doc, tubeId) {
  const t = getTube(doc, tubeId);
  if (!t) return null;
  t.wave ||= { amp: t.r[0], ...WAVE_DEFAULTS };
  return t.wave;
}

/** A tube's twist, started empty (no weight anywhere yet: the brush paints it). */
export function addTwist(doc, tubeId) {
  const t = getTube(doc, tubeId);
  if (!t) return null;
  t.twist ||= { deg: TWIST_DEFAULTS.deg, mask: new Array(MASK_N).fill(0) };
  return t.twist;
}

/** Remove curves (with their walls), walls and anchors by id; anchors no curve uses any more go too. Curves left with
 *  fewer than two anchors are removed. → the ids removed. */
export function removeItems(doc, ids) {
  const want = new Set(ids), gone = [];
  for (const id of want) if (doc.anchors[id]) for (const c of doc.curves) c.anchors = c.anchors.filter((a) => a !== id);
  const dead = new Set(doc.curves.filter((c) => want.has(c.id) || c.anchors.length < 2).map((c) => c.id));
  doc.curves = doc.curves.filter((c) => { if (dead.has(c.id)) { gone.push(c.id); return false; } return true; });
  doc.walls = doc.walls.filter((w) => { if (want.has(w.id) || dead.has(w.a) || dead.has(w.b)) { gone.push(w.id); return false; } return true; });
  doc.crowns = (doc.crowns || []).filter((k) => {
    if (want.has(k.id) || dead.has(k.part) || dead.has(k.low)) { gone.push(k.id); return false; }
    return true;
  });
  doc.ribbons = (doc.ribbons || []).filter((r) => {
    if (want.has(r.id) || dead.has(r.curve)) { gone.push(r.id); return false; }
    if (r.ends && r.ends.some((a) => want.has(a))) r.ends = null; // a branch whose end anchors went is a plain flat lock
    return true;
  });
  doc.tubes = (doc.tubes || []).filter((u) => {
    if (want.has(u.id) || dead.has(u.curve)) { gone.push(u.id); return false; }
    return true;
  });
  doc.guides = (doc.guides || []).filter((g) => {
    if (want.has(g.id)) { gone.push(g.id); return false; }
    g.hits = g.hits.filter((h) => !dead.has(h.curve));
    if (g.hits.length < 2) { gone.push(g.id); return false; } // a guide needs two curves to cross
    return true;
  });
  const used = new Set(doc.curves.flatMap((c) => c.anchors));
  for (const id of Object.keys(doc.anchors)) if (!used.has(id)) { delete doc.anchors[id]; if (want.has(id)) gone.push(id); }
  return gone;
}

/** The curves joined by walls into locks: [{ curves: [id…], walls: [id…] }], each wall in exactly one lock. */
export function locksOf(doc) {
  const parent = new Map(doc.curves.map((c) => [c.id, c.id]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  for (const w of doc.walls) if (parent.has(w.a) && parent.has(w.b)) parent.set(find(w.a), find(w.b));
  const locks = new Map();
  for (const w of doc.walls) {
    if (!parent.has(w.a) || !parent.has(w.b)) continue;
    const r = find(w.a);
    if (!locks.has(r)) locks.set(r, { curves: new Set(), walls: [] });
    const l = locks.get(r);
    l.curves.add(w.a); l.curves.add(w.b); l.walls.push(w.id);
  }
  return [...locks.values()].map((l) => ({ curves: [...l.curves], walls: l.walls }));
}

/** The document with every default written out and the editor's version: the copy to store. */
export function fillDefaults(doc) {
  const out = structuredClone(doc);
  out.format = FORMAT; out.version = VERSION; out.editorVersion = EDITOR_VERSION;
  out.head ??= 'spec';
  out.curves = out.curves.map((c) => ({ ...CURVE_DEFAULTS, ...c }));
  out.walls = out.walls.map((w) => ({ ...WALL_DEFAULTS, ...w }));
  out.groups = out.groups.map((g) => ({ sym: false, ...g, conv: { ...CONV_DEFAULTS, ...(g.conv || {}) } }));
  out.guides = (out.guides || []).map((u) => ({ ...GUIDE_DEFAULTS, ...u }));
  out.crowns = out.crowns || [];
  out.ribbons = (out.ribbons || []).map((r) => ({ ...RIBBON_DEFAULTS, ends: null, ...r }));
  out.tubes = (out.tubes || []).map((u) => ({ ...TUBE_DEFAULTS, twist: null, curl: null, wave: null, ...u, rot: u.rot || [...TUBE_DEFAULTS.rot] }));
  return out;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isId = (v) => typeof v === 'string' && /^[a-z]\d{1,9}$/.test(v);
const isName = (v) => typeof v === 'string' && v.length <= LIMITS.name;

/** Check a document, as read from a file or a hair item (untrusted). → { ok, errors: [{ path, message }] } */
export function validateDocument(doc) {
  const errors = [];
  const err = (path, message) => { if (errors.length < 50) errors.push({ path, message }); };
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, errors: [{ path: '', message: 'not an object' }] };
  if (doc.format !== FORMAT) err('format', `is not "${FORMAT}"`);
  if (doc.version !== VERSION) err('version', `is not ${VERSION}`);
  if (!doc.anchors || typeof doc.anchors !== 'object' || Array.isArray(doc.anchors)) err('anchors', 'is not an object');
  for (const k of ['groups', 'curves', 'walls']) if (!Array.isArray(doc[k])) err(k, 'is not a list');
  if (doc.guides !== undefined && !Array.isArray(doc.guides)) err('guides', 'is not a list');
  if (doc.crowns !== undefined && !Array.isArray(doc.crowns)) err('crowns', 'is not a list');
  if (doc.tubes !== undefined && !Array.isArray(doc.tubes)) err('tubes', 'is not a list');
  if (doc.ribbons !== undefined && !Array.isArray(doc.ribbons)) err('ribbons', 'is not a list');
  if (errors.length) return { ok: false, errors };

  const anchorIds = Object.keys(doc.anchors);
  if (anchorIds.length > LIMITS.anchors) err('anchors', `more than ${LIMITS.anchors}`);
  if (doc.curves.length > LIMITS.curves) err('curves', `more than ${LIMITS.curves}`);
  if (doc.walls.length > LIMITS.walls) err('walls', `more than ${LIMITS.walls}`);
  if (doc.groups.length > LIMITS.groups) err('groups', `more than ${LIMITS.groups}`);
  if ((doc.guides || []).length > LIMITS.guides) err('guides', `more than ${LIMITS.guides}`);
  if (!isNum(doc.nextId) || doc.nextId < 1) err('nextId', 'is not a positive number');
  for (const id of anchorIds) {
    const p = doc.anchors[id];
    if (!isId(id)) err(`anchors.${id}`, 'bad id');
    if (!Array.isArray(p) || p.length !== 3 || !p.every(isNum)) err(`anchors.${id}`, 'is not [x, y, z]');
    else if (p.some((v) => Math.abs(v) > LIMITS.coordinate)) err(`anchors.${id}`, `farther than ${LIMITS.coordinate} m from the head`);
  }
  const groups = new Set(), curves = new Set(), seen = new Set();
  const once = (id, path) => { if (seen.has(id)) err(path, `id ${id} used twice`); seen.add(id); };
  doc.groups.forEach((g, i) => {
    const p = `groups[${i}]`;
    if (!g || !isId(g.id)) return err(p, 'bad id');
    once(g.id, p); groups.add(g.id);
    if (!isName(g.name)) err(`${p}.name`, 'bad name');
    if (typeof g.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(g.color)) err(`${p}.color`, 'is not #rrggbb');
    if (g.sym !== undefined && typeof g.sym !== 'boolean') err(`${p}.sym`, 'is not true or false');
    if (g.conv !== undefined) {
      const c = g.conv;
      if (!c || typeof c !== 'object') err(`${p}.conv`, 'is not an object');
      else {
        if (c.step !== undefined && (!isNum(c.step) || c.step < LIMITS.minStep || c.step > LIMITS.maxStep)) err(`${p}.conv.step`, `is not ${LIMITS.minStep}–${LIMITS.maxStep} m`);
        if (c.volume !== undefined && (!isNum(c.volume) || c.volume < 0 || c.volume > 0.05)) err(`${p}.conv.volume`, 'is not 0–0.05 m');
        for (const k of ['dev', 'loopOrient']) if (c[k] !== undefined && (!isNum(c[k]) || c[k] < 0 || c[k] > 1)) err(`${p}.conv.${k}`, 'is not 0–1');
        if (c.tip !== undefined && !['point', 'gradual', 'open'].includes(c.tip)) err(`${p}.conv.tip`, 'is not point, gradual or open');
      }
    }
  });
  doc.curves.forEach((c, i) => {
    const p = `curves[${i}]`;
    if (!c || !isId(c.id)) return err(p, 'bad id');
    once(c.id, p); curves.add(c.id);
    if (!groups.has(c.group)) err(`${p}.group`, 'no such group');
    if (!isName(c.name)) err(`${p}.name`, 'bad name');
    if (!Array.isArray(c.anchors) || c.anchors.length < 2) err(`${p}.anchors`, 'needs at least 2 anchors');
    else if (c.anchors.length > LIMITS.anchorsPerCurve) err(`${p}.anchors`, `more than ${LIMITS.anchorsPerCurve}`);
    else c.anchors.forEach((a, k) => { if (!doc.anchors[a]) err(`${p}.anchors[${k}]`, 'no such anchor'); });
    for (const k of ['round', 'fair']) if (c[k] !== undefined && (!isNum(c[k]) || c[k] < 0 || c[k] > 1)) err(`${p}.${k}`, 'is not 0–1');
    if (c.closed !== undefined && typeof c.closed !== 'boolean') err(`${p}.closed`, 'is not true or false');
  });
  doc.walls.forEach((w, i) => {
    const p = `walls[${i}]`;
    if (!w || !isId(w.id)) return err(p, 'bad id');
    once(w.id, p);
    if (!groups.has(w.group)) err(`${p}.group`, 'no such group');
    if (!isName(w.name)) err(`${p}.name`, 'bad name');
    if (!curves.has(w.a) || !curves.has(w.b)) err(p, 'joins a curve that is not there');
    if (w.a === w.b) err(p, 'joins a curve to itself');
    if (w.bulge !== undefined && (!isNum(w.bulge) || w.bulge < -1 || w.bulge > 1)) err(`${p}.bulge`, 'is not −1–1');
    if (w.segs !== undefined && (!Number.isInteger(w.segs) || w.segs < 1 || w.segs > LIMITS.segs)) err(`${p}.segs`, `is not 1–${LIMITS.segs}`);
    if (w.flip !== undefined && typeof w.flip !== 'boolean') err(`${p}.flip`, 'is not true or false');
  });
  if ((doc.crowns || []).length > LIMITS.crowns) err('crowns', `more than ${LIMITS.crowns}`);
  (doc.crowns || []).forEach((k, i) => {
    const p = `crowns[${i}]`;
    if (!k || !isId(k.id)) return err(p, 'bad id');
    once(k.id, p);
    if (!isName(k.name)) err(`${p}.name`, 'bad name');
    if (!groups.has(k.group)) err(`${p}.group`, 'no such group');
    if (!curves.has(k.part) || !curves.has(k.low) || k.part === k.low) err(p, 'needs its parting line and lower connector');
  });
  if ((doc.tubes || []).length > LIMITS.tubes) err('tubes', `more than ${LIMITS.tubes}`);
  const tubed = new Set();
  (doc.tubes || []).forEach((u, i) => {
    const p = `tubes[${i}]`;
    if (!u || !isId(u.id)) return err(p, 'bad id');
    once(u.id, p);
    if (!isName(u.name)) err(`${p}.name`, 'bad name');
    if (!groups.has(u.group)) err(`${p}.group`, 'no such group');
    if (!curves.has(u.curve)) err(`${p}.curve`, 'no such curve');
    else if (tubed.has(u.curve)) err(`${p}.curve`, 'already has a profile'); else tubed.add(u.curve);
    const pt = (q) => Array.isArray(q) && q.length === 2 && q.every((v) => isNum(v) && Math.abs(v) <= 4);
    if (!Array.isArray(u.profs) || u.profs.length !== 3 || !u.profs.every((P) => Array.isArray(P) && P.length >= 3 && P.length <= LIMITS.profilePoints && P.length === u.profs[0].length && P.every(pt))) err(`${p}.profs`, `is not three profiles of the same 3–${LIMITS.profilePoints} points`);
    const three = (v, lo, hi) => Array.isArray(v) && v.length === 3 && v.every((x) => isNum(x) && x >= lo && x <= hi);
    if (!three(u.r, 0, LIMITS.radius)) err(`${p}.r`, `is not three radii 0–${LIMITS.radius} m`);
    if (u.rot !== undefined && !three(u.rot, -720, 720)) err(`${p}.rot`, 'is not three angles −720–720°');
    if (u.collapse !== undefined && typeof u.collapse !== 'boolean') err(`${p}.collapse`, 'is not true or false');
    if (u.tipLen !== undefined && (!isNum(u.tipLen) || u.tipLen < 0.01 || u.tipLen > 1)) err(`${p}.tipLen`, 'is not 0.01–1');
    if (u.twist != null) {
      const tw = u.twist;
      if (!isNum(tw.deg) || Math.abs(tw.deg) > 1440) err(`${p}.twist.deg`, 'is not −1440–1440°');
      if (!Array.isArray(tw.mask) || tw.mask.length !== MASK_N || !tw.mask.every((v) => isNum(v) && v >= -1 && v <= 1)) err(`${p}.twist.mask`, `is not ${MASK_N} weights −1–1`);
    }
    const four = (v, lo, hi) => Array.isArray(v) && v.length === 4 && v.every((x) => isNum(x) && x >= lo && x <= hi);
    if (u.curl != null) {
      const c = u.curl;
      if (!four(c.r, 0, LIMITS.radius)) err(`${p}.curl.r`, `is not four radii 0–${LIMITS.radius} m`);
      if (!four(c.d, -8, 8)) err(`${p}.curl.d`, 'is not four turns a quarter, −8–8');
      if (!isNum(c.phase) || Math.abs(c.phase) > 720) err(`${p}.curl.phase`, 'is not −720–720°');
      if (typeof c.follow !== 'boolean') err(`${p}.curl.follow`, 'is not true or false');
    }
    if (u.wave != null) {
      const w = u.wave;
      if (!isNum(w.amp) || w.amp < 0 || w.amp > LIMITS.radius) err(`${p}.wave.amp`, `is not 0–${LIMITS.radius} m`);
      if (!isNum(w.freq) || w.freq < 0.25 || w.freq > 30) err(`${p}.wave.freq`, 'is not 0.25–30 waves');
      if (!isNum(w.rot) || Math.abs(w.rot) > 360) err(`${p}.wave.rot`, 'is not −360–360°');
      if (!isNum(w.pure) || w.pure < 0 || w.pure > 1) err(`${p}.wave.pure`, 'is not 0–1');
      if (!isNum(w.seed) || Math.abs(w.seed) > 1e6) err(`${p}.wave.seed`, 'is not a number');
    }
  });
  if ((doc.ribbons || []).length > LIMITS.ribbons) err('ribbons', `more than ${LIMITS.ribbons}`);
  (doc.ribbons || []).forEach((r, i) => {
    const p = `ribbons[${i}]`;
    if (!r || !isId(r.id)) return err(p, 'bad id');
    once(r.id, p);
    if (!isName(r.name)) err(`${p}.name`, 'bad name');
    if (!groups.has(r.group)) err(`${p}.group`, 'no such group');
    if (!curves.has(r.curve)) err(`${p}.curve`, 'no such curve');
    else if (tubed.has(r.curve)) err(`${p}.curve`, 'already has a profile'); else tubed.add(r.curve);
    if (!r.k || typeof r.k !== 'object' || Array.isArray(r.k) || Object.keys(r.k).length > LIMITS.anchorsPerCurve) err(`${p}.k`, 'is not an object of anchors');
    else for (const [a, v] of Object.entries(r.k)) if (!doc.anchors?.[a] || !v || !isNum(v.w) || v.w < 0 || v.w > LIMITS.radius || (v.r !== undefined && (!isNum(v.r) || Math.abs(v.r) > 720))) { err(`${p}.k.${a}`, 'is not { w 0–0.5 m, r −720–720° } on an anchor'); break; }
    if (r.smooth !== undefined && (!isNum(r.smooth) || r.smooth < 0 || r.smooth > 1)) err(`${p}.smooth`, 'is not 0–1');
    if (r.tip !== undefined && (!isNum(r.tip) || r.tip < 0 || r.tip > 0.95)) err(`${p}.tip`, 'is not 0–0.95');
    if (!Array.isArray(r.view) || r.view.length !== 3 || !r.view.every(isNum)) err(`${p}.view`, 'is not a direction');
    if (r.ends != null && (!Array.isArray(r.ends) || r.ends.length !== 2 || !r.ends.every((a) => doc.anchors?.[a]))) err(`${p}.ends`, 'is not two anchors');
  });
  (doc.guides || []).forEach((u, i) => {
    const p = `guides[${i}]`;
    if (!u || !isId(u.id)) return err(p, 'bad id');
    once(u.id, p);
    if (!isName(u.name)) err(`${p}.name`, 'bad name');
    if (!Array.isArray(u.hits) || u.hits.length < 2 || u.hits.length > LIMITS.curves) err(`${p}.hits`, 'needs at least 2 hits');
    else u.hits.forEach((h, k) => { if (!h || !curves.has(h.curve) || !isNum(h.t) || h.t < 0 || h.t > 1) err(`${p}.hits[${k}]`, 'is not { curve, t 0–1 }'); });
    if (u.density !== undefined && (!isNum(u.density) || u.density < 0.25 || u.density > 4)) err(`${p}.density`, 'is not 0.25–4');
    if (u.radius !== undefined && (!isNum(u.radius) || u.radius < 0 || u.radius > 50)) err(`${p}.radius`, 'is not 0–50 loop steps');
    if (u.blend !== undefined && (!isNum(u.blend) || u.blend < 0 || u.blend > 1)) err(`${p}.blend`, 'is not 0–1');
  });
  return { ok: errors.length === 0, errors };
}

/** Read a document from text: refuses oversized, malformed or invalid input. → { ok, document?, errors } */
export function parseDocument(text) {
  if (typeof text !== 'string') return { ok: false, errors: [{ path: '', message: 'not text' }] };
  if (text.length > LIMITS.bytes) return { ok: false, errors: [{ path: '', message: `larger than ${LIMITS.bytes} bytes` }] };
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { ok: false, errors: [{ path: '', message: `not JSON: ${e.message}` }] }; }
  const v = validateDocument(doc);
  return v.ok ? { ok: true, document: fillDefaults(doc), errors: [] } : { ok: false, errors: v.errors };
}

/** The text to save. */
export const serializeDocument = (doc) => `${JSON.stringify(fillDefaults(doc), null, 1)}\n`;
