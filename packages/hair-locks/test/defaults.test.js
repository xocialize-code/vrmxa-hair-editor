import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  fillDefaults, validateDocument, buildHair, writeHairGlb, HairDocumentError, MODULE_VERSION, FORMAT, VERSION,
  LOCK_DEFAULTS, WALL_DEFAULTS, STROKE_DEFAULTS, SPRING_DEFAULTS, SHARE_DEFAULTS, DEFAULT_HEAD_CENTER, DEFAULT_COLOR,
} from '../src/index.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const documents = () => {
  const out = [['demo/example.json', JSON.parse(read('demo/example.json'))]];
  for (const f of readdirSync(new URL('../fixtures/', import.meta.url))) if (f.endsWith('.json')) out.push([`fixtures/${f}`, JSON.parse(read(`fixtures/${f}`))]);
  out.push(['FORMAT.md example', JSON.parse(/```json\n([\s\S]*?)```/.exec(read('FORMAT.md'))[1])]);
  return out;
};
const glb = (doc) => Buffer.from(writeHairGlb(buildHair(doc)));
const stroke = (id, x, settings) => ({ id, anchors: [[x, 0.2, 0.05], [x, 0.12, 0.1], [x, 0.02, 0.11]], ...(settings ? { settings } : {}) });
const bare = (strokes) => ({ format: FORMAT, version: VERSION, groups: [{ id: 'g', strokes }] });

test('the module version is the one in package.json', () => {
  assert.equal(MODULE_VERSION, JSON.parse(read('package.json')).version);
});

test('fillDefaults: the filled document is valid and builds the same hair, byte for byte', () => {
  for (const [name, doc] of documents()) {
    const full = fillDefaults(doc);
    assert.deepEqual(validateDocument(full).errors, [], name);
    assert.ok(glb(doc).equals(glb(full)), `${name}: the hair changed`);
  }
});

test('fillDefaults: filling twice changes nothing more; the document given is left alone', () => {
  for (const [name, doc] of documents()) {
    const before = JSON.stringify(doc);
    const full = fillDefaults(doc);
    assert.deepEqual(fillDefaults(full), full, name);
    // nothing in the result is shared with the document given
    const scribble = (v) => { if (Array.isArray(v)) { v.forEach(scribble); v.push('x'); } else if (v && typeof v === 'object') { for (const k of Object.keys(v)) scribble(v[k]); v.scribbled = true; } };
    scribble(full);
    assert.equal(JSON.stringify(doc), before, name);
  }
});

test('fillDefaults: every default is written out, and the module version with it', () => {
  const full = fillDefaults({ format: FORMAT, version: VERSION, groups: [{
    id: 'g',
    locks: [{ id: 'l', anchors: [[-0.03, 0.2, 0.05], [-0.03, 0.1, 0.11], [0.03, 0.2, 0.05], [0.03, 0.1, 0.11]], curves: [{ anchors: [0, 1] }, { anchors: [2, 3] }] }],
    strokes: [stroke('s', 0.08)],
  }] });
  assert.equal(full.moduleVersion, MODULE_VERSION);
  assert.deepEqual(full.headCenter, [...DEFAULT_HEAD_CENTER]);
  const [g] = full.groups, [l] = g.locks, [s] = g.strokes;
  assert.equal(g.name, 'g');
  assert.deepEqual(g.color, { root: [...DEFAULT_COLOR.root], tip: [...DEFAULT_COLOR.tip] });
  assert.deepEqual(g.strokeChains, { ...SHARE_DEFAULTS });
  assert.equal(l.closed, false);
  assert.equal(l.mirror, false);
  assert.deepEqual(l.curves.map((c) => c.corners), [[], []]);
  assert.deepEqual(l.walls, [{ ...WALL_DEFAULTS }]);
  assert.deepEqual(s.corners, []);
  assert.equal(s.mirror, false);
  // whatever the default tables hold is in the document: a default added later cannot be missed
  const has = (obj, table, where) => { for (const k of Object.keys(table)) assert.deepEqual(obj[k], JSON.parse(JSON.stringify(table[k])), `${where}.${k}`); };
  has(l.settings, LOCK_DEFAULTS, 'lock settings');
  has(s.settings, STROKE_DEFAULTS, 'stroke settings');
  has(l.settings.spring, SPRING_DEFAULTS, 'lock spring');
  has(s.settings.spring, SPRING_DEFAULTS, 'stroke spring');
  assert.equal(s.settings.spring.shared, true);
  assert.equal('shared' in l.settings.spring, false, 'a lock has no "shared"');
});

test('fillDefaults: automatic spring values stay null; values that were set are kept', () => {
  const full = fillDefaults(bare([
    stroke('auto', 0.05),
    stroke('set', 0.09, { width: 0.03, profile: { start: 'flat', middle: 'crescent' }, taper: { tip: 0.5 }, spring: { hold: 0.1, joints: 2, hitRadius: 0.01, stiffness: 1.5, shared: false } }),
  ]));
  const [auto, set] = full.groups[0].strokes;
  assert.deepEqual([auto.settings.spring.hitRadius, auto.settings.spring.joints, auto.settings.spring.hold], [null, null, null]);
  assert.deepEqual(set.settings.spring, { stiffness: 1.5, gravityPower: 0, gravityDir: [0, -1, 0], dragForce: 0.4, hitRadius: 0.01, joints: 2, hold: 0.1, shared: false });
  assert.equal(set.settings.width, 0.03);
  assert.deepEqual(set.settings.taper, { start: STROKE_DEFAULTS.taper.start, tip: 0.5 });
  // a missing end profile is the start; a missing middle stays missing
  assert.deepEqual(set.settings.profile, { start: 'flat', middle: 'crescent', end: 'flat' });
  assert.deepEqual(fillDefaults(bare([stroke('p', 0.05, { profile: { start: 'round' } })])).groups[0].strokes[0].settings.profile, { start: 'round', end: 'round' });
  // a colour with a root only: the tip is the root
  const tinted = fillDefaults({ format: FORMAT, version: VERSION, groups: [{ id: 'g', color: { root: [0.1, 0.2, 0.3] } }] });
  assert.deepEqual(tinted.groups[0].color, { root: [0.1, 0.2, 0.3], tip: [0.1, 0.2, 0.3] });
  assert.deepEqual([tinted.groups[0].locks, tinted.groups[0].strokes], [[], []]);
});

test('fillDefaults: a document that is not valid is refused', () => {
  assert.throws(() => fillDefaults({ format: FORMAT, version: VERSION, groups: [{ id: 'g', surprise: 1 }] }), HairDocumentError);
  assert.throws(() => fillDefaults(null), HairDocumentError);
});

test('moduleVersion: text like 1.2.3 is accepted, anything else refused; building does not read it', () => {
  const doc = (moduleVersion) => ({ format: FORMAT, version: VERSION, moduleVersion, groups: [] });
  for (const good of ['0.2.0', '1.0.0', '12.34.56']) assert.deepEqual(validateDocument(doc(good)).errors, [], good);
  for (const bad of [2, '', 'v1.0.0', '1.2', '1.2.3.4', '01.2.3', '1.2.3-beta', null, '1'.repeat(8) + '.0.0']) {
    assert.equal(validateDocument(doc(bad)).errors[0]?.path, '.moduleVersion', String(bad));
  }
  const strokes = [stroke('a', 0.05), stroke('b', 0.06)];
  assert.ok(glb({ ...bare(strokes), moduleVersion: '9.9.9' }).equals(glb(bare(strokes))));
});

test('strokes share a chain when their spring settings are the same in effect, written out or not', () => {
  // the middle stroke writes the default stiffness out; the others leave it to the default
  const mixed = buildHair(bare([stroke('a', 0.05), stroke('b', 0.06, { spring: { stiffness: SPRING_DEFAULTS.stiffness } }), stroke('c', 0.07)]));
  assert.equal(mixed.stats.sharedChains, 1);
  assert.deepEqual(mixed.groups[0].pieces.map((p) => p.chain), ['a+2', 'a+2', 'a+2']);
  // a setting that differs still keeps a stroke apart
  const apart = buildHair(bare([stroke('a', 0.05), stroke('b', 0.06, { spring: { stiffness: 1.2 } }), stroke('c', 0.07)]));
  assert.deepEqual(apart.groups[0].pieces.map((p) => p.chain), ['a+1', 'b', 'a+1']);
});
