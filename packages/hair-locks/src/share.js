// Which strokes share a bone chain.
//
// Thin strokes that lie side by side move as one tuft, so they share one chain instead of each
// having its own. In the VRoid hair library a chain drives about three cards (see
// a study of VRoid hair kept by Xocialize LLC); that is the default group size here.
//
// Two strokes "lie together" when their lines stay close from root to tip: both are sampled at the
// same shares of their length, and the average gap between matching samples is within reach. A
// stroke half as long, or pointing another way, drifts apart along the way and is left out.
//
// The grouping is simple and repeatable: strokes are taken in document order; each stroke not yet
// in a group starts one and takes its nearest free neighbours within reach, up to the group size.

import { spineSamples } from './rig.js';

export const SHARE_DEFAULTS = Object.freeze({
  mode: 'shared',  // 'shared' | 'each'
  // Strokes per chain. 3 is the median number of cards one chain drives in 34,378 VRoid hairstyles.
  size: 3,
  // Metres. The largest average gap between two strokes that still share. 3 cm is about two
  // strokes of the default width side by side with a little air between them.
  reach: 0.03,
});

const SAMPLES = 8; // root, tip and six between: enough to tell "alongside" from "crossing"
const lines = new WeakMap();
function lineOf(mesh) {
  let line = lines.get(mesh);
  if (!line) { line = spineSamples(mesh.spine, SAMPLES); lines.set(mesh, line); }
  return line;
}

/** Average gap between two pieces' lines, sample to sample (metres). */
export function lineGap(meshA, meshB) {
  const a = lineOf(meshA), b = lineOf(meshB);
  let sum = 0;
  for (let k = 0; k < SAMPLES; k++) sum += Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1], a[k][2] - b[k][2]);
  return sum / SAMPLES;
}

/**
 * Group pieces that lie together. Pieces are only grouped with others for which `sameKind(a, b)` is true.
 * @param {{mesh: object}[]} pieces  in document order
 * @param {{size: number, reach: number}} options
 * @param {(a: object, b: object) => boolean} [sameKind]
 * @returns {object[][]} groups of 1 to `size` pieces; every piece is in exactly one, and the
 *   groups come in the order of their first piece
 */
export function groupTogether(pieces, { size, reach }, sameKind = () => true) {
  const taken = new Set();
  const groups = [];
  for (const seed of pieces) {
    if (taken.has(seed)) continue;
    taken.add(seed);
    const near = [];
    if (size > 1) {
      for (const other of pieces) {
        if (taken.has(other) || !sameKind(seed, other)) continue;
        const gap = lineGap(seed.mesh, other.mesh);
        if (gap <= reach) near.push({ other, gap });
      }
      near.sort((x, y) => x.gap - y.gap); // stable: equal gaps keep document order
    }
    const group = [seed];
    for (const { other } of near.slice(0, size - 1)) { group.push(other); taken.add(other); }
    groups.push(group);
  }
  return groups;
}
