// Zip: the curves through an anchor pulled into one trunk on one side of it (plan §5, phase 4b). The method is
// Stylized HairMesh Creator V1 1.0.3's, by catarackta (see NOTICE): zipParts and zipApply (hair-modeler.html
// 11505–11614). The curves end up sharing the very same anchors on that side, so their walls close there and the
// locks grow together into a common trunk (welded trunks, convert.js, then share its loops).
import { addAnchor, getCurve } from './document.js';
import { resample } from './curve.js';
import { SAMPLES_PER_SPAN } from './wall.js';
import { dist } from './vec.js';

const N = 200; // V1: each part resampled to 200 points by share of its length

/**
 * The parts of the curves through anchor J: each curve gives up to two, towards its first anchor and towards its last,
 * each starting at J. A part is "up" when its anchors (J left out) sit higher on average than J; when both parts of a
 * curve fall on one side, the higher one is up. Flat-lock and profile curves are left out (they are locks of their own).
 * → [{ curve, forward, anchors (from J), line (samples from J), up }]
 */
export function zipParts(doc, J, samples) {
  const own = new Set([...(doc.ribbons || []).map((r) => r.curve), ...(doc.tubes || []).map((t) => t.curve)]);
  const y = (id) => doc.anchors[id][1], yJ = doc.anchors[J]?.[1];
  const out = [];
  for (const c of doc.curves) {
    const i = c.anchors.indexOf(J);
    if (i < 0 || own.has(c.id) || c.closed) continue;
    const line = samples.get(c.id) || [];
    const mine = [];
    if (i > 0) mine.push({ curve: c.id, forward: false, anchors: c.anchors.slice(0, i + 1).reverse(), line: line.slice(0, i * SAMPLES_PER_SPAN + 1).reverse() });
    if (i < c.anchors.length - 1) mine.push({ curve: c.id, forward: true, anchors: c.anchors.slice(i), line: line.slice(i * SAMPLES_PER_SPAN) });
    const mean = (p) => p.anchors.slice(1).reduce((s, a) => s + y(a), 0) / (p.anchors.length - 1);
    for (const p of mine) p.up = mean(p) > yJ;
    if (mine.length === 2 && mine[0].up === mine[1].up) { const hi = mean(mine[0]) >= mean(mine[1]) ? 0 : 1; mine[hi].up = true; mine[1 - hi].up = false; }
    out.push(...mine);
  }
  return out;
}

/**
 * Zip the curves through J on one side ('up' or 'down') into one trunk: their average line, with as many anchors as
 * the part with the most (V1's "averaged position"); or `target`, a curve whose part becomes the trunk. Each curve keeps
 * its anchors on the other side of J. Anchors no curve uses any more go; ones another curve still uses move onto the
 * nearest trunk anchor. → { trunk: [anchor ids], curves: [ids] } or null when fewer than two parts lie on that side.
 */
export function zipAt(doc, J, side, samples, { target = null } = {}) {
  const parts = zipParts(doc, J, samples).filter((p) => p.up === (side === 'up'));
  if (parts.length < 2) return null;
  let trunk;
  const tp = target && parts.find((p) => p.curve === target);
  if (tp) trunk = tp.anchors.slice();
  else {
    const lines = parts.map((p) => resample(p.line, N));
    const avg = Array.from({ length: N }, (_, k) => [0, 1, 2].map((q) => lines.reduce((s, l) => s + l[k][q], 0) / lines.length));
    const most = parts.reduce((a, b) => (b.anchors.length > a.anchors.length ? b : a));
    // the trunk's anchors at the shares of length where the longest-listed part has its own
    const L = [0];
    for (let i = 1; i < most.line.length; i++) L.push(L[i - 1] + dist(most.line[i], most.line[i - 1]));
    const total = L[L.length - 1] || 1;
    const AL = [0];
    for (let i = 1; i < N; i++) AL.push(AL[i - 1] + dist(avg[i], avg[i - 1]));
    const at = (share) => { const s = share * AL[N - 1]; let i = 0; while (i < N - 2 && AL[i + 1] < s) i++; const h = AL[i + 1] - AL[i], t = h > 0 ? (s - AL[i]) / h : 0; return avg[i].map((v, q) => v + (avg[i + 1][q] - v) * t); };
    trunk = [J];
    for (let k = 1; k < most.anchors.length; k++) trunk.push(addAnchor(doc, at(L[Math.min(k * SAMPLES_PER_SPAN, L.length - 1)] / total)));
  }
  const dropped = new Set();
  for (const p of parts) {
    const c = getCurve(doc, p.curve);
    const i = c.anchors.indexOf(J);
    p.anchors.slice(1).forEach((a) => { if (!trunk.includes(a)) dropped.add(a); });
    c.anchors = p.forward ? [...c.anchors.slice(0, i), ...trunk] : [...trunk.slice().reverse(), ...c.anchors.slice(i + 1)];
  }
  // a dropped anchor another curve still uses moves onto the nearest trunk anchor (V1's weldInto)
  const zipped = new Set(parts.map((p) => p.curve));
  for (const a of dropped) {
    const users = doc.curves.filter((c) => !zipped.has(c.id) && c.anchors.includes(a));
    if (!users.length) { if (!doc.curves.some((c) => c.anchors.includes(a))) delete doc.anchors[a]; continue; }
    const near = trunk.reduce((best, t) => (dist(doc.anchors[t], doc.anchors[a]) < dist(doc.anchors[best], doc.anchors[a]) ? t : best), trunk[0]);
    for (const c of users) c.anchors = c.anchors.map((x) => (x === a ? near : x)).filter((x, k, arr) => k === 0 || arr[k - 1] !== x);
    delete doc.anchors[a];
  }
  return { trunk, curves: [...zipped] };
}

