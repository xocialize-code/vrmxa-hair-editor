// Conversion: a group's locks to one quad mesh (plan §5, phase 3; §7 step 1).
//
// Each lock is built on its row table (rows.js); its walls are the wall surfaces between their curves at those rows
// (wall.js); they share the curves' vertices, so welding them (V1's mergeWeld, at 4 % of the loop step) makes one
// surface. Tips: "point" brings every curve's last loop to the lock's tip centre, so all columns meet in one vertex
// (V1's Point; its "Gradual" is a later phase); "open" leaves the tip as it is. Every lock is welded within itself;
// within a group, locks are then stitched where they meet (shared trunks, crowns): see the stitching step and join.js.
// The method is Stylized HairMesh Creator V1 1.0.3's, by catarackta, used with the author's permission
// (see NOTICE): buildGroupMesh and lockGrid (hair-modeler.html 13770–).
import { locksOf, getGroup } from './document.js';
import { lockRows, CONV_DEFAULTS } from './rows.js';
import { wallMesh, sampleCurves, SPEC_HEAD, SAMPLES_PER_SPAN } from './wall.js';
import { polylineLength, resample } from './curve.js';
import { crownMesh } from './crown.js';
import { tubeMesh } from './tube.js';
import { ribbonMesh } from './ribbon.js';
import { facingWalls } from './join.js';
import { lifted, alongOf } from './volume.js';
import { dist, lerp, scale, add, clamp } from './vec.js';

/** A group's conversion settings, with V1's defaults for what it doesn't set. */
export const convOf = (group) => ({ ...CONV_DEFAULTS, ...(group?.conv || {}) });

// A branch curve that starts (or ends) on an anchor in the MIDDLE of a curve of another lock (a Y fork) is continued
// back along that host curve, for building loops only, so all the curves of the branch's lock start together: without
// it every loop above the fork would collapse into the fork point. Adapted from V1's extendAlongHost (hair-modeler.html
// 2504–). → the extended polyline, starting on the host, or null.
export function extendAlongHost(doc, c, lockIds, samples, need) {
  if (need < 1e-6) return null;
  for (const end of [0, c.anchors.length - 1]) {
    const J = c.anchors[end];
    const host = doc.curves.find((h) => !lockIds.includes(h.id) && h.anchors.indexOf(J) > 0 && h.anchors.indexOf(J) < h.anchors.length - 1);
    if (!host) continue;
    const hs = samples.get(host.id), idx = host.anchors.indexOf(J) * SAMPLES_PER_SPAN;
    const own = end === 0 ? samples.get(c.id) : samples.get(c.id).slice().reverse(); // starts at J
    const tip = own[own.length - 1];
    const dir = dist(hs[Math.max(idx - 6, 0)], tip) > dist(hs[Math.min(idx + 6, hs.length - 1)], tip) ? -1 : 1; // away from the tip
    const ext = [];
    let acc = 0, i = idx;
    while (acc < need) { const j = i + dir; if (j < 0 || j >= hs.length) break; acc += dist(hs[j], hs[i]); ext.push(hs[j]); i = j; }
    if (ext.length) { const line = [...ext.reverse(), ...own]; return end === 0 ? line : line.slice().reverse(); }
  }
  return null;
}

// Welded trunks (V1's rule, hair-modeler.html 3700–: "the loops of the lock built first are taken strictly one to one
// on the trunk"): where a curve of this lock shares a run of anchors (at least one span) with a curve of a lock already
// built, every loop of that lock on the shared run becomes a held loop of this one, so the two locks have the very same
// vertices along the trunk. Past the fork each lock goes on its own. → guide-like rows [{ points, trunk: true }]
function trunkRows(doc, ids, done, samples) {
  const curve = (id) => doc.curves.find((c) => c.id === id);
  const spans = (c) => { const s = new Set(); for (let i = 0; i < c.anchors.length - 1; i++) { const a = c.anchors[i], b = c.anchors[i + 1]; s.add(a < b ? `${a}|${b}` : `${b}|${a}`); } return s; };
  const out = [];
  for (const D of done) {
    const pairs = [];
    for (const id of ids) {
      const mine = spans(curve(id));
      for (const did of D.curves) { const theirs = spans(curve(did)); if ([...mine].some((k) => theirs.has(k))) pairs.push([id, did]); }
    }
    if (!pairs.length) continue;
    for (let k = 0; k < D.table.count; k++) {
      const points = new Map();
      for (const [id, did] of pairs) {
        const q = D.table.rows.get(did)[k];
        // on the shared run: the loop's point lies on this curve too (the shared spans are the very same curve)
        if (nearestDist(samples.get(id), q) < 5e-4) points.set(id, q);
      }
      if (points.size) out.push({ points, trunk: true, density: 1, radius: 0, blend: 1, meta: { host: done.indexOf(D), hostRow: k } });
    }
  }
  return out;
}

function nearestDist(P, p) {
  let bd = Infinity;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = l2 > 0 ? clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2, 0, 1) : 0;
    bd = Math.min(bd, dist(lerp(a, b, t), p));
  }
  return bd;
}

/** The point at share t of a polyline's length. */
export function pointAt(P, t) {
  if (!P || P.length < 2) return P?.[0] || null;
  const L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + dist(P[i], P[i - 1]));
  const d = clamp(t, 0, 1) * L[L.length - 1];
  let i = 0;
  while (i < L.length - 2 && L[i + 1] < d) i++;
  const s = L[i + 1] - L[i];
  return lerp(P[i], P[i + 1], s > 0 ? clamp((d - L[i]) / s, 0, 1) : 0);
}

/** The share of a polyline's length at its point nearest to p (for placing a guide's hits). */
export function shareAt(P, p) {
  let best = 0, bd = Infinity, acc = 0, total = 0;
  for (let i = 1; i < P.length; i++) total += dist(P[i], P[i - 1]);
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const t = l2 > 0 ? clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2, 0, 1) : 0;
    const d = dist(lerp(a, b, t), p), seg = Math.sqrt(l2);
    if (d < bd) { bd = d; best = acc + t * seg; }
    acc += seg;
  }
  return total > 0 ? best / total : 0;
}

/**
 * The locks of a document with their row tables and walls: [{ group, curves, walls, table }], longest first.
 * `table.rowMeta[r]` is { host, hostRow } for a loop taken over from lock number `host` of this list (a welded trunk).
 */
export function lockTables(doc, { samples = sampleCurves(doc) } = {}) {
  const out = [];
  // longest locks first: a lock welded to one built before it takes over that lock's loops on their common trunk
  const locks = locksOf(doc)
    .map((l) => ({ ...l, ids: l.curves.filter((id) => (samples.get(id) || []).length >= 2) }))
    .filter((l) => l.ids.length >= 2)
    .map((l) => ({ ...l, len: Math.max(...l.ids.map((id) => polylineLength(samples.get(id)))) }))
    .sort((a, b) => b.len - a.len);
  for (const lock of locks) {
    const ids = lock.ids;
    const walls = lock.walls.map((id) => doc.walls.find((w) => w.id === id)).filter((w) => w && ids.includes(w.a) && ids.includes(w.b));
    if (!walls.length) continue;
    const group = walls[0].group;
    const conv = convOf(getGroup(doc, group));
    // branches of a Y fork continued back along their host, so the lock's curves start together
    const lens = ids.map((id) => polylineLength(samples.get(id))), Lmax = Math.max(...lens);
    const lines = new Map(ids.map((id, i) => [id, extendAlongHost(doc, doc.curves.find((c) => c.id === id), ids, samples, Lmax - lens[i]) || samples.get(id)]));
    // guides crossing this lock: their hit points on its curves (measured on the curves as drawn, not extended)
    const guides = (doc.guides || []).map((g) => ({ ...g, points: new Map(g.hits.filter((h) => ids.includes(h.curve)).map((h) => [h.curve, pointAt(samples.get(h.curve), h.t)])) })).filter((g) => g.points.size);
    const trunk = trunkRows(doc, ids, out, samples);
    out.push({ group, curves: ids, walls, conv, guides: guides.map((g) => g.id), trunk: trunk.length, table: lockRows(ids, lines, conv, [...guides, ...trunk]) });
  }
  return out;
}

/**
 * The surfaces of one lock, unwelded: [{ wall, pos, faces, rows, cols, normals }].
 * `join`: { facing: facingWalls(doc), samples } leaves a facing wall's rows on the shared trunk out (join.js).
 */
export function lockWalls(lock, head = SPEC_HEAD, join = null) {
  const { table, conv, curves } = lock;
  const R = table.count;
  const rows = new Map();
  for (const id of curves) {
    const pts = table.rows.get(id).slice();
    if (conv.tip === 'point' || conv.tip === 'gradual') pts[R - 1] = table.cent[R - 1].slice();
    rows.set(id, pts);
  }
  const cent = curves.length > 2 ? table.cent : null;
  const parts = lock.walls.map((w) => ({ wall: w.id, group: w.group, ...wallMesh(rows.get(w.a), rows.get(w.b), cent, w, head, join ? trunkRowsOf(w, rows, join) : null) }));
  if (conv.tip === 'gradual') taperLock(lock, parts);
  // volume: every vertex lifted off the head by its distance from the root, between its row's two edge curves
  if (conv.volume > 0) {
    const d = new Map(curves.map((id) => [id, alongOf(table.rows.get(id))]));
    lock.walls.forEach((w, i) => {
      const p = parts[i], dA = d.get(w.a), dB = d.get(w.b);
      p.pos = p.pos.map((q, v) => { const r = Math.floor(v / p.cols), j = v % p.cols, s = p.cols > 1 ? j / (p.cols - 1) : 0; return lifted(q, dA[r] + (dB[r] - dA[r]) * s, conv.volume, head.center); });
    });
  }
  return parts;
}

// A facing wall's rows on its shared trunk: both edges' row points within the run of anchors they share with the other
// lock (by share of each curve's length; a little slack at the ends, where the loops are held to the same places).
function trunkRowsOf(w, rows, { facing, samples }) {
  const runs = facing.get(w.id);
  if (!runs) return null;
  const within = (curveId, pts) => {
    const run = runs.find((r) => r.curve === curveId), P = samples.get(curveId);
    if (!run || !P || P.length < 2) return pts.map(() => false);
    const L = [0];
    for (let i = 1; i < P.length; i++) L.push(L[i - 1] + dist(P[i], P[i - 1]));
    const at = (i) => L[Math.min(i * SAMPLES_PER_SPAN, P.length - 1)] / (L[L.length - 1] || 1);
    const s0 = at(run.i0) - 1e-3, s1 = at(run.i1) + 1e-3;
    return pts.map((p) => { const s = shareAt(P, p); return s >= s0 && s <= s1; });
  };
  const a = within(w.a, rows.get(w.a)), b = within(w.b, rows.get(w.b));
  const out = new Set();
  a.forEach((v, k) => { if (v && b[k]) out.add(k); });
  return out.size ? out : null;
}

// The columns of a lock in order across it, when its walls make one chain or one ring of curves: [[part, j], …] per
// column, each column listed once per wall vertex that sits on it (a shared curve's column belongs to both walls).
function lockColumns(lock, parts) {
  const adj = new Map(lock.curves.map((id) => [id, []]));
  lock.walls.forEach((w, i) => { adj.get(w.a).push({ to: w.b, i, fwd: true }); adj.get(w.b).push({ to: w.a, i, fwd: false }); });
  if ([...adj.values()].some((l) => l.length > 2)) return null; // branching: no single row of columns
  const ends = lock.curves.filter((id) => adj.get(id).length === 1);
  const ring = ends.length === 0;
  let at = ring ? lock.curves[0] : ends[0], prev = null;
  const cols = [];
  const used = new Set();
  while (true) {
    const step = adj.get(at).find((e) => !used.has(e.i) && e.to !== prev) || adj.get(at).find((e) => !used.has(e.i));
    if (!step) break;
    used.add(step.i);
    const p = parts[step.i], M = p.cols;
    const js = step.fwd ? [...Array(M).keys()] : [...Array(M).keys()].reverse();
    js.forEach((j, k) => { if (k === 0 && cols.length) cols[cols.length - 1].push([step.i, j]); else cols.push([[step.i, j]]); });
    prev = at; at = step.to;
    if (used.size === lock.walls.length) break;
  }
  if (used.size !== lock.walls.length) return null;
  if (ring) { const last = cols.pop(); cols[0].push(...last); }
  return { cols, ring };
}

// Gradual tips (V1's taperTip, hair-modeler.html 13288–): with the tip closed to a point, columns merge towards it one
// per loop, the closest neighbours first, so the tip ends in one triangle a loop instead of a fan.
function taperLock(lock, parts) {
  const L = lockColumns(lock, parts);
  if (!L) return;
  const R = lock.table.count, M = L.cols.length;
  if (M < 4 || R < 4) return;
  const get = (r, c) => { const [i, j] = L.cols[c][0]; return parts[i].pos[r * parts[i].cols + j]; };
  const set = (r, c, p) => { for (const [i, j] of L.cols[c]) parts[i].pos[r * parts[i].cols + j] = p.slice(); };
  const tipRow = R - 1, len = Math.min(M - 2, R - 2), startRow = tipRow - len;
  const gpos = (grp, r) => scale(grp.reduce((a, c) => add(a, get(r, c)), [0, 0, 0]), 1 / grp.length);
  let groups = [...Array(M).keys()].map((c) => [c]);
  const snaps = new Map([[M, groups]]);
  const n = (i) => (L.ring ? (i + 1) % groups.length : i + 1);
  while (groups.length > 1) { // merge the closest neighbours first
    let bi = 0, bd = Infinity;
    for (let i = 0; i < (L.ring ? groups.length : groups.length - 1); i++) { const d = dist(gpos(groups[i], startRow), gpos(groups[n(i)], startRow)); if (d < bd) { bd = d; bi = i; } }
    const a = groups[bi], b = groups[n(bi)];
    const next = groups.filter((x) => x !== a && x !== b);
    next.splice(Math.min(bi, next.length), 0, [...a, ...b]);
    groups = next;
    snaps.set(groups.length, groups);
  }
  for (let i = 1; i <= len; i++) {
    const r = tipRow - i, cnt = Math.min(M, i + 2);
    if (cnt >= M) continue;
    for (const grp of snaps.get(cnt)) { const c = gpos(grp, r); for (const col of grp) set(r, col, c); }
  }
}

/**
 * Weld vertices closer than `eps` (a spatial hash), then clean the faces: a quad with two corners on one vertex becomes
 * a triangle, a face with fewer than three corners left goes. → { pos, faces, map }
 * `attrs` (optional, one per vertex) are carried along: a welded vertex gets merge([its vertices' attrs]).
 */
export function weld(pos, faces, eps, attrs = null, merge = (list) => list[0]) {
  const cell = eps > 0 ? eps : 1e-9, grid = new Map(), map = new Array(pos.length), out = [];
  const key = (x, y, z) => `${x},${y},${z}`;
  for (let i = 0; i < pos.length; i++) {
    const p = pos[i], cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell), cz = Math.floor(p[2] / cell);
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++) for (let dy = -1; dy <= 1 && found < 0; dy++) for (let dz = -1; dz <= 1 && found < 0; dz++) {
      for (const j of grid.get(key(cx + dx, cy + dy, cz + dz)) || []) {
        const q = out[j];
        if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 <= eps * eps) { found = j; break; }
      }
    }
    if (found < 0) {
      found = out.length;
      out.push(p.slice());
      const k = key(cx, cy, cz);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(found);
    }
    map[i] = found;
  }
  let outAttrs = null;
  if (attrs) {
    const lists = out.map(() => []);
    for (let i = 0; i < pos.length; i++) lists[map[i]].push(attrs[i]);
    outAttrs = lists.map((l) => (l.length === 1 ? l[0] : merge(l)));
  }
  const clean = [], kept = [];
  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    const g = [];
    for (const v of f.map((i) => map[i])) if (g[g.length - 1] !== v) g.push(v);
    if (g.length > 1 && g[0] === g[g.length - 1]) g.pop();
    if (new Set(g).size === g.length && g.length >= 3) { clean.push(g); kept.push(fi); }
  }
  return { pos: out, faces: clean, map, attrs: outAttrs, kept };
}

/**
 * Faces over the same vertices: the same winding kept once; opposite windings both dropped when both come from volume
 * locks (`enclosed(i)`: they lie inside the joined volume), else one kept (two flat locks lying on the same trunk keep
 * their surface there, whichever way each faces).
 */
export function dedupeFaces(faces, enclosed = () => false) {
  const key = (f) => [...f].sort((a, b) => a - b).join(',');
  const turn = (f) => { const k = f.indexOf(Math.min(...f)); return [...f.slice(k), ...f.slice(0, k)]; };
  const seen = new Map();
  faces.forEach((f, i) => { const k = key(f); if (!seen.has(k)) seen.set(k, []); seen.get(k).push(i); });
  const drop = new Set();
  for (const ids of seen.values()) {
    if (ids.length < 2) continue;
    const ref = turn(faces[ids[0]]).join(',');
    const same = ids.filter((i) => turn(faces[i]).join(',') === ref), other = ids.filter((i) => !same.includes(i));
    if (other.length && [...same, ...other].every(enclosed)) { const n = Math.min(same.length, other.length); same.slice(0, n).forEach((i) => drop.add(i)); other.slice(0, n).forEach((i) => drop.add(i)); }
    if (other.length && !drop.has(other[0])) ids.slice(1).forEach((i) => drop.add(i)); // open surfaces: one face stays
    else [same, other].forEach((list) => list.filter((i) => !drop.has(i)).slice(1).forEach((i) => drop.add(i)));
  }
  return faces.filter((_, i) => !drop.has(i));
}

/**
 * Convert a document: one mesh per group that has walls.
 * → [{ group, pos, faces, quads, tris, locks, step, attrs? }]
 * `attr` (optional): per-vertex data carried through the same welds, for the rig (rig.js):
 *   { lock(lock, index, parts) → one per vertex of the parts in order, crown(crown, mesh) → one per vertex,
 *     tube(tube, index, mesh) → one per vertex of the tube's rings in order, ribbon(ribbon, index, mesh) → likewise,
 *     mirror(a) → the attr of a vertex's mirror image, merge([a, …]) → the attr of a welded vertex }
 */
export function convertDocument(doc, { head = SPEC_HEAD, samples = sampleCurves(doc), attr = null } = {}) {
  const byGroup = new Map();
  const groupOf = (id, step) => {
    if (!byGroup.has(id)) byGroup.set(id, { group: id, pos: [], faces: [], vol: [], locks: 0, step, ...(attr ? { attrs: [] } : {}) });
    return byGroup.get(id);
  };
  const tables = lockTables(doc, { samples });
  const join = { facing: facingWalls(doc), samples };
  tables.forEach((lock, li) => {
    const parts = lockWalls(lock, head, join);
    const pos = [], faces = [];
    for (const p of parts) { const o = pos.length; pos.push(...p.pos); faces.push(...p.faces.map((f) => f.map((i) => i + o))); }
    const welded = weld(pos, faces, lock.conv.step * 0.04, attr ? attr.lock(lock, li, parts) : null, attr?.merge);
    const g = groupOf(lock.group, lock.conv.step), o = g.pos.length;
    g.pos.push(...welded.pos);
    g.faces.push(...welded.faces.map((f) => f.map((i) => i + o)));
    g.vol.push(...welded.faces.map(() => lock.walls.length > 1)); // a volume lock: its faces enclose
    if (attr) g.attrs.push(...welded.attrs);
    g.locks++;
  });
  // profile locks: swept along their curve (tube.js), welded within themselves (a collapsed tip becomes one vertex)
  (doc.tubes || []).forEach((u, ti) => {
    const conv = convOf(getGroup(doc, u.group));
    const m = tubeMesh(u, samples.get(u.curve), { conv, center: head.center });
    if (!m) return;
    const w = weld(m.pos, m.faces, conv.step * 0.04, attr ? attr.tube(u, ti, m) : null, attr?.merge);
    const g = groupOf(u.group, conv.step), o = g.pos.length;
    g.pos.push(...w.pos);
    g.faces.push(...w.faces.map((f) => f.map((i) => i + o)));
    if (attr) g.attrs.push(...w.attrs);
    g.tubes = (g.tubes || 0) + 1;
  });
  // flat locks: a strip along their curve (ribbon.js)
  (doc.ribbons || []).forEach((r, ri) => {
    const c = doc.curves.find((x) => x.id === r.curve);
    if (!c) return;
    const conv = convOf(getGroup(doc, r.group));
    const ends = r.ends && r.ends.every((a) => doc.anchors[a]) ? r.ends.map((a) => doc.anchors[a]) : null;
    const m = ribbonMesh(r, samples.get(r.curve), c.anchors, { conv, per: SAMPLES_PER_SPAN, center: head.center, ends });
    if (!m) return;
    const w = weld(m.pos, m.faces, conv.step * 0.04, attr ? attr.ribbon(r, ri, m) : null, attr?.merge);
    const g = groupOf(r.group, conv.step), o = g.pos.length;
    g.pos.push(...w.pos);
    g.faces.push(...w.faces.map((f) => f.map((i) => i + o)));
    if (attr) g.attrs.push(...w.attrs);
    g.ribbons = (g.ribbons || 0) + 1;
  });
  // crowns: their own topology, added to their group's mesh (the locks meet them loop to loop; the stitching step welds them)
  for (const k of doc.crowns || []) {
    const conv = convOf(getGroup(doc, k.group));
    const m = crownMesh(doc, k, samples, { step: conv.step, perSpan: SAMPLES_PER_SPAN });
    if (!m) continue;
    const g = groupOf(k.group, conv.step), o = g.pos.length;
    g.pos.push(...m.pos);
    if (attr) g.attrs.push(...attr.crown(k, m));
    g.faces.push(...m.faces.map((f) => f.map((i) => i + o)));
    g.crowns = (g.crowns || 0) + 1;
  }
  // stitching (V1's mergeTrunks, its first steps): within a group, vertices of different locks that coincide (welded
  // trunks share their loops one to one, locks meet crowns loop to loop) become one, and faces left doubled go: two
  // facing opposite ways are both inside the joined volume, two facing the same way are one
  for (const g of byGroup.values()) {
    while (g.vol.length < g.faces.length) g.vol.push(false); // profile and flat locks, crowns: open surfaces
    const w = weld(g.pos, g.faces, g.step * 0.04, attr ? g.attrs : null, attr?.merge);
    const vol = w.kept.map((i) => g.vol[i]);
    g.pos = w.pos; g.faces = dedupeFaces(w.faces, (i) => vol[i]);
    if (attr) g.attrs = w.attrs;
  }
  // a mirrored group: its mesh again, reflected across x = 0 (faces turned so they still face out), welded on the plane
  for (const g of byGroup.values()) {
    if (!getGroup(doc, g.group)?.sym) continue;
    const n = g.pos.length;
    const pos = [...g.pos, ...g.pos.map((p) => [-p[0], p[1], p[2]])];
    const faces = [...g.faces, ...g.faces.map((f) => f.map((i) => i + n).reverse())];
    const w = weld(pos, faces, g.step * 0.04, attr ? [...g.attrs, ...g.attrs.map(attr.mirror)] : null, attr?.merge);
    g.pos = w.pos; g.faces = w.faces; g.locks *= 2; g.mirrored = true;
    if (attr) g.attrs = w.attrs;
  }
  return [...byGroup.values()].map(({ vol, ...g }) => ({ ...g, quads: g.faces.filter((f) => f.length === 4).length, tris: g.faces.filter((f) => f.length === 3).length }));
}

/**
 * The middle line of a wall, bulge included, as anchors for a new curve (splitWall): as many anchors as the wall's
 * curves have, evenly along it. → [[x, y, z], …] or null.
 */
export function wallMiddle(doc, wallId, { head = SPEC_HEAD, samples = sampleCurves(doc) } = {}) {
  const lock = lockTables(doc, { samples }).find((l) => l.walls.some((w) => w.id === wallId));
  if (!lock) return null;
  const w = lock.walls.find((x) => x.id === wallId);
  const A = lock.table.rows.get(w.a), B = lock.table.rows.get(w.b);
  const m = wallMesh(A, B, lock.curves.length > 2 ? lock.table.cent : null, { ...w, segs: 2 }, head);
  const line = Array.from({ length: m.rows }, (_, k) => m.pos[k * 3 + 1]);
  const n = Math.max(doc.curves.find((c) => c.id === w.a).anchors.length, doc.curves.find((c) => c.id === w.b).anchors.length, 2);
  return resample(line, n);
}
