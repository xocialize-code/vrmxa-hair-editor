// Phase 5: the rig (bones, weights, springs), the GLB hair item and the .vrmxa item, and the item opened again.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newDocument, addCurve, addCurveFrom, appendAnchor, addWall, addCrown, serializeDocument } from '../src/core/document.js';
import { convertDocument } from '../src/core/convert.js';
import { placeCrown } from '../src/core/crown.js';
import { rigDocument, colorRamp } from '../src/core/rig.js';
import { hairGlb, hairItem, documentFromItem, DOCUMENT_EXTENSION } from '../src/core/export.js';
import { parseGlb } from '@vrmxa-core/glb.js';
import { checkItem } from '@vrmxa-core/checker.js';
import { mergeWorn } from '@vrmxa-core/closet/avatar.js';
import { prepareItemModel } from '@vrmxa-core/closet/fit.js';
import { readItem } from '@vrmxa-core/vrmxw.js';

const META = { authors: ['Hair Editor tests'], licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };
const col = (x, n, len, z = 0.08) => Array.from({ length: n }, (_, i) => [x + 0.002 * i, 0.18 - (len * i) / (n - 1), z]);

function plainLock() {
  const doc = newDocument();
  const a = addCurve(doc, col(0.03, 4, 0.2)), b = addCurve(doc, col(0.06, 4, 0.2));
  addWall(doc, a.id, b.id, { segs: 2 });
  return doc;
}
// lock A 24 cm; lock B about 21 cm sharing A's second curve for two spans, then parting from it for 6 cm
function forkDoc() {
  const doc = newDocument();
  const a1 = addCurve(doc, col(0.03, 4, 0.24)), a2 = addCurve(doc, col(0.06, 4, 0.24));
  addWall(doc, a1.id, a2.id);
  const b1 = addCurveFrom(doc, a2.anchors[0]);
  b1.anchors.push(a2.anchors[1], a2.anchors[2]);
  appendAnchor(doc, b1.id, [0.1, -0.035, 0.085]);
  const b2 = addCurve(doc, [[0.09, 0.18, 0.08], [0.1, 0.11, 0.082], [0.11, 0.04, 0.085], [0.12, -0.035, 0.088]]);
  addWall(doc, b1.id, b2.id);
  return doc;
}
// a fringe lock crossing the middle of the head, in a mirrored group
function mirroredDoc() {
  const doc = newDocument();
  doc.groups[0].sym = true;
  // its inner curve lies on the mirror plane, so it welds to its mirror image there
  const a = addCurve(doc, col(0, 4, 0.12, 0.1).map((p) => [0, p[1], p[2]])), b = addCurve(doc, col(0.04, 4, 0.12, 0.1));
  addWall(doc, a.id, b.id, { segs: 2 });
  return doc;
}
function crownDoc() {
  const doc = newDocument();
  const { crown } = addCrown(doc, placeCrown({ scale: 0.0125, back: [0, 0.17, -0.1] }), { step: 0.0094 });
  const low = doc.curves.find((c) => c.id === crown.low);
  const mk = (a) => { const c = addCurveFrom(doc, a); const p = doc.anchors[a]; appendAnchor(doc, c.id, [p[0] * 1.15, p[1] - 0.06, p[2] * 1.1]); appendAnchor(doc, c.id, [p[0] * 1.25, p[1] - 0.14, p[2] * 1.15]); return c; };
  addWall(doc, mk(low.anchors[2]).id, mk(low.anchors[3]).id, { segs: 3 });
  return doc;
}

const skinOf = (m, i) => {
  const s = new Map();
  for (let q = 0; q < 4; q++) if (m.skinWeight[i * 4 + q] > 0) s.set(m.skinIndex[i * 4 + q], +m.skinWeight[i * 4 + q].toFixed(4));
  return [...s.entries()].sort((a, b) => a[0] - b[0]);
};
// vertices at the same place must carry the same skin, or the surface tears open when the springs move
function cracks(hair) {
  let bad = 0;
  for (const g of hair.groups) {
    const m = g.mesh, at = new Map();
    for (let i = 0; i < m.vertexCount; i++) {
      const key = [0, 1, 2].map((c) => Math.round(m.positions[i * 3 + c] / 2e-5)).join(',');
      const skin = JSON.stringify(skinOf(m, i));
      if (at.has(key)) { cracks.pairs++; if (at.get(key) !== skin) bad++; } else at.set(key, skin);
    }
  }
  return bad;
}
cracks.pairs = 0;
const sums = (m) => Array.from({ length: m.vertexCount }, (_, i) => m.skinWeight[i * 4] + m.skinWeight[i * 4 + 1] + m.skinWeight[i * 4 + 2] + m.skinWeight[i * 4 + 3]);

describe('the rig', () => {
  it('rigs the very mesh conversion makes, one chain per lock, weights summing to one', () => {
    const doc = plainLock();
    const hair = rigDocument(doc);
    const [c] = convertDocument(doc);
    const [g] = hair.groups;
    expect(g.mesh.vertexCount).toBe(c.pos.length);
    expect(g.mesh.indices.length / 3).toBe(c.quads * 2 + c.tris);
    expect(hair.rig.springs).toHaveLength(1);
    expect(hair.rig.joints.length).toBeGreaterThan(2);
    for (const s of sums(g.mesh)) expect(s).toBeCloseTo(1, 5);
    // the root follows the head; the tip follows the chain
    const ys = Array.from({ length: g.mesh.vertexCount }, (_, i) => g.mesh.positions[i * 3 + 1]);
    const top = ys.indexOf(Math.max(...ys)), bottom = ys.indexOf(Math.min(...ys));
    expect(skinOf(g.mesh, top)).toEqual([[0, 1]]);
    expect(skinOf(g.mesh, bottom)[0][0]).toBeGreaterThan(0);
    expect(g.mesh.uvs.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it('makes a fork a tree of chains: the branch hangs from a moving joint of its host, and nothing cracks', () => {
    const hair = rigDocument(forkDoc());
    expect(hair.rig.springs).toHaveLength(2);
    const [host, branch] = hair.rig.springs;
    const first = hair.rig.joints[branch.joints[0].joint];
    const hostMoving = host.joints.slice(0, -1).map((j) => j.joint);
    expect([0, ...hostMoving]).toContain(first.parent);
    cracks.pairs = 0;
    expect(cracks(hair)).toBe(0);
    expect(cracks.pairs).toBe(0); // the trunk: the branch's vertices on the host's are stitched into one at conversion
  });

  it('mirrors a fork: the mirrored branch hangs from the mirrored host, and nothing cracks', () => {
    const doc = forkDoc();
    doc.groups[0].sym = true;
    const hair = rigDocument(doc);
    expect(hair.rig.springs.map((s) => s.name)).toEqual(['HairLock 01', 'HairLock 01m', 'HairLock 02', 'HairLock 02m']);
    const firstOf = (s) => hair.rig.joints[s.joints[0].joint];
    const [, hostM, , branchM] = hair.rig.springs;
    expect(hostM.joints.slice(0, -1).map((j) => j.joint)).toContain(firstOf(branchM).parent);
    // a mirrored group is welded whole (convert.js), so the trunk's coinciding vertices merge into one, their
    // weights averaged: the host's and the branch's trunk weights are the same, so nothing to crack
    expect(cracks(hair)).toBe(0);
  });

  it('lets a branch too short for a chain follow its host past the fork, not the head', () => {
    const doc = newDocument();
    const a1 = addCurve(doc, col(0.03, 4, 0.18)), a2 = addCurve(doc, col(0.06, 4, 0.18));
    addWall(doc, a1.id, a2.id);
    const b1 = addCurveFrom(doc, a2.anchors[0]);
    b1.anchors.push(a2.anchors[1], a2.anchors[2]);
    appendAnchor(doc, b1.id, [0.1, 0.04, 0.085]); // 2 cm past the fork
    const b2 = addCurve(doc, [[0.09, 0.18, 0.08], [0.1, 0.13, 0.082], [0.11, 0.08, 0.085], [0.12, 0.04, 0.088]]);
    addWall(doc, b1.id, b2.id);
    const hair = rigDocument(doc);
    expect(hair.rig.springs).toHaveLength(1);
    const m = hair.groups[0].mesh;
    // the branch's tip (its lowest vertex near x = 0.11) is carried by a chain joint
    let tip = -1;
    for (let i = 0; i < m.vertexCount; i++) if (m.positions[i * 3] > 0.095 && (tip < 0 || m.positions[i * 3 + 1] < m.positions[tip * 3 + 1])) tip = i;
    expect(skinOf(m, tip).some(([j]) => j > 0)).toBe(true);
    expect(cracks(hair)).toBe(0);
  });

  it('mirrors chains for a mirrored group and shares the weights of both sides on the plane', () => {
    const hair = rigDocument(mirroredDoc());
    expect(hair.rig.springs).toHaveLength(2);
    const names = hair.rig.springs.map((s) => s.name);
    expect(names[1]).toBe(`${names[0]}m`);
    const [a, b] = hair.rig.springs.map((s) => hair.rig.joints[s.joints[0].joint].position);
    expect(b[0]).toBeCloseTo(-a[0], 6);
    const [g] = hair.groups;
    const m = g.mesh;
    let shared = 0;
    for (let i = 0; i < m.vertexCount; i++) if (Math.abs(m.positions[i * 3]) < 1e-6 && skinOf(m, i).length >= 2) shared++;
    expect(shared).toBeGreaterThan(0);
    expect(cracks(hair)).toBe(0);
  });

  it('keeps a crown on the head and a lock leaving its connector meets it without cracks', () => {
    const hair = rigDocument(crownDoc());
    expect(hair.rig.springs.length).toBeGreaterThanOrEqual(1);
    expect(cracks(hair)).toBe(0);
  });

  it('turns a group colour into the writer\'s ramp', () => {
    expect(colorRamp('#ff8000')).toEqual({ root: [0.8, 0.8 * (128 / 255), 0], tip: [1, 128 / 255, 0] });
  });
});

describe('the hair item', () => {
  it('writes a GLB with the chains as springs under the head bone', () => {
    const { glb, hair } = hairGlb(forkDoc());
    const { json } = parseGlb(glb);
    expect(json.extensions.VRMC_springBone.springs).toHaveLength(2);
    expect(json.nodes[0].name).toBe('J_Bip_C_Head');
    expect(json.skins[0].joints).toHaveLength(hair.rig.joints.length);
  });

  it('writes a .vrmxw that the reference checker passes, and opens it again', async () => {
    const doc = forkDoc();
    const { bytes, item } = await hairItem(doc, { meta: META, name: 'Fork test' });
    expect(item.manifest.type).toBe('hair');
    expect(item.manifest.extensions[DOCUMENT_EXTENSION].editor).toBeTruthy();
    expect(item.manifest.origin.credit).toContain('catarackta');
    const problems = await checkItem(bytes);
    expect(problems.filter((p) => p.severity === 'error')).toEqual([]);
    const back = await documentFromItem(bytes);
    expect(back.ok).toBe(true);
    expect(serializeDocument(back.document)).toBe(serializeDocument(doc));
  });

  it('refuses an item without authors or licence, and an item with no editor document', async () => {
    await expect(hairItem(forkDoc(), { meta: { authors: [] } })).rejects.toThrow(/authors/);
    expect((await documentFromItem(new Uint8Array([1, 2, 3]))).ok).toBe(false);
  });
});

// Spec, the body: not in this repository (VRM Public License 1.0), so this runs where a checkout or $VRMXA_SPEC_VRM is
const here = path.dirname(fileURLToPath(import.meta.url));
const specPath = [process.env.VRMXA_SPEC_VRM, path.resolve(here, '../public/models/spec.vrm')].find((p) => p && fs.existsSync(p));
describe.skipIf(!specPath)('on Spec (needs spec.vrm: npm run spec)', () => {
  it('merges onto Spec with its springs, hanging from Spec\'s head bone', async () => {
    const spec = new Uint8Array(fs.readFileSync(specPath));
    const { glb } = hairGlb(forkDoc(), { body: spec });
    const merged = mergeWorn(spec, { hair: { model: glb, humanBones: { head: 0 } } });
    const bytes = merged.bytes || merged.glb || merged;
    const before = parseGlb(spec).json, after = parseGlb(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).json;
    const springs = (j) => j.extensions?.VRMC_springBone?.springs?.length || 0;
    expect(springs(after)).toBe(springs(before) + 2);
    const head = before.extensions.VRMC_vrm.humanoid.humanBones.head.node;
    const lock = after.nodes.findIndex((n) => n.name === 'HairLock_01_00');
    expect(lock).toBeGreaterThan(-1);
    const parentOf = (i) => after.nodes.findIndex((n) => (n.children || []).includes(i));
    expect(after.nodes[parentOf(lock)].name).toBe(before.nodes[head].name);
  });

  it('is worn the way the studio wears an item: read, prepared, merged', async () => {
    const spec = new Uint8Array(fs.readFileSync(specPath));
    const { bytes } = await hairItem(forkDoc(), { body: spec, meta: META });
    const warnings = (await checkItem(bytes)).filter((p) => p.severity !== 'error');
    expect(warnings.filter((p) => p.severity === 'warning')).toEqual([]);
    const item = await readItem(bytes);
    const model = item.entries.get(item.manifest.model.file);
    const prepared = prepareItemModel(model, item.manifest);
    const merged = mergeWorn(spec, { hair: { model, humanBones: prepared.humanBones, prepared } });
    const after = parseGlb(merged).json, before = parseGlb(spec).json;
    expect(after.extensions.VRMC_springBone.springs.length).toBe(before.extensions.VRMC_springBone.springs.length + 2);
  });
});
