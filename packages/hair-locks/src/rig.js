// Bones, skin weights and spring settings for one piece of hair.
//
// Each piece gets a chain of joints along its spine. The chain hangs under the head bone, and the
// piece's vertices are weighted to it by how far along the spine they sit, so a whole loop of the
// mesh moves together. The first stretch of the piece is held by the head alone, which keeps the
// root planted on the scalp.
//
// The result maps one to one onto glTF skin data (JOINTS_0 / WEIGHTS_0, four influences) and onto
// VRMC_springBone: every chain joint is a spring joint, and the last joint is a tail that only marks
// where the chain ends. This is the pattern of the HairDeck hair item, so hair made here and hair
// made there behave alike once worn.

import { lerp } from './math/vec.js';

export const SPRING_DEFAULTS = Object.freeze({
  // VRM's own default is 1.0, which reads as wire. HairDeck's chains run 0.5 to 1.0; 0.6 lets a
  // lock sway and still return to the drawn shape.
  stiffness: 0.6,
  // 0: the drawn shape is the rest shape. Any gravity makes the hair sag away from what was drawn.
  gravityPower: 0,
  gravityDir: Object.freeze([0, -1, 0]),
  // Same as HairDeck, so all hair on one head settles at the same rate.
  dragForce: 0.4,
  // null: taken from the piece's own half width, kept between 4 mm and 30 mm.
  hitRadius: null,
  // null: one joint per `jointSpacing` of length. 0 means no chain: the piece is fixed to the head.
  joints: null,
  // Share of the length, from the root, that follows the head only. null: half the length, but
  // never more than `holdLimit`. In 70,509 moving VRoid hair cards the head holds a median 58 % of
  // the card (mean 52 %), and the held stretch levels off near 20 cm however long the hair is.
  hold: null,
});

export const RIG_LIMITS = Object.freeze({
  // A joint about every 4.5 cm of free hair: the median spacing of 427,844 VRoid hair chains.
  // A 20 cm lock, half of it held, gets 2 moving joints, as most VRoid chains have.
  jointSpacing: 0.045,
  // With `hold` left to itself, the head never holds more than this (metres).
  holdLimit: 0.2,
  // With `hold` left to itself, the head holds this share of a piece shorter than twice `holdLimit`.
  holdShare: 0.5,
  maxJoints: 6,
  // Pieces shorter than this have no chain; they are too short to sway visibly.
  minLength: 0.04,
});

function pointAtAlong(spine, s) {
  const { points, along } = spine;
  if (s <= 0) return points[0].slice();
  for (let r = 1; r < points.length; r++) {
    if (along[r] >= s) {
      const seg = along[r] - along[r - 1];
      return lerp(points[r - 1], points[r], seg > 0 ? (s - along[r - 1]) / seg : 0);
    }
  }
  return points[points.length - 1].slice();
}

/** The length of the root stretch that follows the head only, for a piece `length` metres long. */
export function heldLength(length, hold = null) {
  if (hold === null || hold === undefined) return Math.min(length * RIG_LIMITS.holdShare, RIG_LIMITS.holdLimit);
  return length * hold;
}

/**
 * Plan one chain along a spine: where its joints sit, where each bone's pull peaks, and its spring settings.
 * Returns null when there is to be no chain (too short, or `joints: 0`).
 * @param {{points: number[][], along: number[], length: number}} spine
 * @param {number} radius  half width of the hair the chain carries, for the automatic hit radius
 * @param {Partial<typeof SPRING_DEFAULTS>} [settings]
 */
export function planChain(spine, radius, settings = {}) {
  const s = { ...SPRING_DEFAULTS, ...settings };
  const L = spine.length;
  const start = heldLength(L, s.hold);
  let count = s.joints === null || s.joints === undefined
    ? Math.round((L - start) / RIG_LIMITS.jointSpacing)
    : s.joints;
  count = Math.min(RIG_LIMITS.maxJoints, Math.max(s.joints === 0 ? 0 : 1, Math.round(count)));
  if (L < RIG_LIMITS.minLength || count === 0) return null;

  // joints: `count` moving joints and one tail, evenly spaced from the end of the held stretch to the tip
  const at = Array.from({ length: count + 1 }, (_, k) => start + ((L - start) * k) / count);
  const joints = at.map((a) => ({ position: pointAtAlong(spine, a), along: a }));
  // Influence peaks: the head at the first joint, then each bone at the middle of its segment.
  const peaks = [start];
  for (let k = 0; k < count; k++) peaks.push((at[k] + at[k + 1]) / 2);
  const hitRadius = s.hitRadius === null || s.hitRadius === undefined ? Math.min(0.03, Math.max(0.004, radius)) : s.hitRadius;
  return {
    joints, peaks, length: L,
    spring: { stiffness: s.stiffness, gravityPower: s.gravityPower, gravityDir: [...s.gravityDir], dragForce: s.dragForce, hitRadius },
  };
}

/**
 * Skin weights against a planned chain. `alongOf(i)` says how far along the chain's spine vertex i sits (metres).
 * A vertex between two peaks is shared by them in proportion; before the first peak it is all head,
 * past the last it is all the last bone. Index 0 is the head, index k the chain's k-th joint.
 */
export function chainWeights(vertexCount, alongOf, plan) {
  const skinIndex = new Uint16Array(vertexCount * 4), skinWeight = new Float32Array(vertexCount * 4);
  if (!plan) {
    for (let i = 0; i < vertexCount; i++) skinWeight[i * 4] = 1; // all on the head
    return { skinIndex, skinWeight };
  }
  const { peaks } = plan;
  for (let i = 0; i < vertexCount; i++) {
    const a = alongOf(i);
    let k = 0;
    while (k < peaks.length - 1 && a >= peaks[k + 1]) k++;
    if (a <= peaks[0] || k === peaks.length - 1) {
      skinIndex[i * 4] = a <= peaks[0] ? 0 : k;
      skinWeight[i * 4] = 1;
      continue;
    }
    const t = (a - peaks[k]) / (peaks[k + 1] - peaks[k]);
    skinIndex[i * 4] = k; skinWeight[i * 4] = 1 - t;
    skinIndex[i * 4 + 1] = k + 1; skinWeight[i * 4 + 1] = t;
  }
  return { skinIndex, skinWeight };
}

/**
 * The rig of one piece on its own chain.
 * @param {{vertexCount: number, along: Float32Array, spine: {points: number[][], along: number[], length: number}, radius: number}} mesh
 * @param {Partial<typeof SPRING_DEFAULTS>} [settings]
 * @returns {{
 *   joints: {position: number[], along: number}[],   chain joints root to tip; the last one is the tail. Empty when fixed to the head.
 *   skinIndex: Uint16Array, skinWeight: Float32Array, four per vertex; index 0 is the head, index k is joints[k - 1]
 *   spring: null | {stiffness: number, gravityPower: number, gravityDir: number[], dragForce: number, hitRadius: number}
 * }}
 */
export function rigPiece(mesh, settings = {}) {
  const plan = planChain(mesh.spine, mesh.radius, settings);
  const weights = chainWeights(mesh.vertexCount, (i) => mesh.along[i], plan);
  return { joints: plan ? plan.joints : [], ...weights, spring: plan ? plan.spring : null };
}

/** Points of a spine at `count` equal shares of its length, root to tip. */
export function spineSamples(spine, count) {
  return Array.from({ length: count }, (_, k) => pointAtAlong(spine, (spine.length * k) / (count - 1)));
}

/**
 * One chain for several pieces that lie together (thin strokes side by side).
 * The chain runs along the pieces' average line. Each piece is weighted to it by how far along
 * its own length a vertex sits, so root follows the head and tip follows the last bone on every piece.
 * @param {object[]} meshes  the pieces' meshes
 * @param {Partial<typeof SPRING_DEFAULTS>} [settings]  one set of spring settings for the whole chain
 * @returns {{joints: object[], spring: object|null, members: {skinIndex: Uint16Array, skinWeight: Float32Array}[]}}
 */
export function rigShared(meshes, settings = {}) {
  const SAMPLES = 17; // 16 steps: finer than the closest joint spacing on the longest allowed chain
  const lines = meshes.map((m) => spineSamples(m.spine, SAMPLES));
  const points = [], along = [0];
  let spread = 0;
  for (let k = 0; k < SAMPLES; k++) {
    const p = [0, 0, 0];
    for (const line of lines) { p[0] += line[k][0]; p[1] += line[k][1]; p[2] += line[k][2]; }
    points.push(p.map((v) => v / lines.length));
    for (const line of lines) spread += Math.hypot(line[k][0] - points[k][0], line[k][1] - points[k][1], line[k][2] - points[k][2]);
    if (k) along.push(along[k - 1] + Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1], points[k][2] - points[k - 1][2]));
  }
  const spine = { points, along, length: along[SAMPLES - 1] };
  // the hair this chain carries reaches from the average line out to the pieces, plus their own half width
  const radius = spread / (SAMPLES * lines.length) + meshes.reduce((sum, m) => sum + m.radius, 0) / meshes.length;
  const plan = planChain(spine, radius, settings);
  const members = meshes.map((m) => {
    const scale = plan && m.spine.length > 0 ? plan.length / m.spine.length : 0;
    return chainWeights(m.vertexCount, (i) => m.along[i] * scale, plan);
  });
  return { joints: plan ? plan.joints : [], spring: plan ? plan.spring : null, members };
}
