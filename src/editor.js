// The editor's state and actions: the document, the selection, the curve being drawn, undo, save and open.
// Plain functions over a reactive object, so the panels and the viewport read the same thing and the tests can drive it
// without a GPU.
import { reactive, shallowRef, triggerRef } from 'vue';
import { newDocument, addCurve, addCurveFrom, appendAnchor, appendExisting, addWall, removeItems, moveAnchor, addGroup, getCurve, getWall, getGroup, getGuide, getCrown, parseDocument, serializeDocument, fillDefaults, weldAnchors, addGuide, splitCurve, splitWall, bakeMirror, addCrown, addTube, addTwist, getTube, tubeOfCurve, addCurl, addWave, blockOutDocument, addRibbon, getRibbon, ribbonOfCurve, followEnds, convertRibbon, addAnchor } from './core/document.js';
import { zipAt, zipParts } from './core/zip.js';
import { sampleCurves } from './core/wall.js';
import { insertProfilePoint, removeProfilePoint, paintMask, profilesOf } from './core/tube.js';
import { wallMiddle } from './core/convert.js';
import { createHistory } from './core/history.js';

export const AUTOSAVE_KEY = 'vrmxa-hair-editor:document';
const SAME_SPOT = 0.003; // metres

export function createEditor({ storage = globalThis.localStorage, autosave = true, key = AUTOSAVE_KEY } = {}) {
  // key: where the document is kept between visits (the studio keeps one per character)
  const doc = shallowRef(restore(storage, key) || newDocument());
  const history = createHistory(doc.value);
  const sel = reactive({ curves: [], walls: [], anchors: [], guides: [], group: null });
  // lock: drawing makes flat locks (V1's Lock mode), lockWidth their width (m, both sides), view the camera's direction
  // in head space (the viewport keeps it), ribEnds the two anchors a flat lock being drawn starts between
  const ui = reactive({ drawing: null, undoName: null, redoName: null, message: '', revision: 0, lock: false, lockWidth: 0.012, view: [0, 0, 1], ribEnds: null });

  function changed() {
    triggerRef(doc);
    ui.revision++;
    ui.undoName = history.undoName;
    ui.redoName = history.redoName;
  }
  function save() {
    if (!autosave || !storage) return;
    // a curve still being drawn may have one anchor, which the validator refuses: it is left out of the saved copy
    const d = ui.drawing ? { ...doc.value, curves: doc.value.curves.filter((c) => c.anchors.length >= 2) } : doc.value;
    try { storage.setItem(key, serializeDocument(d)); } catch { /* full or blocked: the file save still works */ }
  }
  /** Record the current document as one undo step. */
  function commit(name) {
    if (history.commit(doc.value, name)) { save(); ui.message = ''; } // a step done: an old warning no longer applies
    changed();
  }
  function prune() {
    const d = doc.value;
    sel.curves = sel.curves.filter((id) => getCurve(d, id));
    sel.walls = sel.walls.filter((id) => getWall(d, id));
    sel.anchors = sel.anchors.filter((id) => d.anchors[id]);
    sel.guides = sel.guides.filter((id) => getGuide(d, id));
    if (sel.group && !getGroup(d, sel.group)) sel.group = null;
    if (ui.drawing && !getCurve(d, ui.drawing)) ui.drawing = null;
  }
  function clearSelection() { sel.curves = []; sel.walls = []; sel.anchors = []; sel.guides = []; }

  const api = {
    doc, sel, ui, history,
    get document() { return doc.value; },
    /** The group new curves go into: the selected one, else the selected curve's, else the first. */
    targetGroup() {
      const d = doc.value;
      return sel.group || (sel.curves[0] && getCurve(d, sel.curves[0])?.group) || d.groups[0].id;
    },

    // ---- drawing ----
    /** A click on the head while drawing: the first starts a curve, each next one adds an anchor. With `anchor` (an
     *  existing anchor clicked), the curve uses that anchor: it starts from it, or runs into it (a fork, a shared tip). */
    drawPoint(p, { anchor = null } = {}) {
      const d = doc.value;
      const cur = ui.drawing && getCurve(d, ui.drawing);
      if (anchor && d.anchors[anchor]) {
        if (cur) appendExisting(d, cur.id, anchor);
        else {
          const c = addCurveFrom(d, anchor, { group: api.targetGroup() });
          ui.drawing = c.id;
          clearSelection();
          sel.curves = [c.id];
        }
        changed();
        return;
      }
      if (cur) {
        // a second click on the same spot (the two clicks of a double click that finishes the curve) adds nothing
        const last = d.anchors[cur.anchors[cur.anchors.length - 1]];
        if (Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < SAME_SPOT) return;
        appendAnchor(d, ui.drawing, p);
      }
      else if (ui.lock && sel.anchors.length === 2 && sel.anchors.every((a) => d.anchors[a])) {
        // a flat lock from two selected anchors (V1's branch): its root halfway between them, the click its next point
        const [a, b] = sel.anchors;
        const mid = [0, 1, 2].map((q) => (d.anchors[a][q] + d.anchors[b][q]) / 2);
        const c = addCurve(d, [mid, p], { group: getCurve(d, d.curves.find((x) => x.anchors.includes(a))?.id)?.group || api.targetGroup() });
        ui.drawing = c.id;
        ui.ribEnds = [a, b];
        clearSelection();
        sel.curves = [c.id];
      }
      else {
        // a curve of one anchor for now: it becomes a curve once a second anchor is placed (finishDrawing checks)
        const c = addCurve(d, [p], { group: api.targetGroup() });
        ui.drawing = c.id;
        clearSelection();
        sel.curves = [c.id];
      }
      changed();
    },
    /** Esc, Enter or a double click: the curve being drawn is finished (one anchor alone is dropped). */
    finishDrawing() {
      const id = ui.drawing;
      ui.drawing = null;
      if (!id) return null;
      const c = getCurve(doc.value, id);
      const ends = ui.ribEnds;
      ui.ribEnds = null;
      if (!c || c.anchors.length < 2) { removeItems(doc.value, [id]); prune(); changed(); ui.message = 'A curve needs at least 2 points'; return null; }
      if (ui.lock) { const r = addRibbon(doc.value, c.id, { w: ui.lockWidth / 2, view: ui.view, ends }); commit(`Draw ${r?.name || c.name}`); return c; }
      commit(`Draw ${c.name}`);
      return c;
    },
    /** A freehand stroke, already fitted to anchors: one curve, one step. */
    addStroke(points, { start = null } = {}) {
      if (points.length < 2) return null;
      if (ui.drawing) api.finishDrawing();
      const d = doc.value;
      // a stroke begun on an existing anchor starts from it (a fork)
      let c;
      if (start && d.anchors[start]) { c = addCurveFrom(d, start, { group: api.targetGroup() }); for (const p of points.slice(1)) appendAnchor(d, c.id, p); }
      else c = addCurve(d, points, { group: api.targetGroup() });
      clearSelection();
      sel.curves = [c.id];
      if (ui.lock) { const r = addRibbon(d, c.id, { w: ui.lockWidth / 2, view: ui.view }); commit(`Draw ${r?.name || c.name}`); return c; }
      commit(`Draw ${c.name}`);
      return c;
    },

    // ---- selection ----
    select(kind, id, { add = false } = {}) {
      const key = { curve: 'curves', wall: 'walls', anchor: 'anchors', guide: 'guides' }[kind];
      if (!add) { clearSelection(); sel[key] = id ? [id] : []; }
      else if (id) sel[key] = sel[key].includes(id) ? sel[key].filter((x) => x !== id) : [...sel[key], id];
      if (kind === 'curve' && id) sel.group = null;
    },
    selectGroup(id) { clearSelection(); sel.group = id; },
    clearSelection,
    /** The anchors a move acts on: the selected anchors, else every anchor of the selected curves. */
    movingAnchors() {
      if (sel.anchors.length) return [...sel.anchors];
      const d = doc.value;
      return [...new Set(sel.curves.flatMap((id) => getCurve(d, id)?.anchors || []))];
    },

    // ---- edits ----
    /** Move anchors live (no undo step until commitMove). */
    setAnchors(positions) {
      for (const [id, p] of positions) moveAnchor(doc.value, id, p);
      followEnds(doc.value); // a flat lock started between two anchors keeps its root between them
      changed();
    },
    commitMove() {
      const n = api.movingAnchors().length;
      commit(n === 1 ? 'Move anchor' : `Move ${n} anchors`);
    },
    /** A wall between the two selected curves (or each neighbouring pair, in the order they were selected). */
    wallSelected() {
      const ids = sel.curves;
      if (ids.length < 2) { ui.message = 'Select two curves to put a wall between them'; return []; }
      const made = [];
      for (let i = 0; i < ids.length - 1; i++) { const w = addWall(doc.value, ids[i], ids[i + 1]); if (w) made.push(w); }
      if (!made.length) { ui.message = 'Those curves already have a wall'; return []; }
      commit(made.length === 1 ? `Add ${made[0].name}` : `Add ${made.length} walls`);
      return made;
    },
    /** Weld the selected anchors into one, at their middle (two curves sharing a root, a tip or a fork point). */
    weldSelected() {
      if (sel.anchors.length < 2) { ui.message = 'Select two or more anchors to weld them'; return null; }
      const n = sel.anchors.length;
      const keep = weldAnchors(doc.value, sel.anchors);
      clearSelection();
      prune();
      if (keep) sel.anchors = [keep];
      commit(`Weld ${n} anchors`);
      return keep;
    },
    /** A guide from hits [{ curve, t }] (the viewport finds where a line drawn across the curves crosses them). */
    addGuide(hits) {
      const g = addGuide(doc.value, hits);
      if (!g) { ui.message = 'Draw the guide across at least two curves'; return null; }
      clearSelection();
      sel.guides = [g.id];
      commit(`Add ${g.name}`);
      return g;
    },
    /** Cut the selected curve at its selected anchor (or the curve the selected anchor is an inner anchor of). */
    splitAtAnchor() {
      const d = doc.value, a = sel.anchors[0];
      if (!a) { ui.message = 'Select an anchor in the middle of a curve to cut it there'; return null; }
      const c = d.curves.find((x) => (sel.curves.length ? sel.curves.includes(x.id) : true) && x.anchors.indexOf(a) > 0 && x.anchors.indexOf(a) < x.anchors.length - 1);
      if (!c) { ui.message = 'That anchor is at the end of its curve'; return null; }
      const n = splitCurve(d, c.id, a);
      if (!n) { ui.message = 'A curve with walls can’t be cut: remove its walls first'; return null; }
      clearSelection();
      sel.curves = [c.id, n.id];
      commit(`Cut ${c.name}`);
      return n;
    },
    /** Split the selected wall along its middle with a new curve. */
    splitSelectedWall(head) {
      const w = sel.walls[0];
      if (!w) { ui.message = 'Select a wall to split it'; return null; }
      const mid = wallMiddle(doc.value, w, head ? { head } : {});
      const r = mid && splitWall(doc.value, w, mid);
      if (!r) { ui.message = 'That wall can’t be split'; return null; }
      clearSelection();
      sel.curves = [r.curve.id];
      commit(`Split ${getWall(doc.value, w)?.name || 'wall'}`);
      return r;
    },
    /** Cut a wall in two along a line drawn on it (the Scissors tool): the line becomes the curve between the halves. */
    cutWallAlong(wallId, points) {
      if (points.length < 2) { ui.message = 'Draw the cut along the wall, from one end towards the other'; return null; }
      const r = splitWall(doc.value, wallId, points);
      if (!r) return null;
      clearSelection();
      sel.curves = [r.curve.id];
      commit(`Cut ${getWall(doc.value, wallId)?.name || 'wall'}`);
      return r;
    },
    /** A crown from the template fitted on the head (the viewport fits it): a new group with its curves. */
    addCrown(placed) {
      if (!placed) { ui.message = 'The crown couldn’t be fitted on the head'; return null; }
      const r = addCrown(doc.value, placed);
      clearSelection();
      sel.group = r.group.id;
      commit(`Add ${r.crown.name}`);
      return r;
    },
    // ---- flat locks and zip (phase 4b) ----
    /** The selected curve made a flat lock (Lock mode on an existing curve). */
    makeFlatLock() {
      const d = doc.value;
      if (sel.curves.length !== 1) { ui.message = 'Select one curve to make a flat lock of'; return null; }
      const r = addRibbon(d, sel.curves[0], { w: ui.lockWidth / 2, view: ui.view });
      if (!r) { ui.message = 'That curve is already a lock (walls, a profile or a flat lock)'; return null; }
      commit(`Add ${r.name}`);
      return r;
    },
    /** Width (m, both sides) and rotation (degrees) at anchors of a flat lock, live; all its anchors when none are given. */
    setRibbonAt(ribbonId, anchorIds, { width, rot } = {}) {
      const d = doc.value, r = getRibbon(d, ribbonId), c = r && getCurve(d, r.curve);
      if (!c) return;
      for (const a of anchorIds?.length ? anchorIds : c.anchors) {
        if (!c.anchors.includes(a)) continue;
        if (r.ends && a === c.anchors[0]) continue; // a branch's root width is the gap between its end anchors
        const v = r.k[a] || { w: ui.lockWidth / 2, r: 0 };
        r.k[a] = { w: width !== undefined ? Math.max(width / 2, 0) : v.w, r: rot !== undefined ? rot : v.r ?? 0 };
      }
      changed();
    },
    convertFlatLock(ribbonId) {
      const d = doc.value;
      const res = convertRibbon(d, ribbonId, sampleCurves(d));
      if (!res) return null;
      clearSelection();
      sel.walls = [res.wall.id];
      commit('Convert to curves and a wall');
      return res;
    },
    plainCurve(ribbonId) {
      const d = doc.value;
      d.ribbons = (d.ribbons || []).filter((r) => r.id !== ribbonId);
      commit('Plain curve');
    },
    /** How many curves would zip above and below the selected anchor. */
    zipCounts() {
      const d = doc.value;
      if (sel.anchors.length !== 1) return { up: 0, down: 0 };
      const parts = zipParts(d, sel.anchors[0], sampleCurves(d));
      return { up: parts.filter((p) => p.up).length, down: parts.filter((p) => !p.up).length };
    },
    /** Zip the curves through the selected anchor into one trunk, above ('up') or below ('down') it. */
    zip(side) {
      const d = doc.value;
      if (sel.anchors.length !== 1) { ui.message = 'Select the anchor the curves meet at'; return null; }
      const r = zipAt(d, sel.anchors[0], side, sampleCurves(d));
      if (!r) { ui.message = `Fewer than two curves run ${side === 'up' ? 'above' : 'below'} that anchor`; return null; }
      sel.curves = r.curves;
      commit(`Zip ${r.curves.length} curves`);
      return r;
    },

    // ---- profile locks and twist (phase 4a) ----
    /** A profile lock on the selected curve (one curve, without walls). */
    addProfile(profile = 'Quad') {
      const d = doc.value;
      if (sel.curves.length !== 1) { ui.message = 'Select one curve to sweep a profile along'; return null; }
      const id = sel.curves[0];
      if (tubeOfCurve(d, id)) { ui.message = 'That curve already has a profile'; return null; }
      const t = addTube(d, id, { profile, samples: sampleCurves(d) });
      if (!t) { ui.message = 'A curve with walls is already a lock: profiles go on a curve of their own'; return null; }
      commit(`Add ${t.name}`);
      return t;
    },
    addTwistTo(tubeId) {
      const tw = addTwist(doc.value, tubeId);
      if (tw) commit('Add twist');
      return tw;
    },
    addCurlTo(tubeId) { const c = addCurl(doc.value, tubeId); if (c) commit('Add curls'); return c; },
    addWaveTo(tubeId) { const w = addWave(doc.value, tubeId); if (w) commit('Add waves'); return w; },
    removeCurl(tubeId) { const t = getTube(doc.value, tubeId); if (t?.curl) { t.curl = null; commit('Remove curls'); } },
    removeWave(tubeId) { const t = getTube(doc.value, tubeId); if (t?.wave) { t.wave = null; commit('Remove waves'); } },
    /** Curl settings, live: radius and turns set all four places at once; `way` −1 winds it the other way round. */
    setCurl(tubeId, { radius, turns, way, phase, follow } = {}) {
      const t = getTube(doc.value, tubeId);
      if (!t?.curl) return;
      const c = t.curl;
      if (radius !== undefined) c.r = [radius, radius, radius, radius];
      const sign = way ?? Math.sign(c.d[0] || 1);
      if (turns !== undefined || way !== undefined) { const q = (turns ?? Math.abs(c.d.reduce((s, v) => s + v, 0))) / 4; c.d = [q, q, q, q].map((v) => sign * v); }
      if (phase !== undefined) c.phase = phase;
      if (follow !== undefined) c.follow = follow;
      changed();
    },
    setWave(tubeId, props) { const t = getTube(doc.value, tubeId); if (!t?.wave) return; Object.assign(t.wave, props); changed(); },
    removeTwist(tubeId) {
      const t = getTube(doc.value, tubeId);
      if (!t?.twist) return;
      t.twist = null;
      commit('Remove twist');
    },
    /** A preset for one of the profiles (k: 0 start, 1 middle, 2 end; null: all three); the others follow its count. */
    setProfilePreset(tubeId, name, k = null) {
      const t = getTube(doc.value, tubeId);
      if (!t) return;
      const fresh = profilesOf(name);
      if (k === null || fresh[0].length !== t.profs[0].length) t.profs = fresh; else t.profs[k] = fresh[k];
      commit(`Profile ${name}`);
    },
    /** Move point j of profile k, live (commitProps on release). */
    moveProfilePoint(tubeId, k, j, xy) {
      const t = getTube(doc.value, tubeId);
      if (!t) return;
      t.profs[k][j] = [Math.round(xy[0] * 1000) / 1000, Math.round(xy[1] * 1000) / 1000];
      changed();
    },
    copyProfile(tubeId, from, to) {
      const t = getTube(doc.value, tubeId);
      if (!t) return;
      t.profs[to] = t.profs[from].map((q) => [...q]);
      commit('Copy profile');
    },
    insertProfilePoint(tubeId, j) {
      const t = getTube(doc.value, tubeId);
      if (!t || t.profs[0].length >= 32) return;
      t.profs = insertProfilePoint(t.profs, j);
      commit('Add profile point');
    },
    removeProfilePoint(tubeId, j) {
      const t = getTube(doc.value, tubeId);
      if (!t || t.profs[0].length <= 3) return;
      t.profs = removeProfilePoint(t.profs, j);
      commit('Remove profile point');
    },
    /** One dab of the twist brush, live: weightOf(i) is how much sample i of the mask is under the brush (0…1). */
    paintTwist(tubeId, weightOf, opts) {
      const t = getTube(doc.value, tubeId);
      if (!t) return;
      if (!t.twist) addTwist(doc.value, tubeId);
      t.twist.mask = paintMask(t.twist.mask, weightOf, opts);
      changed();
    },
    /** Bake a mirrored group into real curves in a new group. */
    bakeMirror(groupId) {
      const m = bakeMirror(doc.value, groupId);
      if (!m) return null;
      sel.group = m.id;
      commit(`Make ${m.name}`);
      return m;
    },
    /** Change a group's conversion settings live; `name` makes it an undo step. */
    setConv(groupId, props, name = null) {
      const g = getGroup(doc.value, groupId);
      if (!g) return;
      g.conv = { ...(g.conv || {}), ...props };
      if (name) commit(name); else changed();
    },
    deleteSelected() {
      const ids = [...sel.anchors, ...sel.curves, ...sel.walls, ...sel.guides];
      if (!ids.length) return [];
      const gone = removeItems(doc.value, ids);
      clearSelection();
      prune();
      commit(gone.length === 1 ? 'Delete' : `Delete ${ids.length} items`);
      return gone;
    },
    /** Change settings of a curve, wall or group live; `name` makes it an undo step (a slider's release). */
    setProps(kind, id, props, name = null) {
      const d = doc.value;
      const it = kind === 'curve' ? getCurve(d, id) : kind === 'wall' ? getWall(d, id) : kind === 'guide' ? getGuide(d, id) : kind === 'tube' ? getTube(d, id) : kind === 'ribbon' ? getRibbon(d, id) : getGroup(d, id);
      if (!it) return;
      Object.assign(it, props);
      if (name) commit(name); else changed();
    },
    commitProps(name) { commit(name); },
    newGroup() {
      const g = addGroup(doc.value);
      sel.group = g.id;
      commit(`Add ${g.name}`);
      return g;
    },
    /** Move the selected curves (with their walls) into a group. */
    moveToGroup(groupId) {
      const d = doc.value;
      const curves = new Set(sel.curves);
      for (const c of d.curves) if (curves.has(c.id)) c.group = groupId;
      for (const w of d.walls) if (curves.has(w.a) || curves.has(w.b)) w.group = getCurve(d, w.a).group;
      for (const u of d.tubes || []) if (curves.has(u.curve)) u.group = groupId;
      for (const r of d.ribbons || []) if (curves.has(r.curve)) r.group = groupId;
      commit(`Move to ${getGroup(d, groupId)?.name}`);
    },

    // ---- undo ----
    undo() {
      if (ui.drawing) api.finishDrawing();
      const d = history.undo();
      if (!d) return false;
      doc.value = d;
      prune();
      save();
      changed();
      return true;
    },
    redo() {
      const d = history.redo();
      if (!d) return false;
      doc.value = d;
      prune();
      save();
      changed();
      return true;
    },

    // ---- files ----
    /** The text of the document as saved. */
    saveText() { if (ui.drawing) api.finishDrawing(); return serializeDocument(doc.value); },
    /** Open a document from text; the current one is replaced and the undo list starts over. → { ok, errors } */
    open(text) {
      const r = parseDocument(text);
      if (!r.ok) { ui.message = `Not a hair document: ${r.errors[0]?.path} ${r.errors[0]?.message}`.trim(); return r; }
      doc.value = r.document;
      ui.drawing = null;
      clearSelection();
      sel.group = null;
      history.reset(doc.value);
      save();
      changed();
      return r;
    },
    /** Start a new, empty document (an undo step, so it can be taken back). */
    /** A new document blocked out: Fringe, Sides and Back groups and the crown (`placed`, fitted by the viewport). */
    blockOut(placed) {
      doc.value = fillDefaults(blockOutDocument(placed));
      ui.drawing = null;
      clearSelection();
      sel.group = doc.value.groups[0].id;
      commit('Block out');
      if (!placed) ui.message = 'The crown couldn’t be fitted: add it with Crown';
    },
    /** A new document from a stored one (a sample): the undo list keeps the step. */
    openAsNew(text, name = 'Open sample') {
      const r = parseDocument(text);
      if (!r.ok) { ui.message = `Not a hair document: ${r.errors[0]?.path || ''} ${r.errors[0]?.message || ''}`.trim(); return false; }
      doc.value = r.document;
      ui.drawing = null;
      clearSelection();
      commit(name);
      return true;
    },
    clearAll() {
      doc.value = fillDefaults(newDocument());
      ui.drawing = null;
      clearSelection();
      sel.group = null;
      commit('New document');
    },
  };
  changed();
  return api;
}

function restore(storage, key = AUTOSAVE_KEY) {
  try {
    const text = storage?.getItem(key);
    if (!text) return null;
    const r = parseDocument(text);
    return r.ok ? r.document : null;
  } catch { return null; }
}
