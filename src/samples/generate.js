// The sample hair (plan §11, phase 6): ours, made by this script on Spec's head and stored as samples/sample-hair.json.
// It needs the head, so it runs in the page (the probe command commands.generateSample()); the stored document is what
// the app opens and the tests check. Blocked out (Fringe, Sides mirrored, Back, the crown), then locks grown down the
// head from the crown's lower connector, curve by curve: each step a ray onto the scalp, lifted off it; past the head
// the strand runs straight on. A curled ringlet at each side and a small upturned strand at the crown show the profile
// locks.
import { blockOutDocument, addCurveFrom, appendAnchor, addWall, addTube, addCurl, addAnchor, serializeDocument } from '../core/document.js';
import { sampleCurves } from '../core/wall.js';
import { add, sub, scale, normalize, dist } from '../core/vec.js';

/** → the sample document's text. `view`: the viewport's exposed { headRay, fitCrown, head }. */
export function generateSample(view) {
  const { head } = view, c = head.center, lift = head.scale * 0.014;
  const doc = blockOutDocument(view.fitCrown());
  const [fringe, sides, back] = doc.groups;
  const crown = doc.crowns[0];
  const low = doc.curves.find((x) => x.id === crown.low), part = doc.curves.find((x) => x.id === crown.part);
  const addAnchorAt = (q) => addAnchor(doc, q);
  fringe.conv.volume = 0.004; sides.conv.volume = 0.007; back.conv.volume = 0.009;

  // a strand from anchor `a`: `steps` steps of `seg` metres heading `dir`, laid on the head
  const onHead = (q) => {
    const out = normalize(sub(q, c));
    const hit = view.headRay(add(c, scale(out, 0.4)), scale(out, -1));
    return hit && dist(hit, c) > dist(q, c) - 0.03 ? add(hit, scale(normalize(sub(hit, c)), lift)) : null;
  };
  const grow = (group, a, dir, { steps = 6, seg = 0.03 } = {}) => {
    const curve = addCurveFrom(doc, a, { group: group.id });
    let p = doc.anchors[a], d = normalize(dir), off = false;
    for (let k = 0; k < steps; k++) {
      let q = add(p, scale(d, seg));
      const h = off ? null : onHead(q);
      if (h) q = add(p, scale(normalize(sub(h, p)), seg)); else off = true; // past the head: straight on
      d = normalize(add(scale(d, 0.6), scale(normalize(sub(q, p)), 0.4)));
      appendAnchor(doc, curve.id, q);
      p = q;
    }
    return curve;
  };
  // clumps: a lock of its own for each gap between neighbouring roots (they share the root anchors, not the curves),
  // so each comes to its own point, as anime hair falls in clumps
  const clumps = (group, roots, dir, opts, settings) => {
    for (let i = 0; i < roots.length - 1; i++) {
      const vary = 1 + 0.12 * Math.sin(i * 2.3 + roots.length); // not all the same length
      const o = { ...opts, steps: Math.max(2, Math.round(opts.steps * vary)) };
      addWall(doc, grow(group, roots[i], dir, o).id, grow(group, roots[i + 1], dir, o).id, settings);
    }
  };

  // the connector runs round the back, open at the front where the parting line ends: the fringe roots across that
  // front, from the connector's front ends through the parting line's front end, with roots on the head between them
  const at = low.anchors.map((id) => ({ id, p: doc.anchors[id] }));
  const right = at.filter((x) => x.p[0] > c[0] + head.scale * 0.15).sort((u, v) => v.p[2] - u.p[2]);
  const rear = at.filter((x) => x.p[2] < c[2] - head.scale * 0.05).sort((u, v) => u.p[0] - v.p[0]);
  const endL = low.anchors[0], endR = low.anchors[low.anchors.length - 1];
  const partFront = doc.anchors[part.anchors[0]][2] > doc.anchors[part.anchors[part.anchors.length - 1]][2] ? part.anchors[0] : part.anchors[part.anchors.length - 1];
  const roots = [endL, null, partFront, null, endR];
  for (const k of [1, 3]) {
    const m = onHead(scale(add(doc.anchors[roots[k - 1]], doc.anchors[roots[k + 1]]), 0.5));
    roots[k] = m ? addAnchorAt(m) : null;
  }
  clumps(fringe, roots.filter(Boolean), [0, -0.5, 1], { steps: 6, seg: 0.025 }, { segs: 2, bulge: 0.2 });
  // the sides (mirrored): down past the ear to the jaw
  clumps(sides, right.map((x) => x.id), [0.35, -1, 0], { steps: 7, seg: 0.03 }, { segs: 2, bulge: 0.18 });
  // the back: down to the nape and on to the shoulders
  clumps(back, rear.map((x) => x.id), [0, -1, -0.35], { steps: 9, seg: 0.03 }, { segs: 2, bulge: 0.15 });

  // a ringlet at the side (mirrored with the group), from the last side anchor
  const samples = () => sampleCurves(doc);
  if (right.length) {
    const ring = grow(sides, right[right.length - 1].id, [0.2, -1, -0.15], { steps: 7, seg: 0.028 });
    const t = addTube(doc, ring.id, { profile: 'Circle', radius: 0.0045, samples: samples() });
    if (t) { const cu = addCurl(doc, t.id); cu.r = [0.007, 0.007, 0.007, 0.007]; cu.d = [1.25, 1.25, 1.25, 1.25]; }
  }
  // a small upturned strand at the crown, from the parting line's middle
  const top = part.anchors[Math.floor(part.anchors.length / 2)];
  const sprig = addCurveFrom(doc, top, { group: fringe.id });
  const p0 = doc.anchors[top];
  appendAnchor(doc, sprig.id, add(p0, [0, 0.025, 0.012]));
  appendAnchor(doc, sprig.id, add(p0, [0, 0.04, 0.035]));
  appendAnchor(doc, sprig.id, add(p0, [0, 0.035, 0.055]));
  addTube(doc, sprig.id, { profile: 'Triangle', radius: 0.005, samples: samples() });
  return serializeDocument(doc);
}
