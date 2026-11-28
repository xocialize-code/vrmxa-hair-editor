// Hair locks: curves and strokes to finished, rigged hair geometry. No three.js here.
// The three.js adapter is ./three-adapter.js (import it as '@xocialize/hair-locks/three').

export * as vec from './math/vec.js';
export { buildCurve, resampleCurve, polylineLength, SAMPLES_PER_SPAN } from './math/spline.js';
export { fitAnchors, thinPolyline, FIT_DEFAULTS } from './math/fit.js';
export { transportFrames, firstNormal } from './math/frames.js';
export { placeRows, stationCount, ROW_DEFAULTS } from './rows.js';
export { meshSections, arcPoint, arcLength } from './surface.js';
export { buildStroke, resolveProfiles, resampleProfile, taperScale, PROFILES, STROKE_DEFAULTS } from './stroke.js';
export { buildLock, LOCK_DEFAULTS, WALL_DEFAULTS } from './lock.js';
export { rigPiece, rigShared, planChain, chainWeights, heldLength, SPRING_DEFAULTS, RIG_LIMITS } from './rig.js';
export { groupTogether, lineGap, SHARE_DEFAULTS } from './share.js';
export { mirrorMesh, mirrorRig, joinWithMirror, snapAnchors, liesOnPlane, onPlane, mirrorPoint, PLANE_SNAP } from './mirror.js';
export {
  validateDocument, parseDocument, assertDocument, emptyDocument, HairDocumentError,
  FORMAT, VERSION, LIMITS, RANGES, DEFAULT_HEAD_CENTER,
} from './document.js';
export { fillDefaults } from './defaults.js';
export { MODULE_VERSION } from './version.js';
export { createHairBuilder, buildHair } from './build.js';
export { writeHairGlb, colorAtlas, encodePng, HEAD_BONE_NAME, DEFAULT_COLOR } from './glb.js';
export { headOf } from './body.js';
