import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateDocument, parseDocument, assertDocument, emptyDocument, HairDocumentError, LIMITS, FORMAT, VERSION } from '../src/document.js';
import { createHairBuilder, buildHair } from '../src/build.js';
import { checkMesh, checkUVs } from './helpers.js';

const FIXTURES = ['fringe', 'twisted-tube', 'mirrored-pair', 'radial-stroke', 'stroke-bundle'];
const text = (name) => readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8');
const fixture = (name) => JSON.parse(text(name));
const demo = () => JSON.parse(readFileSync(new URL('../demo/example.json', import.meta.url), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));

test('fixtures: every document is valid and every piece is a clean mesh', () => {
  for (const name of [...FIXTURES, 'demo']) {
    const doc = name === 'demo' ? demo() : fixture(name);
    const check = validateDocument(doc);
    assert.deepEqual(check.errors, [], name);
    const hair = buildHair(doc);
    assert.ok(hair.stats.pieces > 0);
    for (const g of hair.groups) {
      for (const piece of g.pieces) {
        const label = `${name}/${piece.id}`;
        checkMesh(piece.mesh, label);
        checkUVs(piece.mesh, label);
        // equal loop counts across the piece's curves
        for (const column of piece.mesh.curveVerts) assert.equal(column.length, piece.mesh.rows, `${label}: every curve has ${piece.mesh.rows} loops`);
      }
      // the joined group mesh is the pieces end to end
      assert.equal(g.mesh.vertexCount, g.pieces.reduce((n, p) => n + p.mesh.vertexCount, 0));
      for (const i of g.mesh.indices) assert.ok(i < g.mesh.vertexCount);
    }
  }
});

test('fixtures: what each one is', () => {
  const fringe = buildHair(fixture('fringe')).groups[0].pieces;
  assert.equal(fringe.length, 5);
  assert.ok(fringe.every((p) => p.kind === 'lock' && !p.mesh.closed && p.mesh.tris.length === 0), 'five flat cards, quads only');
  const tube = buildHair(fixture('twisted-tube')).groups[0].pieces[0].mesh;
  assert.ok(tube.closed && tube.sealed, 'a sealed tube');
  assert.equal(tube.tris.length, 0, 'quads only, caps and merges included');
  assert.equal(buildHair(fixture('mirrored-pair')).stats.pieces, 5);
  assert.equal(buildHair(fixture('radial-stroke')).groups[0].pieces.length, 3);
});

test('validator: the empty document is valid; parse accepts fixture text', () => {
  assert.ok(validateDocument(emptyDocument()).ok);
  for (const name of FIXTURES) assert.ok(parseDocument(text(name)).ok, name);
  assert.equal(assertDocument(fixture('fringe')).format, FORMAT);
});

// each entry: a description and a function that damages a valid document (or returns a replacement)
const REJECTIONS = [
  ['not an object', () => 'hair'],
  ['null', () => null],
  ['an array', () => []],
  ['a class instance', (d) => Object.assign(new (class Doc {})(), d)],
  ['wrong format name', (d) => { d.format = 'hair'; }],
  ['a later version', (d) => { d.version = VERSION + 1; }],
  ['version as text', (d) => { d.version = '1'; }],
  ['missing groups', (d) => { delete d.groups; }],
  ['unknown top-level key', (d) => { d.script = 'alert(1)'; }],
  ['unknown key in a lock', (d) => { d.groups[0].locks[0].onload = 'x'; }],
  ['unknown key in settings', (d) => { d.groups[0].locks[0].settings = { tipp: 'cap' }; }],
  ['__proto__ as a key', () => JSON.parse(`{"format":"${FORMAT}","version":1,"groups":[],"__proto__":{"x":1}}`)],
  ['head centre off the centre plane', (d) => { d.headCenter = [0.01, 0.09, 0]; }],
  ['too many groups', (d) => { d.groups = Array.from({ length: LIMITS.maxGroups + 1 }, (_, i) => ({ id: `g${i}` })); }],
  ['too many locks in a group', (d) => { const l = d.groups[0].locks[0]; d.groups[0].locks = Array.from({ length: LIMITS.maxLocksPerGroup + 1 }, (_, i) => ({ ...clone(l), id: `l${i}` })); }],
  ['group without an id', (d) => { delete d.groups[0].id; }],
  ['id with a space', (d) => { d.groups[0].id = 'my group'; }],
  ['id too long', (d) => { d.groups[0].id = 'x'.repeat(LIMITS.maxIdLength + 1); }],
  ['id with the mirror marker', (d) => { d.groups[0].locks[0].id = 'a~m'; }],
  ['two locks with one id', (d) => { d.groups[0].locks[1].id = d.groups[0].locks[0].id; }],
  ['name too long', (d) => { d.groups[0].name = 'n'.repeat(LIMITS.maxNameLength + 1); }],
  ['colour out of range', (d) => { d.groups[0].color.root = [1.2, 0, 0]; }],
  ['colour with two channels', (d) => { d.groups[0].color.root = [0.2, 0.1]; }],
  ['anchor with NaN', (d) => { d.groups[0].locks[0].anchors[0][1] = NaN; }],
  ['anchor with Infinity', (d) => { d.groups[0].locks[0].anchors[0][1] = Infinity; }],
  ['anchor as text', (d) => { d.groups[0].locks[0].anchors[0] = '0,0,0'; }],
  ['anchor with a hole in it', (d) => { delete d.groups[0].locks[0].anchors[0][1]; }],
  ['a list of locks with a hole in it', (d) => { delete d.groups[0].locks[1]; }],
  ['anchor with four numbers', (d) => { d.groups[0].locks[0].anchors[0].push(1); }],
  ['anchor far from the head', (d) => { d.groups[0].locks[0].anchors[0][0] = LIMITS.maxCoordinate + 0.1; }],
  ['too many anchors in a lock', (d) => { d.groups[0].locks[0].anchors = Array.from({ length: LIMITS.maxAnchorsPerLock + 1 }, (_, i) => [0, i * 0.001, 0]); }],
  ['lock with one curve', (d) => { d.groups[0].locks[0].curves.pop(); }],
  ['too many curves', (d) => { const c = d.groups[0].locks[0].curves[0]; d.groups[0].locks[0].curves = Array.from({ length: LIMITS.maxCurvesPerLock + 1 }, () => clone(c)); }],
  ['curve with one anchor', (d) => { d.groups[0].locks[0].curves[0].anchors = [0]; }],
  ['curve pointing past the anchor list', (d) => { d.groups[0].locks[0].curves[0].anchors[1] = 999; }],
  ['curve with a negative reference', (d) => { d.groups[0].locks[0].curves[0].anchors[1] = -1; }],
  ['curve with a fractional reference', (d) => { d.groups[0].locks[0].curves[0].anchors[1] = 1.5; }],
  ['curve that repeats an anchor in place', (d) => { const a = d.groups[0].locks[0].curves[0].anchors; a[1] = a[0]; }],
  ['two anchors on top of each other', (d) => { const l = d.groups[0].locks[0]; l.anchors[l.curves[0].anchors[1]] = [...l.anchors[l.curves[0].anchors[0]]]; }],
  ['corner at the end of a curve', (d) => { d.groups[0].locks[0].curves[0].corners = [0]; }],
  ['corner listed twice', (d) => { d.groups[0].locks[0].curves[0].corners = [1, 1]; }],
  ['wrong number of walls', (d) => { d.groups[0].locks[0].walls = [{}, {}, {}]; }],
  ['columns not a whole number', (d) => { d.groups[0].locks[0].walls[0].columns = 2.5; }],
  ['columns over the limit', (d) => { d.groups[0].locks[0].walls[0].columns = LIMITS.maxColumns + 1; }],
  ['bulge out of range', (d) => { d.groups[0].locks[0].walls[0].bulge = 0.8; }],
  ['closed is not a boolean', (d) => { d.groups[0].locks[0].closed = 'yes'; }],
  ['mirror is not a boolean', (d) => { d.groups[0].locks[0].mirror = 1; }],
  ['two-curve closed lock with a flat wall', (d) => { const l = d.groups[0].locks[0]; l.closed = true; l.walls = [{ bulge: 0.2 }, { bulge: 0 }]; }],
  ['spacing too small', (d) => { d.groups[0].locks[0].settings = { spacing: 0.00001 }; }],
  ['bend too small', (d) => { d.groups[0].locks[0].settings = { bend: 0 }; }],
  ['unknown tip mode', (d) => { d.groups[0].locks[0].settings = { tip: 'fan' }; }],
  ['taper with an unknown key', (d) => { d.groups[0].locks[0].settings = { taper: { start: 0.5, end: 0.2 } }; }],
  ['stroke chains: unknown mode', (d) => { d.groups[0].strokeChains = { mode: 'all' }; }],
  ['stroke chains: size of 1', (d) => { d.groups[0].strokeChains = { size: 1 }; }],
  ['stroke chains: fractional size', (d) => { d.groups[0].strokeChains = { size: 2.5 }; }],
  ['stroke chains: reach out of range', (d) => { d.groups[0].strokeChains = { reach: 5 }; }],
  ['stroke chains: unknown key', (d) => { d.groups[0].strokeChains = { mode: 'shared', perChain: 3 }; }],
  ['a lock asking to share a chain', (d) => { d.groups[0].locks[0].settings = { spring: { shared: true } }; }],
  ['a stroke with shared as text', (d) => { d.groups[0].strokes = [{ id: 's', anchors: [[0, 0.2, 0.1], [0, 0.1, 0.12]], settings: { spring: { shared: 'no' } } }]; }],
  ['stiffness out of range', (d) => { d.groups[0].locks[0].settings = { spring: { stiffness: 99 } }; }],
  ['gravity direction of zero length', (d) => { d.groups[0].locks[0].settings = { spring: { gravityDir: [0, 0, 0] } }; }],
  ['too many joints', (d) => { d.groups[0].locks[0].settings = { spring: { joints: 40 } }; }],
  ['stroke with one anchor', (d) => { d.groups[0].strokes = [{ id: 's', anchors: [[0, 0.2, 0.1]] }]; }],
  ['stroke with an unknown profile', (d) => { d.groups[0].strokes = [{ id: 's', anchors: [[0, 0.2, 0.1], [0, 0.1, 0.12]], settings: { profile: 'star' } }]; }],
  ['stroke blending an open and a closed profile', (d) => { d.groups[0].strokes = [{ id: 's', anchors: [[0, 0.2, 0.1], [0, 0.1, 0.12]], settings: { profile: { start: 'flat', end: 'round' } } }]; }],
  ['custom profile with too many points', (d) => { d.groups[0].strokes = [{ id: 's', anchors: [[0, 0.2, 0.1], [0, 0.1, 0.12]], settings: { profile: { closed: true, points: Array.from({ length: LIMITS.maxProfilePoints + 1 }, (_, i) => [Math.cos(i), Math.sin(i)]) } } }]; }],
  ['closed custom profile with two points', (d) => { d.groups[0].strokes = [{ id: 's', anchors: [[0, 0.2, 0.1], [0, 0.1, 0.12]], settings: { profile: { closed: true, points: [[0, 0], [0.5, 0]] } } }]; }],
  ['stroke width out of range', (d) => { d.groups[0].strokes = [{ id: 's', anchors: [[0, 0.2, 0.1], [0, 0.1, 0.12]], settings: { width: 5 } }]; }],
  ['stroke id reused from a lock', (d) => { d.groups[0].strokes = [{ id: d.groups[0].locks[0].id, anchors: [[0, 0.2, 0.1], [0, 0.1, 0.12]] }]; }],
  ['hair that would be too large', (d) => {
    // 512 long strokes at the finest spacing with a 16-point profile, mirrored
    const pts = Array.from({ length: 24 }, (_, i) => [0.1, 1.5 - i * 0.12, 0.1]);
    const profile = { closed: true, points: Array.from({ length: 16 }, (_, i) => [0.5 * Math.cos((i * Math.PI) / 8), 0.5 * Math.sin((i * Math.PI) / 8)]) };
    d.groups[0].strokes = Array.from({ length: 512 }, (_, i) => ({ id: `s${i}`, mirror: true, anchors: pts, settings: { spacing: 0.002, profile } }));
  }],
];

test('validator: malformed and oversized documents are refused, with a path to the problem', () => {
  for (const [what, damage] of REJECTIONS) {
    const doc = fixture('fringe');
    const result = damage(doc);
    const check = validateDocument(result === undefined ? doc : result);
    assert.equal(check.ok, false, `should refuse: ${what}`);
    assert.ok(check.errors.length >= 1 && typeof check.errors[0].message === 'string' && typeof check.errors[0].path === 'string', what);
  }
  const bad = fixture('fringe');
  bad.groups[0].locks[2].anchors[3][0] = 'x';
  assert.equal(validateDocument(bad).errors[0].path, '.groups[0].locks[2].anchors[3]');
});

test('validator: oversized or broken text is refused before it is used', () => {
  assert.equal(parseDocument('{"format":').ok, false);
  assert.equal(parseDocument(42).ok, false);
  const big = `{"format":"${FORMAT}","version":1,"groups":[],"pad":"${'x'.repeat(LIMITS.maxBytes)}"}`;
  const r = parseDocument(big);
  assert.equal(r.ok, false);
  assert.match(r.errors[0].message, /limit/);
});

test('validator: the error list is capped, and hostile objects cannot make it throw', () => {
  const doc = fixture('fringe');
  doc.groups[0].locks = Array.from({ length: 100 }, (_, i) => ({ id: `bad id ${i}`, anchors: 'no', curves: 3 }));
  const many = validateDocument(doc);
  assert.equal(many.ok, false);
  assert.ok(many.errors.length <= LIMITS.maxErrors);
  const trap = { format: FORMAT, version: VERSION, get groups() { throw new Error('boom'); } };
  assert.equal(validateDocument(trap).ok, false);
  const proxy = new Proxy({}, { ownKeys() { throw new Error('nope'); } });
  assert.equal(validateDocument(proxy).ok, false);
});

test('validator: random damage never throws, and anything it passes can be built', () => {
  // a small deterministic generator, so a failure can be reproduced
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const junk = [null, true, -1, 1e9, NaN, 'x', '', [], {}, [[]], { a: 1 }, 0.5, [0, 0, 0], 'cap', 3, -0.2, 1e-9];
  const paths = (node, path, out) => {
    out.push(path);
    if (node && typeof node === 'object') for (const k of Object.keys(node)) paths(node[k], [...path, k], out);
    return out;
  };
  let passed = 0, refused = 0;
  for (let n = 0; n < 1500; n++) {
    const doc = clone(n % 2 ? fixture('mirrored-pair') : fixture('radial-stroke'));
    const all = paths(doc, [], []).filter((p) => p.length);
    for (let hits = 1 + Math.floor(rnd() * 2); hits > 0; hits--) {
      const p = all[Math.floor(rnd() * all.length)];
      let node = doc;
      for (const k of p.slice(0, -1)) node = node?.[k];
      if (node && typeof node === 'object') {
        if (rnd() < 0.2) delete node[p[p.length - 1]];
        else node[p[p.length - 1]] = junk[Math.floor(rnd() * junk.length)];
      }
    }
    let check;
    assert.doesNotThrow(() => { check = validateDocument(doc); }, `validate, round ${n}`);
    if (check.ok) {
      passed++;
      let hair;
      assert.doesNotThrow(() => { hair = buildHair(doc); }, `build, round ${n}: ${JSON.stringify(doc).slice(0, 300)}`);
      for (const g of hair.groups) for (const piece of g.pieces) checkMesh(piece.mesh, `fuzz ${n} ${piece.id}`, { allowFolds: true });
    } else refused++;
  }
  assert.ok(passed > 50 && refused > 500, `passed ${passed}, refused ${refused}`);
});

test('builder: refuses an invalid document and names the problem', () => {
  const doc = fixture('fringe');
  doc.groups[0].locks[0].curves[0].anchors[0] = 77;
  assert.throws(() => buildHair(doc), (e) => e instanceof HairDocumentError && e.errors[0].path.includes('curves[0]'));
});

test('cache: an unchanged document is not rebuilt at all', () => {
  const builder = createHairBuilder();
  const doc = demo();
  const first = builder.build(doc);
  assert.equal(first.stats.reused, 0);
  assert.equal(first.stats.built, 20, '20 locks and strokes (mirror images come with their source)');
  const second = builder.build(clone(doc)); // a fresh copy of the same data: keys are by value
  assert.equal(second.stats.built, 0);
  assert.equal(second.stats.reused, 20);
  first.groups.forEach((g, gi) => g.pieces.forEach((p, pi) => assert.equal(second.groups[gi].pieces[pi].mesh, p.mesh, 'the very same mesh object')));
});

test('cache: moving one anchor rebuilds only that lock', () => {
  const builder = createHairBuilder();
  const doc = demo();
  const before = builder.build(doc);
  const edited = clone(doc);
  const lock = edited.groups[0].locks[2]; // fringe-3
  lock.anchors[1][2] += 0.01;
  const after = builder.build(edited);
  assert.equal(after.stats.built, 1, 'one lock rebuilt');
  assert.equal(after.stats.reused, 19);
  for (const [gi, g] of before.groups.entries()) {
    for (const [pi, p] of g.pieces.entries()) {
      const now = after.groups[gi].pieces[pi];
      if (p.id === 'fringe-3') {
        assert.notEqual(now.mesh, p.mesh, 'the edited lock has a new mesh');
        assert.notDeepEqual([...now.mesh.positions], [...p.mesh.positions]);
      } else assert.equal(now.mesh, p.mesh, `${p.id} was not rebuilt`);
    }
  }
  // the joined group mesh reflects the edit
  assert.notDeepEqual([...after.groups[0].mesh.positions], [...before.groups[0].mesh.positions]);
  assert.deepEqual([...after.groups[1].mesh.positions], [...before.groups[1].mesh.positions]);
});

test('cache: a mirrored lock and its image are one entry; undo is a hit; the head centre is part of the key', () => {
  const builder = createHairBuilder();
  const doc = fixture('mirrored-pair');
  assert.deepEqual(pick(builder.build(doc).stats), { pieces: 5, built: 3, reused: 0 });
  const edited = clone(doc);
  edited.groups[0].locks[0].settings.tip = 'point';
  assert.deepEqual(pick(builder.build(edited).stats), { pieces: 5, built: 1, reused: 2 });
  assert.deepEqual(pick(builder.build(doc).stats), { pieces: 5, built: 0, reused: 3 }, 'going back is served from the cache');
  // turning mirroring off is a different input for that piece only
  const single = clone(doc);
  single.groups[0].strokes[0].mirror = false;
  assert.deepEqual(pick(builder.build(single).stats), { pieces: 4, built: 1, reused: 2 });
  const moved = clone(doc);
  moved.headCenter = [0, 0.1, 0];
  assert.deepEqual(pick(builder.build(moved).stats), { pieces: 5, built: 3, reused: 0 });
  builder.clear();
  assert.equal(builder.build(moved).stats.built, 3);
});
const pick = ({ pieces, built, reused }) => ({ pieces, built, reused });

test('cache: old entries are dropped after two builds without them', () => {
  const builder = createHairBuilder();
  const a = fixture('fringe'), b = fixture('twisted-tube');
  builder.build(a);
  builder.build(b);
  assert.equal(builder.build(a).stats.reused, 5, 'still there one build later');
  builder.build(b); builder.build(b);
  assert.equal(builder.build(a).stats.reused, 0, 'gone after two builds without it');
});
