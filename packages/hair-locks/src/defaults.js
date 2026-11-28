// A document with every default written out, for storing.
//
// A field left out of a document falls on this module's default, so a bare document changes its
// meaning when a default changes. A document that went through fillDefaults does not: it says
// everything itself, and it names the module version that wrote it.
//
// Two kinds of unset value, treated differently:
//   plain defaults   a value from a table (stiffness 0.6, 3 columns): written out here.
//   automatic values `null` for a spring's hitRadius, joints and hold: a rule that looks at the
//                    finished piece. They stay null, so the hair keeps adapting when it is edited.
//                    The rule belongs to the module version, which is why that is written too.

import { assertDocument, DEFAULT_HEAD_CENTER, FORMAT, VERSION } from './document.js';
import { LOCK_DEFAULTS, WALL_DEFAULTS } from './lock.js';
import { STROKE_DEFAULTS } from './stroke.js';
import { SPRING_DEFAULTS } from './rig.js';
import { SHARE_DEFAULTS } from './share.js';
import { DEFAULT_COLOR } from './glb.js';
import { MODULE_VERSION } from './version.js';

const copy = (v) => JSON.parse(JSON.stringify(v));

function fillSpring(spring = {}, stroke = false) {
  const s = { ...SPRING_DEFAULTS, ...spring };
  const out = {
    stiffness: s.stiffness, gravityPower: s.gravityPower, gravityDir: [...s.gravityDir], dragForce: s.dragForce,
    hitRadius: s.hitRadius ?? null, joints: s.joints ?? null, hold: s.hold ?? null,
  };
  // any spring default added later is carried too
  for (const k of Object.keys(SPRING_DEFAULTS)) if (!(k in out)) out[k] = copy(s[k]);
  if (stroke) out.shared = spring.shared !== false;
  return out;
}

const fillTaper = (defaults, taper = {}) => ({ ...defaults, ...taper });

// A profile keeps its form. Of start / middle / end, a missing end is the start; a missing middle
// means "no middle", which is not a default, so it stays out.
function fillProfile(profile) {
  if (typeof profile === 'string' || Array.isArray(profile?.points)) return copy(profile);
  const out = { start: copy(profile.start) };
  if (profile.middle !== undefined) out.middle = copy(profile.middle);
  out.end = copy(profile.end ?? profile.start);
  return out;
}

function fillLock(lock) {
  const closed = lock.closed === true;
  const wallCount = closed ? lock.curves.length : lock.curves.length - 1;
  const st = lock.settings || {};
  return {
    id: lock.id,
    anchors: copy(lock.anchors),
    curves: lock.curves.map((c) => ({ anchors: [...c.anchors], corners: [...(c.corners || [])] })),
    closed,
    walls: Array.from({ length: wallCount }, (_, w) => ({ ...WALL_DEFAULTS, ...(lock.walls?.[w] || {}) })),
    settings: { ...LOCK_DEFAULTS, ...st, taper: fillTaper(LOCK_DEFAULTS.taper, st.taper), spring: fillSpring(st.spring) },
    mirror: lock.mirror === true,
  };
}

function fillStroke(stroke) {
  const st = stroke.settings || {};
  return {
    id: stroke.id,
    anchors: copy(stroke.anchors),
    corners: [...(stroke.corners || [])],
    settings: {
      ...STROKE_DEFAULTS, ...st,
      profile: fillProfile(st.profile ?? STROKE_DEFAULTS.profile),
      taper: fillTaper(STROKE_DEFAULTS.taper, st.taper),
      spring: fillSpring(st.spring, true),
    },
    mirror: stroke.mirror === true,
  };
}

function fillGroup(group) {
  const color = group.color || DEFAULT_COLOR;
  return {
    id: group.id,
    name: group.name || group.id,
    color: { root: [...color.root], tip: [...(color.tip || color.root)] },
    strokeChains: { ...SHARE_DEFAULTS, ...(group.strokeChains || {}) },
    locks: (group.locks || []).map(fillLock),
    strokes: (group.strokes || []).map(fillStroke),
  };
}

/**
 * A copy of the document with every plain default written out and `moduleVersion` set to this
 * module's version. Store this one. The hair built from it is the hair built from the original.
 * Automatic values (a spring's `hitRadius`, `joints` and `hold` when not set) are written as null.
 * The document given is checked first and is not changed.
 * @throws {HairDocumentError} if the document is not valid
 */
export function fillDefaults(doc) {
  assertDocument(doc);
  return {
    format: FORMAT,
    version: VERSION,
    moduleVersion: MODULE_VERSION,
    headCenter: [...(doc.headCenter || DEFAULT_HEAD_CENTER)],
    groups: doc.groups.map(fillGroup),
  };
}
