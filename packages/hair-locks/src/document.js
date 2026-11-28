// The editable source of the hair: a small JSON document. FORMAT.md describes it.
//
// Documents may come from strangers, so the validator is strict: unknown keys, wrong types, values
// out of range and anything over the size limits are refused, and nothing is built from a document
// that did not pass.

import { PROFILES } from './stroke.js';
import { WALL_DEFAULTS } from './lock.js';

export const FORMAT = 'vrmxa-hair-locks';
export const VERSION = 1;

/** The middle of the base model's head, in the head bone's own space (measured on spec.vrm). */
export const DEFAULT_HEAD_CENTER = Object.freeze([0, 0.09, 0]);

export const LIMITS = Object.freeze({
  maxBytes: 1048576,         // size of the JSON text
  maxGroups: 32,
  maxLocksPerGroup: 128,
  maxStrokesPerGroup: 512,
  maxPieces: 1024,           // locks plus strokes in the whole document
  maxCurvesPerLock: 8,
  maxAnchorsPerCurve: 24,
  maxAnchorsPerLock: 96,
  maxAnchors: 16384,         // whole document
  maxColumns: 8,             // across one wall
  maxRingColumns: 48,        // across all walls of one lock
  maxProfilePoints: 16,
  maxIdLength: 40,
  maxNameLength: 60,
  maxCoordinate: 2,          // metres from the head bone, any axis
  minAnchorGap: 0.0001,      // metres between neighbouring anchors of a curve
  maxVertices: 400000,       // estimated size of the finished hair
  maxJoints: 1024,           // bones in the finished hair; pieces past this are fixed to the head
  maxErrors: 32,             // the validator stops reporting after this many
});

const RANGES = Object.freeze({
  spacing: [0.002, 0.05], bend: [5, 90], follow: [0, 1],
  taperStart: [0, 1], taperTip: [0, 1],
  columns: [1, LIMITS.maxColumns], bulge: [-0.5, 0.5],
  width: [0.001, 0.1], thickness: [0, 0.05], twist: [-4, 4], twistStart: [0, 1], lift: [-0.02, 0.05], profileMiddle: [0, 1],
  stiffness: [0, 4], gravityPower: [0, 2], dragForce: [0, 1], hitRadius: [0, 0.1], joints: [0, 6], hold: [0, 0.9],
  shareSize: [2, 12], shareReach: [0.005, 0.2],
});
export { RANGES };

const ID = /^[A-Za-z0-9_.-]+$/;
const MODULE_VERSION_TEXT = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

export class HairDocumentError extends Error {
  constructor(errors) {
    super(`hair document refused: ${errors.slice(0, 3).map((e) => `${e.path || '(document)'}: ${e.message}`).join('; ')}${errors.length > 3 ? ` (and ${errors.length - 3} more)` : ''}`);
    this.name = 'HairDocumentError';
    this.errors = errors;
  }
}

export const emptyDocument = () => ({ format: FORMAT, version: VERSION, groups: [] });

const isObject = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
// A list of exactly `n` numbers that all pass `test`. Checked slot by slot: Array.every skips
// missing slots, so a list with a hole in it would otherwise pass.
const numbers = (v, n, test = isNumber) => {
  if (!Array.isArray(v) || v.length !== n) return false;
  for (let i = 0; i < n; i++) if (!test(v[i])) return false;
  return true;
};

class Checker {
  constructor() { this.errors = []; this.full = false; }
  fail(path, message) {
    if (this.errors.length < LIMITS.maxErrors) this.errors.push({ path, message });
    else this.full = true;
    return false;
  }
  object(v, path, allowed, required = []) {
    if (!isObject(v)) return this.fail(path, 'must be an object');
    let ok = true;
    for (const k of Object.keys(v)) if (!allowed.includes(k)) ok = this.fail(`${path}.${k}`, 'unknown key');
    for (const k of required) if (!(k in v)) ok = this.fail(`${path}.${k}`, 'is required');
    return ok;
  }
  number(v, path, [lo, hi]) {
    if (!isNumber(v)) return this.fail(path, 'must be a finite number');
    if (v < lo || v > hi) return this.fail(path, `must be between ${lo} and ${hi}`);
    return true;
  }
  integer(v, path, range) {
    if (!Number.isInteger(v)) return this.fail(path, 'must be a whole number');
    return this.number(v, path, range);
  }
  boolean(v, path) { return typeof v === 'boolean' || this.fail(path, 'must be true or false'); }
  oneOf(v, path, options) { return options.includes(v) || this.fail(path, `must be one of ${options.join(', ')}`); }
  array(v, path, min, max) {
    if (!Array.isArray(v)) return this.fail(path, 'must be a list');
    if (v.length < min) return this.fail(path, `needs at least ${min} entries`);
    if (v.length > max) return this.fail(path, `has ${v.length} entries; the limit is ${max}`);
    for (let i = 0; i < v.length; i++) if (!(i in v)) return this.fail(`${path}[${i}]`, 'is missing');
    return true;
  }
  point(v, path) {
    if (!numbers(v, 3)) return this.fail(path, 'must be [x, y, z] with finite numbers');
    if (v.some((c) => Math.abs(c) > LIMITS.maxCoordinate)) return this.fail(path, `is more than ${LIMITS.maxCoordinate} m from the head bone`);
    return true;
  }
  id(v, path, seen) {
    if (typeof v !== 'string' || v.length < 1 || v.length > LIMITS.maxIdLength || !ID.test(v)) {
      return this.fail(path, `must be 1 to ${LIMITS.maxIdLength} characters from A-Z a-z 0-9 _ . -`);
    }
    if (seen.has(v)) return this.fail(path, `"${v}" is used twice`);
    seen.add(v);
    return true;
  }
  color(v, path) {
    if (!numbers(v, 3, (c) => isNumber(c) && c >= 0 && c <= 1)) return this.fail(path, 'must be [r, g, b] with values 0 to 1');
    return true;
  }
}

function checkTaper(c, v, path) {
  if (!c.object(v, path, ['start', 'tip'])) return;
  if ('start' in v) c.number(v.start, `${path}.start`, RANGES.taperStart);
  if ('tip' in v) c.number(v.tip, `${path}.tip`, RANGES.taperTip);
}

function checkSpring(c, v, path, stroke = false) {
  // `shared` is for strokes only: a lock always has its own chain
  if (!c.object(v, path, ['stiffness', 'gravityPower', 'gravityDir', 'dragForce', 'hitRadius', 'joints', 'hold', ...(stroke ? ['shared'] : [])])) return;
  if ('shared' in v) c.boolean(v.shared, `${path}.shared`);
  for (const k of ['stiffness', 'gravityPower', 'dragForce']) if (k in v) c.number(v[k], `${path}.${k}`, RANGES[k]);
  if ('hold' in v && v.hold !== null) c.number(v.hold, `${path}.hold`, RANGES.hold);
  if ('hitRadius' in v && v.hitRadius !== null) c.number(v.hitRadius, `${path}.hitRadius`, RANGES.hitRadius);
  if ('joints' in v && v.joints !== null) c.integer(v.joints, `${path}.joints`, RANGES.joints);
  if ('gravityDir' in v) {
    const g = v.gravityDir;
    if (!numbers(g, 3, (x) => isNumber(x) && Math.abs(x) <= 1) || Math.hypot(...g) < 1e-6) {
      c.fail(`${path}.gravityDir`, 'must be a direction [x, y, z] with values -1 to 1, not all zero');
    }
  }
}

function checkProfileShape(c, v, path) {
  if (typeof v === 'string') return c.oneOf(v, path, Object.keys(PROFILES)) ? PROFILES[v].closed : null;
  if (!c.object(v, path, ['points', 'closed'], ['points', 'closed'])) return null;
  let ok = c.boolean(v.closed, `${path}.closed`);
  if (!c.array(v.points, `${path}.points`, v.closed === true ? 3 : 2, LIMITS.maxProfilePoints)) return null;
  v.points.forEach((p, i) => {
    if (!numbers(p, 2, (x) => isNumber(x) && Math.abs(x) <= 1)) ok = c.fail(`${path}.points[${i}]`, 'must be [x, y] with values -1 to 1');
  });
  if (ok) {
    const n = v.points.length;
    for (let i = 0; i < (v.closed ? n : n - 1); i++) {
      const a = v.points[i], b = v.points[(i + 1) % n];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4) { ok = c.fail(`${path}.points[${i}]`, 'coincides with the next point'); break; }
    }
  }
  return ok ? v.closed : null;
}

function checkProfile(c, v, path) {
  if (typeof v === 'string' || (isObject(v) && 'points' in v)) return checkProfileShape(c, v, path);
  if (!c.object(v, path, ['start', 'middle', 'end'], ['start'])) return null;
  const kinds = ['start', 'middle', 'end'].filter((k) => k in v).map((k) => checkProfileShape(c, v[k], `${path}.${k}`));
  if (kinds.some((k) => k === null)) return null;
  if (kinds.some((k) => k !== kinds[0])) { c.fail(path, 'start, middle and end must all be open or all closed'); return null; }
  return kinds[0];
}

function profilePointCount(v) {
  const count = (p) => (typeof p === 'string' ? PROFILES[p]?.points.length || 0 : p?.points?.length || 0);
  if (typeof v === 'string' || (isObject(v) && 'points' in v)) return count(v);
  return Math.max(count(v?.start), count(v?.middle), count(v?.end));
}

function checkCommonSettings(c, s, path, stroke = false) {
  if ('spacing' in s) c.number(s.spacing, `${path}.spacing`, RANGES.spacing);
  if ('bend' in s) c.number(s.bend, `${path}.bend`, RANGES.bend);
  if ('follow' in s) c.number(s.follow, `${path}.follow`, RANGES.follow);
  if ('taper' in s) checkTaper(c, s.taper, `${path}.taper`);
  if ('root' in s) c.oneOf(s.root, `${path}.root`, ['open', 'cap']);
  if ('tip' in s) c.oneOf(s.tip, `${path}.tip`, ['open', 'cap', 'point']);
  if ('spring' in s) checkSpring(c, s.spring, `${path}.spring`, stroke);
}

// polyline length and total turn through a list of points: a cheap stand-in for the curve
function roughSize(points, spacing, bend) {
  let len = 0, turn = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    len += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (i > 1) {
      const p = points[i - 2];
      const u = [a[0] - p[0], a[1] - p[1], a[2] - p[2]], w = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const lu = Math.hypot(...u), lw = Math.hypot(...w);
      if (lu > 0 && lw > 0) turn += Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (lu * lw))));
    }
  }
  return Math.min(256, Math.ceil((1.3 * len) / spacing + (turn * 180) / Math.PI / bend) + 2);
}

function checkCurvePoints(c, pts, path) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < LIMITS.minAnchorGap) {
      c.fail(`${path}[${i}]`, 'is on top of the anchor before it');
      return false;
    }
  }
  return true;
}

function checkCorners(c, v, path, anchorCount) {
  if (!c.array(v, path, 0, LIMITS.maxAnchorsPerCurve)) return;
  const seen = new Set();
  v.forEach((k, i) => {
    if (!Number.isInteger(k) || k < 1 || k > anchorCount - 2) c.fail(`${path}[${i}]`, 'must be the position of an inner anchor of the curve');
    else if (seen.has(k)) c.fail(`${path}[${i}]`, 'is listed twice');
    seen.add(k);
  });
}

function checkStroke(c, s, path, ids, budget) {
  if (!c.object(s, path, ['id', 'anchors', 'corners', 'settings', 'mirror'], ['id', 'anchors'])) return;
  c.id(s.id, `${path}.id`, ids);
  if ('mirror' in s) c.boolean(s.mirror, `${path}.mirror`);
  let pointsOk = c.array(s.anchors, `${path}.anchors`, 2, LIMITS.maxAnchorsPerCurve);
  if (pointsOk) {
    s.anchors.forEach((p, i) => { if (!c.point(p, `${path}.anchors[${i}]`)) pointsOk = false; });
    if (pointsOk) pointsOk = checkCurvePoints(c, s.anchors, `${path}.anchors`);
    if ('corners' in s) checkCorners(c, s.corners, `${path}.corners`, s.anchors.length);
    budget.anchors += s.anchors.length;
  }
  const st = s.settings;
  let ring = 3;
  if (st !== undefined) {
    const keys = ['width', 'thickness', 'twist', 'twistStart', 'lift', 'profile', 'profileMiddle', 'taper', 'tip', 'root', 'spacing', 'bend', 'follow', 'spring'];
    if (c.object(st, `${path}.settings`, keys)) {
      for (const k of ['width', 'thickness', 'twist', 'twistStart', 'lift', 'profileMiddle']) if (k in st) c.number(st[k], `${path}.settings.${k}`, RANGES[k]);
      checkCommonSettings(c, st, `${path}.settings`, true);
      if ('profile' in st && checkProfile(c, st.profile, `${path}.settings.profile`) !== null) ring = profilePointCount(st.profile) + 1;
    }
  }
  if (pointsOk) {
    const spacing = isNumber(st?.spacing) ? Math.max(RANGES.spacing[0], st.spacing) : 0.012;
    const bend = isNumber(st?.bend) ? Math.max(RANGES.bend[0], st.bend) : 18;
    budget.vertices += roughSize(s.anchors, spacing, bend) * ring * (s.mirror === true ? 2 : 1);
  }
}

function checkLock(c, l, path, ids, budget) {
  if (!c.object(l, path, ['id', 'anchors', 'curves', 'closed', 'walls', 'settings', 'mirror'], ['id', 'anchors', 'curves'])) return;
  c.id(l.id, `${path}.id`, ids);
  if ('mirror' in l) c.boolean(l.mirror, `${path}.mirror`);
  if ('closed' in l) c.boolean(l.closed, `${path}.closed`);
  let ok = c.array(l.anchors, `${path}.anchors`, 2, LIMITS.maxAnchorsPerLock);
  if (ok) {
    l.anchors.forEach((p, i) => { if (!c.point(p, `${path}.anchors[${i}]`)) ok = false; });
    budget.anchors += l.anchors.length;
  }
  let curvesOk = c.array(l.curves, `${path}.curves`, 2, LIMITS.maxCurvesPerLock);
  if (curvesOk) {
    l.curves.forEach((curve, k) => {
      const cp = `${path}.curves[${k}]`;
      if (!c.object(curve, cp, ['anchors', 'corners'], ['anchors'])) { curvesOk = false; return; }
      if (!c.array(curve.anchors, `${cp}.anchors`, 2, LIMITS.maxAnchorsPerCurve)) { curvesOk = false; return; }
      let refsOk = true;
      curve.anchors.forEach((i, n) => {
        if (!Number.isInteger(i) || i < 0 || !Array.isArray(l.anchors) || i >= l.anchors.length) refsOk = c.fail(`${cp}.anchors[${n}]`, "must be the position of an anchor in the lock's list");
      });
      if (!refsOk) { curvesOk = false; return; }
      if (ok && !checkCurvePoints(c, curve.anchors.map((i) => l.anchors[i]), `${cp}.anchors`)) curvesOk = false;
      if ('corners' in curve) checkCorners(c, curve.corners, `${cp}.corners`, curve.anchors.length);
    });
  }
  const closed = l.closed === true;
  const curveCount = Array.isArray(l.curves) ? l.curves.length : 0;
  const wallCount = closed ? curveCount : curveCount - 1;
  const lens = closed && curveCount === 2;
  let ring = 1;
  const wallOf = (w) => ({ ...WALL_DEFAULTS, ...(Array.isArray(l.walls) && isObject(l.walls[w]) ? l.walls[w] : {}) });
  if ('walls' in l) {
    if (!c.array(l.walls, `${path}.walls`, 0, LIMITS.maxCurvesPerLock)) { /* reported */ }
    else if (curvesOk && l.walls.length !== wallCount) c.fail(`${path}.walls`, `must have ${wallCount} entries, one per wall`);
    else l.walls.forEach((w, i) => {
      const wp = `${path}.walls[${i}]`;
      if (!c.object(w, wp, ['columns', 'bulge'])) return;
      if ('columns' in w) c.integer(w.columns, `${wp}.columns`, RANGES.columns);
      if ('bulge' in w) c.number(w.bulge, `${wp}.bulge`, RANGES.bulge);
    });
  }
  if (curvesOk) {
    for (let w = 0; w < wallCount; w++) {
      const wall = wallOf(w);
      ring += isNumber(wall.columns) ? wall.columns : WALL_DEFAULTS.columns;
      if (lens && (!(wall.bulge >= 0.02) || !(wall.columns >= 2))) {
        c.fail(`${path}.walls[${w}]`, 'a closed lock of two curves needs bulge of at least 0.02 and at least 2 columns on both walls');
      }
    }
    if (ring - 1 > LIMITS.maxRingColumns) c.fail(`${path}.walls`, `has ${ring - 1} columns in all; the limit is ${LIMITS.maxRingColumns}`);
  }
  const st = l.settings;
  if (st !== undefined) {
    const keys = ['spacing', 'bend', 'taper', 'merge', 'root', 'tip', 'follow', 'spring'];
    if (c.object(st, `${path}.settings`, keys)) {
      checkCommonSettings(c, st, `${path}.settings`);
      if ('merge' in st) c.boolean(st.merge, `${path}.settings.merge`);
    }
  }
  if (ok && curvesOk) {
    const spacing = isNumber(st?.spacing) ? Math.max(RANGES.spacing[0], st.spacing) : 0.012;
    const bend = isNumber(st?.bend) ? Math.max(RANGES.bend[0], st.bend) : 18;
    const rows = Math.max(...l.curves.map((curve) => roughSize(curve.anchors.map((i) => l.anchors[i]), spacing, bend)));
    budget.vertices += rows * ring * (l.mirror === true ? 2 : 1);
  }
}

/**
 * Check a parsed document. Never throws, whatever it is given.
 * @returns {{ok: boolean, errors: {path: string, message: string}[]}}
 */
export function validateDocument(doc) {
  const c = new Checker();
  try {
    if (c.object(doc, '', ['format', 'version', 'moduleVersion', 'headCenter', 'groups'], ['format', 'version', 'groups'])) {
      if (doc.format !== FORMAT) c.fail('.format', `must be "${FORMAT}"`);
      if (doc.version !== VERSION) c.fail('.version', `must be ${VERSION}; this code reads no other version`);
      // which module version wrote the document: a note for the app; building does not read it
      if ('moduleVersion' in doc && (typeof doc.moduleVersion !== 'string' || !MODULE_VERSION_TEXT.test(doc.moduleVersion))) c.fail('.moduleVersion', 'must be text like "1.2.3"');
      if ('headCenter' in doc && c.point(doc.headCenter, '.headCenter') && doc.headCenter[0] !== 0) c.fail('.headCenter', 'must lie on the centre plane (x = 0)');
      const groupIds = new Set(), pieceIds = new Set();
      const budget = { anchors: 0, vertices: 0, pieces: 0 };
      if (c.array(doc.groups, '.groups', 0, LIMITS.maxGroups)) {
        doc.groups.forEach((g, gi) => {
          const gp = `.groups[${gi}]`;
          if (c.full || !c.object(g, gp, ['id', 'name', 'color', 'strokeChains', 'locks', 'strokes'], ['id'])) return;
          if ('strokeChains' in g && c.object(g.strokeChains, `${gp}.strokeChains`, ['mode', 'size', 'reach'])) {
            const sc = g.strokeChains;
            if ('mode' in sc) c.oneOf(sc.mode, `${gp}.strokeChains.mode`, ['shared', 'each']);
            if ('size' in sc) c.integer(sc.size, `${gp}.strokeChains.size`, RANGES.shareSize);
            if ('reach' in sc) c.number(sc.reach, `${gp}.strokeChains.reach`, RANGES.shareReach);
          }
          c.id(g.id, `${gp}.id`, groupIds);
          if ('name' in g && (typeof g.name !== 'string' || g.name.length > LIMITS.maxNameLength)) c.fail(`${gp}.name`, `must be text of at most ${LIMITS.maxNameLength} characters`);
          if ('color' in g && c.object(g.color, `${gp}.color`, ['root', 'tip'], ['root'])) {
            c.color(g.color.root, `${gp}.color.root`);
            if ('tip' in g.color) c.color(g.color.tip, `${gp}.color.tip`);
          }
          if ('locks' in g && c.array(g.locks, `${gp}.locks`, 0, LIMITS.maxLocksPerGroup)) {
            budget.pieces += g.locks.length;
            g.locks.forEach((l, i) => { if (!c.full) checkLock(c, l, `${gp}.locks[${i}]`, pieceIds, budget); });
          }
          if ('strokes' in g && c.array(g.strokes, `${gp}.strokes`, 0, LIMITS.maxStrokesPerGroup)) {
            budget.pieces += g.strokes.length;
            g.strokes.forEach((s, i) => { if (!c.full) checkStroke(c, s, `${gp}.strokes[${i}]`, pieceIds, budget); });
          }
        });
      }
      if (budget.pieces > LIMITS.maxPieces) c.fail('.groups', `has ${budget.pieces} locks and strokes; the limit is ${LIMITS.maxPieces}`);
      if (budget.anchors > LIMITS.maxAnchors) c.fail('.groups', `has ${budget.anchors} anchors; the limit is ${LIMITS.maxAnchors}`);
      if (budget.vertices > LIMITS.maxVertices) c.fail('.groups', `would make about ${budget.vertices} vertices; the limit is ${LIMITS.maxVertices}`);
    }
  } catch (e) {
    // a getter that throws, a proxy, or anything else hostile: refuse rather than crash
    c.fail('', `could not be read (${e && e.message ? String(e.message).slice(0, 80) : 'error'})`);
  }
  return { ok: c.errors.length === 0, errors: c.errors };
}

/**
 * Parse and check JSON text. Oversized text is refused before it is parsed.
 * @returns {{ok: boolean, document?: object, errors: {path: string, message: string}[]}}
 */
export function parseDocument(text) {
  if (typeof text !== 'string') return { ok: false, errors: [{ path: '', message: 'must be JSON text' }] };
  if (text.length > LIMITS.maxBytes) return { ok: false, errors: [{ path: '', message: `is ${text.length} characters long; the limit is ${LIMITS.maxBytes}` }] };
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { ok: false, errors: [{ path: '', message: 'is not valid JSON' }] }; }
  const result = validateDocument(doc);
  return result.ok ? { ok: true, document: doc, errors: [] } : result;
}

/** Throw a HairDocumentError unless the document is valid. */
export function assertDocument(doc) {
  const { ok, errors } = validateDocument(doc);
  if (!ok) throw new HairDocumentError(errors);
  return doc;
}
