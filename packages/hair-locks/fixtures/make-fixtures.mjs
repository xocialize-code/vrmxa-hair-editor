// Writes the fixture documents in this folder. Run: npm run fixtures
//
// The anchors are placed by hand on a simple stand-in for the base model's head: an ellipsoid
// measured from spec.vrm in the head bone's own space (centre 9 cm above the bone, 10.8 cm to each
// side, 11.8 cm up, 10.3 cm to the front, 11.1 cm to the back). Angles are easier to write than
// coordinates: `az` goes round the head (0 = front, 90 = the model's left, 180 = back) and `el` is
// the height above the ears' level (90 = the crown).

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { validateDocument, FORMAT, VERSION } from '../src/document.js';

const here = dirname(fileURLToPath(import.meta.url));
const C = [0, 0.09, 0];
const rad = (d) => (d * Math.PI) / 180;
const r4 = (v) => Math.round(v * 10000) / 10000;

/** A point `lift` metres off the scalp at the given angles. */
function scalp(az, el, lift = 0.004) {
  const d = [Math.cos(rad(el)) * Math.sin(rad(az)), Math.sin(rad(el)), Math.cos(rad(el)) * Math.cos(rad(az))];
  const radii = [0.108, 0.118, d[2] >= 0 ? 0.103 : 0.111];
  return [0, 1, 2].map((k) => r4(C[k] + d[k] * (radii[k] + lift)));
}
const pt = (x, y, z) => [r4(x), r4(y), r4(z)];
const doc = (groups) => ({ format: FORMAT, version: VERSION, headCenter: C, groups });

/** A lock from curves given as point lists. Points listed twice (same coordinates) become one shared anchor. */
function lock(id, curves, extra = {}) {
  const anchors = [], index = new Map();
  const refs = curves.map((c) => ({
    anchors: c.map((p) => {
      const key = p.join(',');
      if (!index.has(key)) { index.set(key, anchors.length); anchors.push(p); }
      return index.get(key);
    }),
  }));
  return { id, anchors, curves: refs, ...extra };
}

// ---- 1. a fringe of flat cards -------------------------------------------------------------------
// Five cards across the forehead. Each is an open lock of two curves that start on the scalp above
// the hairline and come down in front of the forehead, drawing together towards the tip.
function fringe() {
  const locks = [-36, -18, 0, 18, 36].map((az, k) => {
    const steps = [[62, 0.004, 8.5], [40, 0.011, 8.5], [18, 0.017, 6.5], [0, 0.021, 2.5]]; // elevation, lift, half width in degrees
    const left = steps.map(([el, lift, half]) => scalp(az - half, el, lift));
    const right = steps.map(([el, lift, half]) => scalp(az + half, el, lift));
    return lock(`fringe-${k + 1}`, [left, right], { walls: [{ columns: 3, bulge: 0.1 }], settings: { tip: 'open' } });
  });
  return doc([{ id: 'fringe', name: 'Fringe', color: { root: [0.2, 0.13, 0.1], tip: [0.45, 0.3, 0.22] }, locks }]);
}

// ---- 2. a thick twisted tube lock ----------------------------------------------------------------
// Four curves round a centre line that leaves the head behind the left ear and hangs down 30 cm,
// turning three quarters of a turn on the way and narrowing to a small capped tip.
function tube() {
  const steps = 6, count = 4;
  const curves = Array.from({ length: count }, () => []);
  for (let k = 0; k < steps; k++) {
    const t = k / (steps - 1);
    const root = scalp(125, 12, 0.012);
    const centre = [root[0] + 0.035 * Math.sin(t * 2.2), root[1] - 0.3 * t, root[2] - 0.03 * t + 0.02 * Math.sin(t * 5)];
    const r = 0.026 * (1 - 0.85 * t * t) ;
    for (let i = 0; i < count; i++) {
      const a = rad(360 * (i / count) + 270 * t);
      curves[i].push(pt(centre[0] + r * Math.cos(a), centre[1], centre[2] + r * Math.sin(a)));
    }
  }
  const walls = Array.from({ length: count }, () => ({ columns: 3, bulge: 0.2 }));
  const twisted = lock('twin-tail', curves, { closed: true, walls, settings: { root: 'cap', tip: 'cap', spring: { stiffness: 0.5, joints: 4, hold: 0.1 } } }); // it leaves the head at once: little of it is held
  return doc([{ id: 'tails', name: 'Tails', color: { root: [0.55, 0.2, 0.3], tip: [0.95, 0.6, 0.55] }, locks: [twisted] }]);
}

// ---- 3. a mirrored pair ---------------------------------------------------------------------------
// A side lock (two curves closed into a lens) drawn on the model's left and mirrored to the right;
// a centre lock whose inner edge lies on the centre plane, so mirroring joins the two halves into
// one lock; and one mirrored stroke.
function mirroredPair() {
  const sideSteps = [[38, 0.006, 9], [14, 0.012, 10], [-12, 0.02, 9], [-40, 0.03, 6], [-62, 0.045, 2]];
  const front = sideSteps.map(([el, lift, half]) => scalp(72 - half, el, lift));
  const back = sideSteps.map(([el, lift, half]) => scalp(72 + half, el, lift));
  const side = lock('side', [front, back], {
    closed: true, mirror: true,
    walls: [{ columns: 4, bulge: 0.22 }, { columns: 2, bulge: 0.06 }],
    settings: { root: 'open', tip: 'cap' },
  });
  // centre lock: one curve on the plane (az 0), one 13 degrees to the model's left
  const centreSteps = [[78, 0.005], [58, 0.008], [36, 0.014], [20, 0.02]];
  const mid = centreSteps.map(([el, lift]) => scalp(0, el, lift));
  const off = centreSteps.map(([el, lift], k) => scalp([13, 13, 10, 5][k], el, lift));
  const centre = lock('centre', [off, mid], { mirror: true, walls: [{ columns: 3, bulge: 0.12 }], settings: { tip: 'open' } });
  const whisker = {
    id: 'whisker', mirror: true,
    anchors: [scalp(50, 30, 0.006), scalp(56, 8, 0.012), scalp(58, -20, 0.02), scalp(52, -45, 0.03)],
    settings: { profile: 'crescent', width: 0.014, thickness: 0.006, tip: 'point' },
  };
  return doc([{ id: 'sides', name: 'Sides', color: { root: [0.12, 0.2, 0.42], tip: [0.4, 0.62, 0.92] }, locks: [side, centre], strokes: [whisker] }]);
}

// ---- 4. strokes that run straight out from the head ------------------------------------------------
// The case the earlier strand frame could not hold: every point of the stroke lies on one line
// through the head centre.
function radialStroke() {
  const along = (dir, from, to, n) => {
    const l = Math.hypot(...dir);
    return Array.from({ length: n }, (_, k) => pt(...[0, 1, 2].map((c) => C[c] + (dir[c] / l) * (from + ((to - from) * k) / (n - 1)))));
  };
  const strokes = [
    { id: 'spike-front', anchors: along([0, 0, 1], 0.1, 0.22, 3), settings: { profile: 'flat', width: 0.02, tip: 'point' } },
    { id: 'spike-top', anchors: along([0.36, 0.8, 0.48], 0.115, 0.24, 3), settings: { profile: 'diamond', width: 0.02, thickness: 0.012, root: 'cap', tip: 'point', twist: 0.5, twistStart: 0 } },
    // lies on the scalp, then flicks straight outward
    { id: 'flick', anchors: [scalp(-40, 70), scalp(-55, 50), scalp(-62, 30, 0.01), pt(-0.16, 0.2, 0.11), pt(-0.23, 0.27, 0.16)], settings: { profile: 'crescent', width: 0.018, thickness: 0.006 } },
  ];
  return doc([{ id: 'spikes', name: 'Spikes', color: { root: [0.5, 0.42, 0.12], tip: [0.98, 0.9, 0.5] }, strokes }]);
}

// ---- 5. a bundle of thin strokes ------------------------------------------------------------------
// Seven thin strokes side by side behind the ear, about 8 mm apart, mirrored. Strokes that lie
// together share a bone chain, three to a chain: the seven make three chains on each side.
function strokeBundle() {
  const steps = [[34, 0.006], [8, 0.01], [-20, 0.018], [-48, 0.03]];
  const strokes = Array.from({ length: 7 }, (_, k) => ({
    id: `wisp-${k + 1}`, mirror: true,
    anchors: steps.map(([el, lift]) => scalp(100 + 4 * k, el - k, lift)),
    settings: { profile: 'crescent', width: 0.009, thickness: 0.004, tip: 'point' },
  }));
  return doc([{ id: 'wisps', name: 'Wisps', color: { root: [0.1, 0.3, 0.26], tip: [0.45, 0.85, 0.7] }, strokes }]);
}

// ---- the demo's hairstyle: all of the above on one head, plus a back sheet -------------------------
function demo() {
  const groups = [...fringe().groups, ...mirroredPair().groups];
  // the tube becomes a mirrored pair of tails
  const tails = tube().groups[0];
  tails.locks[0].mirror = true;
  groups.push(tails);
  // a wide sheet down the back of the head: four curves, the inner one on the centre plane so its mirror joins it
  const backSteps = [[70, 0.005], [40, 0.008], [8, 0.014], [-25, 0.03], [-60, 0.05]];
  const curveAt = (azs) => backSteps.map(([el, lift], k) => scalp(azs[k], el, lift));
  const back = lock('back', [curveAt([118, 122, 126, 128, 132]), curveAt([140, 143, 146, 148, 150]), curveAt([160, 162, 164, 165, 166]), curveAt([180, 180, 180, 180, 180])], {
    mirror: true, walls: [{ columns: 3, bulge: 0.08 }, { columns: 3, bulge: 0.08 }, { columns: 3, bulge: 0.08 }], settings: { tip: 'open', spring: { stiffness: 0.8 } },
  });
  // a sheet from the crown down over the ear, mirrored as a second piece (no curve of it is on the plane)
  const crownSteps = [[80, 0.006], [55, 0.009], [28, 0.012], [2, 0.016], [-22, 0.024]];
  const crownAt = (azs) => crownSteps.map(([el, lift], k) => scalp(azs[k], el, lift));
  const crown = lock('crown', [crownAt([30, 44, 50, 54, 58]), crownAt([75, 80, 84, 86, 88]), crownAt([125, 120, 118, 117, 116])], {
    mirror: true, walls: [{ columns: 3, bulge: 0.06 }, { columns: 3, bulge: 0.06 }], settings: { tip: 'open', spring: { stiffness: 0.9 } },
  });
  groups.push({ id: 'back', name: 'Back and top', color: { root: [0.16, 0.11, 0.1], tip: [0.36, 0.24, 0.2] }, locks: [back, crown] });
  const spikes = radialStroke().groups[0];
  spikes.strokes = spikes.strokes.filter((s) => s.id !== 'spike-front');
  groups.push(spikes);
  groups.push(...strokeBundle().groups);
  return doc(groups);
}

const files = { 'fringe.json': fringe(), 'twisted-tube.json': tube(), 'mirrored-pair.json': mirroredPair(), 'radial-stroke.json': radialStroke(), 'stroke-bundle.json': strokeBundle(), '../demo/example.json': demo() };
for (const [name, document] of Object.entries(files)) {
  const check = validateDocument(document);
  if (!check.ok) { console.error(name, check.errors); process.exitCode = 1; continue; }
  writeFileSync(join(here, name), `${JSON.stringify(document, null, 1)}\n`);
  console.log('wrote', name);
}
