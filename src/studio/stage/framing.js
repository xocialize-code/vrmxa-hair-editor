// Framing maths for the stage, with no three.js and no GPU, so it can be unit-tested.
//
// The design pictures were rendered with an 18° camera and then placed on the stage at a set
// height and bottom (in parts of the stage's height). A framing here says the same thing about the
// real model: "this much of the model, centred here, fills this part of the stage". From that and
// the camera's field of view we get where the camera looks and how far away it stands, so the real
// stage puts the figure where the static page put the picture.

export const STAGE_FOV = 18;

/**
 * Framings, one per way a screen shows the model. Values come from the static pages' figure boxes.
 *   anchor       'box' (the whole model's bounding box), 'head' (the head bone), or 'eyeLeft' / 'eyeRight' (the
 *                centre of that eye's iris, the character's own left or right)
 *   worldHeight  how much of the model, in metres, the framed part is ('box': a factor of its height)
 *   offset       metres above the anchor for the centre of the framed part
 *   height       the part of the stage's height it fills
 *   bottom       where its lower edge sits, from the stage's bottom, in parts of the stage's height
 */
export const FRAMINGS = {
  body: { anchor: 'box', worldHeight: 1.06, offset: 0, height: 0.86, bottom: 0.07 },
  face: { anchor: 'head', worldHeight: 0.36, offset: 0.055, height: 0.84, bottom: 0.02 },
  eyes: { anchor: 'head', worldHeight: 0.36, offset: 0.055, height: 1.5, bottom: -0.38 },
  // one eye, close, for the eye editors' preview (PRD EYE-15): the character's own left or right eye, centred
  'eye-left': { anchor: 'eyeLeft', worldHeight: 0.07, offset: 0, height: 0.8, bottom: 0.1 },
  'eye-right': { anchor: 'eyeRight', worldHeight: 0.07, offset: 0, height: 0.8, bottom: 0.1 },
  mouth: { anchor: 'head', worldHeight: 0.36, offset: 0.055, height: 1.85, bottom: -0.18 },
  hair: { anchor: 'head', worldHeight: 0.36, offset: 0.055, height: 1.08, bottom: -0.07 },
  bust: { anchor: 'head', worldHeight: 0.62, offset: -0.03, height: 0.92, bottom: 0 },
  'bust-close': { anchor: 'head', worldHeight: 0.62, offset: -0.03, height: 1.5, bottom: -0.45 },
  // the small frames on the states board: the body seen close, from the waist up or the head
  'board-back': { anchor: 'box', worldHeight: 1.06, offset: 0, height: 2.12, bottom: -0.92 },
  'board-bust': { anchor: 'box', worldHeight: 1.06, offset: 0, height: 3.0, bottom: -1.92 },
};

/** The direction from the model towards the camera for each view (VRM 1.0 faces +Z). */
export const VIEWS = {
  front: [0, 0, 1],
  side: [1, 0, 0],
  back: [0, 0, -1],
};

export function viewDirection(view = 'front') {
  return (VIEWS[view] || VIEWS.front).slice();
}

/**
 * Where to aim and how far to stand.
 * @param {{ centerY: number, worldHeight: number, height: number, bottom: number, fov?: number }} p
 * @returns {{ targetY: number, distance: number, visibleHeight: number }}
 */
export function placeFraming({ centerY, worldHeight, height, bottom, fov = STAGE_FOV }) {
  if (!(worldHeight > 0) || !(height > 0)) throw new Error('worldHeight and height must be above 0');
  const visibleHeight = worldHeight / height; // metres from the stage's top to its bottom, at the model
  const centreOnStage = bottom + height / 2; // 0 is the bottom edge, 1 the top
  const targetY = centerY - (centreOnStage - 0.5) * visibleHeight;
  const distance = visibleHeight / 2 / Math.tan(((fov * Math.PI) / 180) / 2);
  return { targetY, distance, visibleHeight };
}

/**
 * The camera for a model and a framing.
 * @param {{ box: { min: number[], max: number[] }, head?: number[] | null, eyes?: { left: number[], right: number[] } | null }} model
 *   bounding box, head position and the eyes' centres, in metres
 * @param {string | object} framing  a key of FRAMINGS, or a framing object
 * @param {string} view  'front' | 'side' | 'back'
 * @returns {{ target: number[], position: number[], distance: number }}
 */
export function cameraFor(model, framing = 'body', view = 'front', fov = STAGE_FOV) {
  let f = typeof framing === 'string' ? FRAMINGS[framing] || FRAMINGS.body : framing;
  const eye = f.anchor === 'eyeLeft' ? model.eyes?.left : f.anchor === 'eyeRight' ? model.eyes?.right : null;
  if ((f.anchor === 'eyeLeft' || f.anchor === 'eyeRight') && !eye) f = FRAMINGS.face; // eyes not found: the face
  if (f.anchor === 'head' && !model.head) f = FRAMINGS.body; // no head bone: show the whole model
  const { min, max } = model.box;
  const sizeY = max[1] - min[1];
  const centre = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const onHead = f.anchor !== 'box';
  const anchor = eye && f.anchor !== 'head' && f.anchor !== 'box' ? eye : onHead ? model.head : centre;
  const worldHeight = onHead ? f.worldHeight : f.worldHeight * sizeY;
  const p = placeFraming({ centerY: anchor[1] + f.offset, worldHeight, height: f.height, bottom: f.bottom, fov });
  const target = [anchor[0], p.targetY, anchor[2]];
  const dir = viewDirection(view);
  const position = [target[0] + dir[0] * p.distance, target[1] + dir[1] * p.distance, target[2] + dir[2] * p.distance];
  return { target, position, distance: p.distance };
}

/** Radii of the floor's rings, in metres, for a model of a given height: evenly spaced, outwards. */
export function ringRadii(modelHeight, count = 7) {
  const step = Math.max(modelHeight, 0.2) * 0.16;
  return Array.from({ length: count }, (_, i) => +(step * (i + 1)).toFixed(4));
}

/** The light's position relative to the camera, as in the design renders: up, right and in front. */
export function keyLightOffset(dir, up = [0, 1, 0]) {
  const right = [up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]];
  const v = [right[0] * 0.5 + up[0] * 0.8 + dir[0], right[1] * 0.5 + up[1] * 0.8 + dir[1], right[2] * 0.5 + up[2] * 0.8 + dir[2]];
  const len = Math.hypot(...v) || 1;
  return v.map((x) => x / len);
}
