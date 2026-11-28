// Where the loops go along a piece of hair.
//
// Every curve of the piece is first sampled densely at the same set of stations (so sample k of one
// curve belongs with sample k of the others). Walking along the stations, each step spends a budget:
// its length measured in loop spacings, plus its turn measured in bend allowances. Where several
// curves disagree, the neediest one counts. Loops are then put at equal amounts of budget. The
// effect: even spacing on straight runs, closer loops through bends and at corners, and the same
// number of loops on every curve because they all share the stations.

import { sub, distance, angleBetween } from './math/vec.js';

export const ROW_DEFAULTS = Object.freeze({
  // Loop spacing on a straight run, metres. 12 mm puts about 20 loops on a 25 cm lock, the same
  // order as the 20 samples the earlier strand code used by default.
  spacing: 0.012,
  // Turn allowed per loop on a bend, degrees. 18 degrees is 20 segments to a full circle, the
  // usual count at which a ring reads as round.
  bend: 18,
  minRows: 2,
  // Hard ceiling on loops per piece, whatever the settings ask for.
  maxRows: 256,
});

/**
 * @param {number[][][]} tracks  one or more polylines with the same number of samples (>= 2)
 * @param {{spacing?: number, bend?: number, minRows?: number, maxRows?: number}} [options]
 * @returns {number[]} loop positions as fractional sample indices, first 0 and last samples-1
 */
export function placeRows(tracks, options = {}) {
  const o = { ...ROW_DEFAULTS, ...options };
  const count = tracks[0].length;
  const bendRad = (o.bend * Math.PI) / 180;
  const cost = new Float64Array(count); // cumulative budget spent on reaching sample j
  const step = new Float64Array(count - 1);
  for (const track of tracks) {
    // the turn at an inner sample is shared between the two steps that meet there
    const turn = new Float64Array(count);
    for (let j = 1; j < count - 1; j++) turn[j] = angleBetween(sub(track[j], track[j - 1]), sub(track[j + 1], track[j]));
    for (let j = 0; j < count - 1; j++) {
      // A step may spend at most one loop on turning. Stations are a quarter of a spacing apart,
      // so loops never crowd closer than about that, even at a sharp corner.
      const c = distance(track[j], track[j + 1]) / o.spacing + Math.min(1, (0.5 * (turn[j] + turn[j + 1])) / bendRad);
      if (c > step[j]) step[j] = c;
    }
  }
  for (let j = 1; j < count; j++) cost[j] = cost[j - 1] + step[j - 1];
  const total = cost[count - 1];
  const intervals = Math.min(o.maxRows - 1, Math.max(o.minRows - 1, Math.ceil(total - 1e-9)));
  const rows = [0];
  let j = 0;
  for (let k = 1; k < intervals; k++) {
    const target = (total * k) / intervals;
    while (j < count - 2 && cost[j + 1] < target) j++;
    const seg = cost[j + 1] - cost[j];
    rows.push(j + (seg > 0 ? (target - cost[j]) / seg : 0));
  }
  rows.push(count - 1);
  return rows;
}

/** How many dense stations to use for a piece of this length: 4 per loop spacing, within bounds. */
export function stationCount(lengthMetres, spacing, spans = 1) {
  const byLength = Math.ceil((4 * lengthMetres) / spacing);
  return Math.min(2048, Math.max(16 * spans, byLength)) + 1;
}
