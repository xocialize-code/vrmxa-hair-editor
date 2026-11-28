import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCurve, resampleCurve, polylineLength } from '../src/math/spline.js';
import { fitAnchors } from '../src/math/fit.js';
import { transportFrames, firstNormal } from '../src/math/frames.js';
import { dot, cross, length, distance, sub, unit } from '../src/math/vec.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b} (eps ${eps})`);

test('curve passes through every anchor', () => {
  const anchors = [[0, 0, 0], [0.02, 0.05, 0], [0.01, 0.1, 0.03], [0.05, 0.12, 0.08], [0.05, 0.2, 0.08]];
  const c = buildCurve(anchors);
  anchors.forEach((a, i) => near(distance(c.point(i), a), 0, 1e-12, `anchor ${i}`));
  anchors.forEach((a, i) => near(distance(c.pointAtLength(c.anchorLength[i]), a), 0, 1e-9, `anchor ${i} by length`));
});

test('two anchors make a straight line', () => {
  const c = buildCurve([[0, 0, 0], [0, 0, 0.3]]);
  near(c.length, 0.3, 1e-12);
  near(distance(c.point(0.5), [0, 0, 0.15]), 0, 1e-12);
  assert.deepEqual(c.tangent(0.3).map((v) => +v.toFixed(9)), [0, 0, 1]);
});

test('tangent is continuous at smooth anchors and breaks at corners', () => {
  const anchors = [[0, 0, 0], [0.05, 0.05, 0], [0.1, 0, 0], [0.15, 0.06, 0.02]];
  const smooth = buildCurve(anchors);
  for (const i of [1, 2]) {
    const before = smooth.tangent(i - 1e-7), after = smooth.tangent(i + 1e-7);
    assert.ok(dot(before, after) > 1 - 1e-9, `smooth at anchor ${i}`);
  }
  const sharp = buildCurve(anchors, { corners: [1] });
  assert.ok(dot(sharp.tangent(1 - 1e-7), sharp.tangent(1 + 1e-7)) < 0.9, 'corner at anchor 1');
  assert.ok(dot(sharp.tangent(2 - 1e-7), sharp.tangent(2 + 1e-7)) > 1 - 1e-9, 'anchor 2 still smooth');
});

test('curve stays near its anchors: no loops or wild overshoot with uneven spacing', () => {
  // one very short span between long ones is what makes a uniform spline loop
  const anchors = [[0, 0, 0], [0.1, 0, 0], [0.101, 0.002, 0], [0.1, 0.1, 0]];
  const c = buildCurve(anchors);
  const hull = polylineLength(anchors);
  assert.ok(c.length < hull * 1.15, `length ${c.length} vs polyline ${hull}`);
});

test('arc length: a sampled quarter circle measures right, and length lookups invert each other', () => {
  const r = 0.1, anchors = [];
  for (let i = 0; i <= 8; i++) { const a = (Math.PI / 2) * (i / 8); anchors.push([r * Math.cos(a), r * Math.sin(a), 0]); }
  const c = buildCurve(anchors);
  near(c.length, (Math.PI / 2) * r, 2e-4 * r, 'quarter circle length');
  for (const s of [0, 0.01, 0.05, 0.1, c.length]) near(c.lengthAtParam(c.paramAtLength(s)), s, 1e-9);
  const pts = resampleCurve(c, 33);
  const gaps = pts.slice(1).map((p, i) => distance(p, pts[i]));
  near(Math.max(...gaps) / Math.min(...gaps), 1, 0.01, 'even spacing');
  // every resampled point is on the circle to within 0.02 mm
  for (const p of pts) near(Math.hypot(p[0], p[1]), r, 2e-5, 'on the circle');
});

test('coincident anchors do not produce NaN', () => {
  const c = buildCurve([[0, 0, 0], [0, 0, 0], [0, 0.1, 0]]);
  for (const t of [0, 0.5, 1, 1.5, 2]) assert.ok(c.point(t).every(Number.isFinite) && c.tangent(t).every(Number.isFinite));
});

test('fit: a smooth freehand arc becomes a few anchors within tolerance', () => {
  const stroke = [];
  for (let i = 0; i <= 200; i++) {
    const a = (i / 200) * 2.2;
    // an arc with a little hand wobble
    stroke.push([0.09 * Math.sin(a), 0.09 * Math.cos(a) + 0.0003 * Math.sin(i * 1.7), 0.02 * a]);
  }
  const fit = fitAnchors(stroke);
  assert.ok(fit.anchors.length >= 3 && fit.anchors.length <= 7, `anchors: ${fit.anchors.length}`);
  assert.ok(fit.error <= fit.tolerance, `error ${fit.error} within ${fit.tolerance}`);
  assert.deepEqual(fit.anchors[0], stroke[0]);
  assert.deepEqual(fit.anchors[fit.anchors.length - 1], stroke[200]);
  assert.equal(fit.corners.length, 0);
});

test('fit: a zigzag keeps its corner as a corner anchor', () => {
  const stroke = [];
  for (let i = 0; i <= 50; i++) stroke.push([0, -i * 0.002, 0.1]);
  for (let i = 1; i <= 50; i++) stroke.push([i * 0.0018, -0.1 + i * 0.0009, 0.1]);
  const fit = fitAnchors(stroke);
  assert.equal(fit.corners.length, 1, 'one corner');
  const corner = fit.anchors[fit.corners[0]];
  assert.ok(distance(corner, [0, -0.1, 0.1]) < 0.003, 'corner sits at the turn');
  assert.equal(fit.anchors.length, 3, 'two straight runs need 3 anchors');
});

test('fit: straight line and degenerate input', () => {
  assert.equal(fitAnchors([[0, 0, 0], [0, 0.05, 0], [0, 0.1, 0]]).anchors.length, 2);
  assert.equal(fitAnchors([[0, 0, 0], [0, 0, 0]]).anchors.length, 2);
  assert.throws(() => fitAnchors([[0, 0, 0]]), RangeError);
});

function checkFrames(frames, maxTurnDeg, label) {
  frames.forEach((f, i) => {
    near(length(f.normal), 1, 1e-9, `${label} unit normal ${i}`);
    near(length(f.side), 1, 1e-9, `${label} unit side ${i}`);
    near(dot(f.normal, f.tangent), 0, 1e-9, `${label} normal square to tangent ${i}`);
    near(distance(f.side, cross(f.tangent, f.normal)), 0, 1e-12, `${label} side ${i}`);
    if (i > 0) {
      const turn = Math.acos(Math.min(1, dot(f.normal, frames[i - 1].normal))) * 180 / Math.PI;
      assert.ok(turn < maxTurnDeg, `${label}: normal turns ${turn.toFixed(2)} deg between samples ${i - 1} and ${i}`);
    }
  });
}

test('frames: a planar curve keeps its normal in or square to the plane (no twist)', () => {
  const c = buildCurve([[0, 0, 0], [0.05, 0.08, 0], [0.12, 0.06, 0], [0.15, -0.05, 0]]);
  const pts = resampleCurve(c, 80), tans = pts.map((_, i) => c.tangentAtLength((c.length * i) / 79));
  const frames = transportFrames(pts, tans, { hint: [0, 0, 1] });
  checkFrames(frames, 1, 'planar');
  for (const f of frames) near(dot(f.normal, [0, 0, 1]), 1, 1e-9, 'normal stays along +Z');
});

test('frames: a helix comes back with the twist geometry demands, not more', () => {
  // closed-form check: around one turn of a helix the transported normal lags by 2*pi*(1 - sin(pitch))
  const R = 0.05, pitch = 0.03 / (2 * Math.PI), N = 400;
  const pts = [], tans = [];
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * 2 * Math.PI;
    pts.push([R * Math.cos(a), pitch * a, R * Math.sin(a)]);
    tans.push(unit([-R * Math.sin(a), pitch, R * Math.cos(a)]));
  }
  const frames = transportFrames(pts, tans, { hint: [0, 1, 0] });
  checkFrames(frames, 2, 'helix');
  const twist = Math.acos(Math.min(1, dot(frames[0].normal, frames[N].normal)));
  const expected = 2 * Math.PI * (1 - pitch / Math.hypot(R, pitch));
  near(twist, 2 * Math.PI - expected, 0.01, 'holonomy of one helix turn');
});

test('frames: a straight radial curve has a full frame at every sample', () => {
  const center = [0, 0.09, 0];
  const pts = [], tans = [];
  for (let i = 0; i <= 20; i++) { pts.push([0, 0.09, 0.1 + i * 0.01]); tans.push([0, 0, 1]); }
  const frames = transportFrames(pts, tans, { center, follow: 1 });
  checkFrames(frames, 0.01, 'radial');
});

test('frames: following the head, the normal points away from it where that is defined', () => {
  const center = [0, 0.09, 0];
  // runs over the top of the head from front to back, off the centre plane
  const anchors = [[0.03, 0.12, 0.1], [0.04, 0.19, 0.05], [0.04, 0.2, -0.03], [0.03, 0.15, -0.1]];
  const c = buildCurve(anchors);
  const pts = resampleCurve(c, 60), tans = pts.map((_, i) => c.tangentAtLength((c.length * i) / 59));
  const frames = transportFrames(pts, tans, { center, follow: 1 });
  checkFrames(frames, 8, 'follow');
  frames.forEach((f, i) => assert.ok(dot(f.normal, unit(sub(pts[i], center))) > 0.85, `faces away at ${i}`));
});

test('frames: a curve that turns from along the head to straight out stays continuous', () => {
  const center = [0, 0, 0];
  const anchors = [[0.1, 0, 0], [0.09, 0.05, 0], [0.11, 0.1, 0], [0.2, 0.18, 0], [0.3, 0.27, 0]];
  const c = buildCurve(anchors);
  const pts = resampleCurve(c, 200), tans = pts.map((_, i) => c.tangentAtLength((c.length * i) / 199));
  checkFrames(transportFrames(pts, tans, { center, follow: 1 }), 3, 'tangential to radial');
});

test('firstNormal falls back when the hint lies along the tangent', () => {
  const n = firstNormal([0, 0, 1], [0, 0, 5]);
  near(dot(n, [0, 0, 1]), 0, 1e-12);
  near(length(n), 1, 1e-12);
});
