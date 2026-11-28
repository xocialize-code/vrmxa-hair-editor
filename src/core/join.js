// Joining locks that grow together (plan §5, phase 4b), after Stylized HairMesh Creator V1 1.0.3 by catarackta (see
// NOTICE): its sharedRun and facingWeldedAll (hair-modeler.html 4419–4480), the idea of its Unite locks and mergeTrunks.
//
// Two volume locks that share a trunk (curves running on the same anchors, welded trunks: they share their loops one to
// one there) each have a wall on it, both its edges shared: the walls facing each other inside the joined volume.
// Conversion leaves those walls out along the shared run, whatever their segments or bulge, fades their bulge out
// towards the run (V1's junction fade), and welds the two locks' trunk vertices into one surface (convert.js).
//
// Changed from V1: V1's Unite rewrites the document (junction curves, new walls); here conversion does it from the
// shared runs, so nothing is added to the document and the locks stay editable. Not covered: locks that only pass
// through each other with no shared anchors (zip or weld their edges first), and locks in different groups.
import { locksOf, getCurve, getWall } from './document.js';

/** The longest run of two or more consecutive anchors common to both curves, the same way: { i0, i1 } on c1, { j0, j1 } on c2. */
export function sharedRun(c1, c2) {
  let best = null;
  for (let i = 0; i < c1.anchors.length; i++) {
    const j = c2.anchors.indexOf(c1.anchors[i]);
    if (j < 0) continue;
    let n = 1;
    while (i + n < c1.anchors.length && c2.anchors[j + n] === c1.anchors[i + n]) n++;
    if (n >= 2 && (!best || n > best.i1 - best.i0 + 1)) best = { i0: i, i1: i + n - 1, j0: j, j1: j + n - 1 };
  }
  return best;
}

/** Facing walls already welded: both edges of wa share a run with the edges of wb; the pair sharing most anchors first. */
export function facingWeldedAll(doc, A, B) {
  const out = [];
  const common = (x, y) => { const s = new Set(y.anchors); return x.anchors.filter((a) => s.has(a)).length; };
  for (const wa of A) for (const wb of B) for (const [x1, x2] of [[wb.a, wb.b], [wb.b, wb.a]]) {
    const a1 = getCurve(doc, wa.a), a2 = getCurve(doc, wa.b), b1 = getCurve(doc, x1), b2 = getCurve(doc, x2);
    if (!a1 || !a2 || !b1 || !b2 || a1 === a2 || b1 === b2) continue;
    const r1 = sharedRun(a1, b1), r2 = sharedRun(a2, b2);
    if (r1 && r2) out.push({ wa, wb, a1, a2, b1, b2, r1, r2, score: common(a1, b1) + common(a2, b2) });
  }
  return out.sort((x, y) => y.score - x.score);
}

/**
 * The facing walls of volume locks (more than one wall) in the same group that share a trunk: each wall at most once,
 * the pair sharing most anchors first. → Map(wallId → [{ curve, i0, i1 }, { curve, i0, i1 }]) the runs on its two edges
 */
export function facingWalls(doc) {
  const out = new Map();
  const locks = locksOf(doc).map((l) => l.walls.map((id) => getWall(doc, id)).filter(Boolean)).filter((ws) => ws.length > 1);
  for (let i = 0; i < locks.length; i++) for (let j = i + 1; j < locks.length; j++) {
    if (locks[i][0].group !== locks[j][0].group) continue;
    for (const f of facingWeldedAll(doc, locks[i], locks[j])) {
      if (out.has(f.wa.id) || out.has(f.wb.id)) continue;
      out.set(f.wa.id, [{ curve: f.a1.id, i0: f.r1.i0, i1: f.r1.i1 }, { curve: f.a2.id, i0: f.r2.i0, i1: f.r2.i1 }]);
      out.set(f.wb.id, [{ curve: f.b1.id, i0: f.r1.j0, i1: f.r1.j1 }, { curve: f.b2.id, i0: f.r2.j0, i1: f.r2.j1 }]);
    }
  }
  return out;
}
