import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStroke, PROFILES, resolveProfiles, taperScale } from '../src/stroke.js';
import { placeRows } from '../src/rows.js';
import { checkMesh, checkUVs, signedVolume, position, normal } from './helpers.js';

const HEAD = [0, 0.09, 0];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// A stroke lying on the head, from the crown down the right side.
const onHead = { anchors: [[0.02, 0.2, 0.02], [0.08, 0.17, 0.03], [0.11, 0.1, 0.03], [0.115, 0.02, 0.02]] };

// The frame of the earlier strand code (testing-ground hairDesign.js, strandMesh), restated here so
// its failure can be shown: "outward" is taken from the head centre at every point on its own.
function legacyAcross(path, centre, i) {
  const n = path.length;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const T = norm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)]));
  let out = sub(path[i], centre);
  out = norm(sub(out, T.map((v) => v * dot(out, T))));
  return norm(cross(T, out));
}

test('rows: straight run is evenly spaced, a bend gets more loops than a straight of the same length', () => {
  const straight = Array.from({ length: 101 }, (_, i) => [0, 0, i * 0.0024]);
  const rows = placeRows([straight], { spacing: 0.012, bend: 18 });
  assert.equal(rows.length, 21, '24 cm at 12 mm is 20 intervals');
  const gaps = rows.slice(1).map((x, i) => x - rows[i]);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 1e-9);
  // same length bent into a half circle
  const r = 0.24 / Math.PI;
  const arc = Array.from({ length: 101 }, (_, i) => [r * Math.cos((Math.PI * i) / 100), r * Math.sin((Math.PI * i) / 100), 0]);
  const bent = placeRows([arc], { spacing: 0.012, bend: 18 });
  assert.equal(bent.length, 31, '20 for length plus 10 for 180 degrees of turn');
});

test('stroke: flat ribbon on the head is a clean quad strip with UVs and normals facing away from the head', () => {
  const mesh = buildStroke({ ...onHead, settings: { profile: 'flat', taper: { start: 0.5, tip: 0.2 } } }, { headCenter: HEAD });
  const info = checkMesh(mesh, 'ribbon');
  checkUVs(mesh, 'ribbon');
  assert.equal(info.tris, 0);
  assert.equal(info.quads, mesh.rows - 1, 'one quad per loop interval');
  assert.equal(mesh.curveVerts.length, 2);
  assert.equal(mesh.curveVerts[0].length, mesh.curveVerts[1].length, 'both edges have the same number of loops');
  for (let i = 0; i < mesh.vertexCount; i++) {
    const p = position(mesh, i), n = normal(mesh, i);
    const away = [p[0] - HEAD[0], p[1] - HEAD[1], p[2] - HEAD[2]];
    assert.ok(n[0] * away[0] + n[1] * away[1] + n[2] * away[2] > 0, `normal ${i} faces away from the head`);
  }
  // u is 0 on one edge and 1 on the other
  assert.equal(mesh.uvs[mesh.curveVerts[0][3] * 2], 0);
  assert.equal(mesh.uvs[mesh.curveVerts[1][3] * 2], 1);
});

test('stroke: width, taper and tip collapse', () => {
  const settings = { profile: 'flat', width: 0.02, taper: { start: 0.5, tip: 0.25 }, tip: 'open', lift: 0 };
  const mesh = buildStroke({ ...onHead, settings }, { headCenter: HEAD });
  const widthAt = (r) => dist(position(mesh, mesh.curveVerts[0][r]), position(mesh, mesh.curveVerts[1][r]));
  const last = mesh.rows - 1;
  assert.ok(Math.abs(widthAt(0) - 0.02) < 1e-6, 'full width at the root');
  assert.ok(Math.abs(widthAt(last) - 0.005) < 1e-6, 'tip is 25 % of the width');
  for (let r = 1; r <= last; r++) assert.ok(widthAt(r) <= widthAt(r - 1) + 1e-6, 'width never grows');
  assert.equal(taperScale(0.3, { start: 0.5, tip: 0.25 }), 1);

  const pointed = buildStroke({ ...onHead, settings: { ...settings, tip: 'point' } }, { headCenter: HEAD });
  const info = checkMesh(pointed, 'pointed ribbon');
  assert.equal(info.tris, 1, 'the last quad became one triangle');
  assert.equal(info.quads, pointed.rows - 2);
});

test('stroke: closed profiles make a tube; capped it is sealed and faces outward', () => {
  for (const profile of ['diamond', 'triangle', 'round']) {
    const open = buildStroke({ ...onHead, settings: { profile, thickness: 0.012 } }, { headCenter: HEAD });
    const a = checkMesh(open, `${profile} open`);
    assert.equal(a.boundaryEdges, 2 * PROFILES[profile].points.length, 'two open rims');
    checkUVs(open, profile);

    const capped = buildStroke({ ...onHead, settings: { profile, thickness: 0.012, root: 'cap', tip: 'cap' } }, { headCenter: HEAD });
    const b = checkMesh(capped, `${profile} capped`);
    assert.equal(b.boundaryEdges, 0, `${profile}: watertight when capped`);
    assert.ok(capped.sealed);
    assert.ok(signedVolume(capped) > 0, `${profile}: faces point outward`);

    const pointed = buildStroke({ ...onHead, settings: { profile, thickness: 0.012, root: 'cap', tip: 'point' } }, { headCenter: HEAD });
    const c = checkMesh(pointed, `${profile} pointed`);
    assert.equal(c.boundaryEdges, 0, `${profile}: watertight with a pointed tip`);
    assert.ok(signedVolume(pointed) > 0);
  }
});

test('stroke: twist turns the profile by the asked amount', () => {
  const straight = { anchors: [[0.12, 0.1, 0], [0.12, 0.0, 0], [0.12, -0.1, 0]] };
  const settings = { profile: 'flat', width: 0.02, twist: 0.5, twistStart: 0, taper: { start: 1, tip: 1 }, lift: 0 };
  const mesh = buildStroke({ ...straight, settings }, { headCenter: HEAD });
  checkMesh(mesh, 'twisted ribbon');
  const edge = (r) => { const a = position(mesh, mesh.curveVerts[0][r]), b = position(mesh, mesh.curveVerts[1][r]); return [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; };
  const e0 = edge(0), e1 = edge(mesh.rows - 1);
  const cos = (e0[0] * e1[0] + e0[1] * e1[1] + e0[2] * e1[2]) / (0.02 * 0.02);
  assert.ok(Math.abs(cos + 1) < 1e-6, `half a turn reverses the edge (cos ${cos})`);
});

test('stroke: start, middle and end profiles blend; mismatched kinds are refused', () => {
  const mesh = buildStroke({ ...onHead, settings: { profile: { start: 'round', middle: 'diamond', end: 'triangle' }, thickness: 0.015, root: 'cap', tip: 'cap' } }, { headCenter: HEAD });
  const info = checkMesh(mesh, 'blended');
  assert.equal(info.boundaryEdges, 0);
  assert.equal(resolveProfiles({ start: 'round', end: 'triangle' }).count, 8);
  assert.throws(() => resolveProfiles({ start: 'flat', end: 'round' }), RangeError);
});

test('stroke: a strand that runs straight out from the head keeps its full width (the earlier frame collapses)', () => {
  // exactly radial, along +Z from the head centre: forehead outwards
  const path = Array.from({ length: 21 }, (_, i) => [HEAD[0], HEAD[1], 0.1 + i * 0.006]);

  // the earlier frame: the across vector has no length at any point, so the ribbon has no width
  for (let i = 0; i < path.length; i++) {
    const a = legacyAcross(path, HEAD, i);
    assert.equal(Math.hypot(a[0], a[1], a[2]), 0, `earlier frame collapses at point ${i}`);
  }

  // ours: full width at every loop
  const settings = { profile: 'flat', width: 0.02, taper: { start: 1, tip: 1 }, lift: 0 };
  const mesh = buildStroke({ anchors: [path[0], path[10], path[20]], settings }, { headCenter: HEAD });
  checkMesh(mesh, 'radial ribbon');
  for (let r = 0; r < mesh.rows; r++) {
    const w = dist(position(mesh, mesh.curveVerts[0][r]), position(mesh, mesh.curveVerts[1][r]));
    assert.ok(Math.abs(w - 0.02) < 1e-6, `width at loop ${r} is ${w}`);
  }
});

test('stroke: radial in a slanted direction, the earlier frame is noise; ours stays steady', () => {
  const dir = [0.36, 0.48, 0.8];
  const path = Array.from({ length: 21 }, (_, i) => HEAD.map((c, k) => c + dir[k] * (0.1 + i * 0.006)));
  // the earlier frame normalises rounding error: its across vector is either nothing or jumps about
  let legacyWorst = 0, legacyCollapsed = 0;
  for (let i = 1; i < path.length; i++) {
    const a = legacyAcross(path, HEAD, i - 1), b = legacyAcross(path, HEAD, i);
    const la = Math.hypot(...a), lb = Math.hypot(...b);
    if (la === 0 || lb === 0) { legacyCollapsed++; continue; }
    legacyWorst = Math.max(legacyWorst, Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180 / Math.PI);
  }
  assert.ok(legacyCollapsed > 0 || legacyWorst > 30, `earlier frame: ${legacyCollapsed} collapsed, worst turn ${legacyWorst.toFixed(1)} deg`);

  const settings = { profile: 'flat', width: 0.02, taper: { start: 1, tip: 1 }, lift: 0 };
  const mesh = buildStroke({ anchors: [path[0], path[10], path[20]], settings }, { headCenter: HEAD });
  checkMesh(mesh, 'slanted radial ribbon');
  let worst = 0;
  const edge = (r) => { const a = position(mesh, mesh.curveVerts[0][r]), b = position(mesh, mesh.curveVerts[1][r]); return [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; };
  for (let r = 0; r < mesh.rows; r++) {
    const e = edge(r);
    assert.ok(Math.abs(Math.hypot(...e) - 0.02) < 1e-6, `width at loop ${r}`);
    if (r) { const q = edge(r - 1); worst = Math.max(worst, Math.acos(Math.min(1, (e[0] * q[0] + e[1] * q[1] + e[2] * q[2]) / 0.0004)) * 180 / Math.PI); }
  }
  assert.ok(worst < 1, `our ribbon turns at most ${worst.toFixed(3)} deg between loops`);
});

test('stroke: a strand that leaves the head and turns straight out stays whole', () => {
  // lies on the scalp, then flicks straight outward: tangential first, radial at the end
  const anchors = [[0.0, 0.2, 0.03], [0.0, 0.17, 0.09], [0.0, 0.13, 0.115], [0.0, 0.16, 0.2], [0.0, 0.2, 0.3]];
  const mesh = buildStroke({ anchors, settings: { profile: 'flat', width: 0.02, taper: { start: 1, tip: 1 } } }, { headCenter: HEAD });
  checkMesh(mesh, 'flick');
  for (let r = 0; r < mesh.rows; r++) {
    const w = dist(position(mesh, mesh.curveVerts[0][r]), position(mesh, mesh.curveVerts[1][r]));
    assert.ok(Math.abs(w - 0.02) < 1e-6, `width at loop ${r}`);
  }
});
