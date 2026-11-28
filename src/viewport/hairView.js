// What the viewport draws for a document: curves as lines, anchors as dots, walls as surfaces with their grid, the
// curve being drawn with a ghost to the pointer, and the selection in the accent colour. Rebuilt from the document
// on every change (documents are small); picking works on the same samples, in screen space.
import { sampleCurves, buildWalls, SPEC_HEAD } from '../core/wall.js';
import { convertDocument, pointAt, convOf } from '../core/convert.js';
import { crownMesh } from '../core/crown.js';
import { tubeMesh, MASK_N } from '../core/tube.js';
import { ribbonMesh } from '../core/ribbon.js';
import { SAMPLES_PER_SPAN } from '../core/wall.js';

const CURVE = '#e8e8e8', CURVE_SEL = null, ANCHOR = '#ffffff', GHOST = '#ffaa33', GUIDE = '#5fe39a';
// twist weights shown along a curve (V1's colours): clockwise green, anticlockwise pink
const TWIST_CW = '#5fe39a', TWIST_CCW = '#ff6fb1';
const mirrorPts = (pts) => pts.map((p) => [-p[0], p[1], p[2]]);

export function createHairView(overlay, { accent = '#2f6fed', head = SPEC_HEAD } = {}) {
  let parts = [];
  let samples = new Map();
  let walls = [];
  let ghost = null;
  let anchorPts = [];
  let meshes = [];
  let guideLines = [];
  const sel = { accent };

  function clear() { for (const p of parts) p.dispose(); parts = []; }

  return {
    get samples() { return samples; },
    get walls() { return walls; },
    get anchors() { return anchorPts; },
    get guides() { return guideLines; },
    setHead(h) { head = h; },

    /** The converted meshes of the last render in 'mesh' mode (convertDocument's groups), else []. */
    get meshes() { return meshes; },

    /**
     * Draw `doc` with `selection` ({ curves, walls, anchors }) and the curve being drawn. `mode`: 'walls' (editing:
     * curves, anchors, walls with their loops) or 'mesh' (the converted hair with its edges, curves faint on top).
     */
    render(doc, selection, { drawing = null, showWalls = true, wallOpacity = 0.92, mode = 'walls', roots = false } = {}) {
      clear();
      samples = sampleCurves(doc);
      meshes = [];
      if (mode === 'mesh') {
        const color = new Map(doc.groups.map((g) => [g.id, g.color]));
        meshes = convertDocument(doc, { head, samples });
        for (const g of meshes) {
          parts.push(overlay.mesh(g.pos, g.faces, { color: color.get(g.group) || '#6b4a3a' }));
          const edges = new Map();
          for (const f of g.faces) f.forEach((a, k) => { const b = f[(k + 1) % f.length]; const key = a < b ? `${a}_${b}` : `${b}_${a}`; if (!edges.has(key)) edges.set(key, [g.pos[a], g.pos[b]]); });
          parts.push(overlay.segments([...edges.values()], { color: '#ffffff', opacity: 0.35 }));
        }
        walls = [];
        anchorPts = []; // not drawn here, so not picked, dragged or snapped to
        for (const c of doc.curves) { const pts = samples.get(c.id); if (pts?.length >= 2) parts.push(overlay.polyline(pts, { color: CURVE, width: 1, onTop: true, opacity: 0.35 })); }
        return;
      }
      const selCurves = new Set(selection.curves), selWalls = new Set(selection.walls), selAnchors = new Set(selection.anchors);
      const color = new Map(doc.groups.map((g) => [g.id, g.color]));
      walls = showWalls ? buildWalls(doc, { head, samples }) : [];
      for (const w of walls) {
        const on = selWalls.has(w.wall);
        const m = overlay.mesh(w.pos, w.faces, { color: color.get(w.group) || '#6b4a3a', opacity: wallOpacity, emissive: on ? sel.accent : 0x000000 });
        m.object.userData.wall = w.wall; // for picking
        parts.push(m);
        const grid = [];
        for (let k = 0; k < w.rows; k++) for (let j = 0; j < w.cols - 1; j++) grid.push([w.pos[k * w.cols + j], w.pos[k * w.cols + j + 1]]);
        for (let j = 0; j < w.cols; j++) for (let k = 0; k < w.rows - 1; k++) grid.push([w.pos[k * w.cols + j], w.pos[(k + 1) * w.cols + j]]);
        parts.push(overlay.segments(grid, { color: on ? sel.accent : '#ffffff', opacity: on ? 0.9 : 0.25 }));
      }
      // crowns: their surface, live, while editing (as V1 shows it)
      for (const k of doc.crowns || []) {
        const g = doc.groups.find((x) => x.id === k.group);
        const m = crownMesh(doc, k, samples, { step: convOf(g).step, perSpan: SAMPLES_PER_SPAN });
        if (!m) continue;
        parts.push(overlay.mesh(m.pos, m.faces, { color: color.get(k.group) || '#6b4a3a', opacity: wallOpacity }));
        const edges = new Map();
        for (const f of m.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; const key = a < b ? `${a}_${b}` : `${b}_${a}`; if (!edges.has(key)) edges.set(key, [m.pos[a], m.pos[b]]); });
        parts.push(overlay.segments([...edges.values()], { color: '#ffffff', opacity: 0.2 }));
      }
      // profile locks: their surface, live, with its rings; twist weights as dots along the curve
      for (const u of doc.tubes || []) {
        const g = doc.groups.find((x) => x.id === u.group);
        const line = samples.get(u.curve);
        const m = tubeMesh(u, line, { conv: convOf(g), center: head.center });
        if (!m) continue;
        const on = selCurves.has(u.curve);
        const tm = overlay.mesh(m.pos, m.faces, { color: color.get(u.group) || '#6b4a3a', opacity: wallOpacity, emissive: on ? sel.accent : 0x000000 });
        parts.push(tm);
        if (g?.sym) parts.push(overlay.mesh(mirrorPts(m.pos), m.faces.map((f) => f.slice().reverse()), { color: color.get(u.group) || '#6b4a3a', opacity: 0.45 }));
        const grid = [];
        for (let k = 0; k < m.rows; k++) for (let j = 0; j < m.cols; j++) grid.push([m.pos[k * m.cols + j], m.pos[k * m.cols + ((j + 1) % m.cols)]]);
        parts.push(overlay.segments(grid, { color: on ? sel.accent : '#ffffff', opacity: on ? 0.8 : 0.25 }));
        if (u.twist && line?.length >= 2) {
          const cw = [], ccw = [];
          for (let i = 0; i < MASK_N; i += 2) { const w = u.twist.mask[i]; if (Math.abs(w) > 0.04) (w > 0 ? cw : ccw).push(pointAt(line, i / (MASK_N - 1))); }
          if (cw.length) parts.push(overlay.anchors(cw, { color: TWIST_CW, radius: head.scale * 0.007 }));
          if (ccw.length) parts.push(overlay.anchors(ccw, { color: TWIST_CCW, radius: head.scale * 0.007 }));
        }
      }
      // flat locks: their strip, live, with its edges
      for (const r of doc.ribbons || []) {
        const c = doc.curves.find((x) => x.id === r.curve);
        const g = doc.groups.find((x) => x.id === r.group);
        const ends = r.ends && r.ends.every((a) => doc.anchors[a]) ? r.ends.map((a) => doc.anchors[a]) : null;
        const m = c && ribbonMesh(r, samples.get(r.curve), c.anchors, { conv: convOf(g), per: SAMPLES_PER_SPAN, center: head.center, ends });
        if (!m) continue;
        const on = selCurves.has(r.curve);
        parts.push(overlay.mesh(m.pos, m.faces, { color: color.get(r.group) || '#6b4a3a', opacity: wallOpacity, emissive: on ? sel.accent : 0x000000 }));
        if (g?.sym) parts.push(overlay.mesh(mirrorPts(m.pos), m.faces.map((f) => f.slice().reverse()), { color: color.get(r.group) || '#6b4a3a', opacity: 0.45 }));
        const edges = [];
        for (let k = 0; k < m.rows - 1; k++) for (const j of [0, 1]) edges.push([m.pos[k * 2 + j], m.pos[(k + 1) * 2 + j]]);
        for (let k = 0; k < m.rows; k++) edges.push([m.pos[k * 2], m.pos[k * 2 + 1]]);
        parts.push(overlay.segments(edges, { color: on ? sel.accent : '#ffffff', opacity: on ? 0.8 : 0.3 }));
      }
      // a mirrored group: its walls and curves shown faint on the other side of the head (V1's live mirror)
      const mirrored = new Set(doc.groups.filter((g) => g.sym).map((g) => g.id));
      for (const w of walls) if (mirrored.has(w.group)) parts.push(overlay.mesh(mirrorPts(w.pos), w.faces.map((f) => f.slice().reverse()), { color: color.get(w.group) || '#6b4a3a', opacity: 0.45 }));
      for (const c of doc.curves) {
        const pts = samples.get(c.id);
        if (!pts || pts.length < 2) continue;
        const on = selCurves.has(c.id) || c.id === drawing;
        parts.push(overlay.polyline(pts, { color: on ? sel.accent : CURVE_SEL || CURVE, width: on ? 3 : 2, onTop: true }));
        if (mirrored.has(c.group)) parts.push(overlay.polyline(mirrorPts(pts), { color: CURVE, width: 1, onTop: true, opacity: 0.4 }));
      }
      // guides: a green line through their hits, in the order they were drawn
      guideLines = [];
      for (const g of doc.guides || []) {
        const pts = g.hits.map((h) => pointAt(samples.get(h.curve), h.t)).filter(Boolean);
        if (pts.length < 2) continue;
        guideLines.push({ id: g.id, pts });
        const on = (selection.guides || []).includes(g.id);
        parts.push(overlay.polyline(pts, { color: on ? sel.accent : GUIDE, width: on ? 4 : 3, onTop: true }));
        parts.push(overlay.anchors(pts, { color: on ? sel.accent : GUIDE, radius: head.scale * 0.008 }));
      }
      const all = Object.entries(doc.anchors);
      anchorPts = all.map(([id, p]) => ({ id, p }));
      const plain = all.filter(([id]) => !selAnchors.has(id)).map(([, p]) => p);
      const picked = all.filter(([id]) => selAnchors.has(id)).map(([, p]) => p);
      if (plain.length) parts.push(overlay.anchors(plain, { color: ANCHOR, radius: head.scale * 0.011 }));
      if (picked.length) parts.push(overlay.anchors(picked, { color: sel.accent, radius: head.scale * 0.016 }));
      // while drawing: the crown's parting line and lower connector anchors, where locks root (plan §11.1)
      if (roots) {
        const ids = new Set((doc.crowns || []).flatMap((k) => [k.part, k.low]).flatMap((id) => doc.curves.find((c) => c.id === id)?.anchors || []));
        const pts = [...ids].map((id) => doc.anchors[id]).filter(Boolean);
        if (pts.length) parts.push(overlay.anchors(pts, { color: GUIDE, radius: head.scale * 0.014 }));
      }
    },

    /** The ghost line from the last anchor of the curve being drawn to the pointer (null hides it). */
    setGhost(from, to) {
      if (ghost) { ghost.dispose(); ghost = null; }
      if (from && to) ghost = overlay.polyline([from, to], { color: GHOST, width: 2, onTop: true, opacity: 0.8 });
    },

    /** The stroke being drawn freehand (head-space points), or null. */
    setStroke(points) {
      if (ghost) { ghost.dispose(); ghost = null; }
      if (points && points.length >= 2) ghost = overlay.polyline(points, { color: GHOST, width: 2, onTop: true });
    },

    dispose() { clear(); if (ghost) ghost.dispose(); },
  };
}

/** Screen-space picking over head-space points. `project(p)` → [x, y] in client pixels. */
export function pickNearest(items, project, x, y, radius) {
  let best = null, bd = radius * radius;
  for (const it of items) {
    const [sx, sy] = project(it.p);
    const d = (sx - x) ** 2 + (sy - y) ** 2;
    if (d <= bd) { bd = d; best = it; }
  }
  return best;
}

/** Fit a freehand stroke (head-space points, about 3 mm apart) with anchors about every `spacing` metres. */
export function strokeAnchors(points, spacing = 0.025, resampleFn) {
  if (points.length < 2) return points;
  let len = 0;
  for (let i = 1; i < points.length; i++) len += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
  const n = Math.max(2, Math.min(30, Math.round(len / spacing) + 1));
  return resampleFn(points, n);
}
