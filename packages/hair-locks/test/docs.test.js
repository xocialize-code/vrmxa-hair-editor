import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDocument, buildHair, LIMITS, RANGES, FORMAT, VERSION } from '../src/index.js';
import { checkMesh } from './helpers.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('FORMAT.md: the example document is valid and builds', () => {
  const block = /```json\n([\s\S]*?)```/.exec(read('FORMAT.md'))[1];
  const parsed = parseDocument(block);
  assert.deepEqual(parsed.errors, []);
  const hair = buildHair(parsed.document);
  assert.deepEqual(hair.groups[0].pieces.map((p) => p.id), ['fringe-1', 'wisp', 'wisp~m']);
  for (const p of hair.groups[0].pieces) checkMesh(p.mesh, p.id);
});

test('FORMAT.md: the name, version and limits it states are the ones in the code', () => {
  const text = read('FORMAT.md');
  assert.ok(text.includes(`\`${FORMAT}\``));
  assert.equal(VERSION, 1);
  const stated = (label) => Number(new RegExp(`\\| ${label} \\| ([0-9,]+)`).exec(text)[1].replace(/,/g, ''));
  assert.equal(stated('JSON text'), LIMITS.maxBytes);
  assert.equal(stated('Groups'), LIMITS.maxGroups);
  assert.equal(stated('Locks per group'), LIMITS.maxLocksPerGroup);
  assert.equal(stated('Strokes per group'), LIMITS.maxStrokesPerGroup);
  assert.equal(stated('Locks plus strokes, whole document'), LIMITS.maxPieces);
  assert.equal(stated('Curves per lock'), LIMITS.maxCurvesPerLock);
  assert.equal(stated('Anchors per curve, and per stroke'), LIMITS.maxAnchorsPerCurve);
  assert.equal(stated('Anchors per lock'), LIMITS.maxAnchorsPerLock);
  assert.equal(stated('Anchors, whole document'), LIMITS.maxAnchors);
  assert.equal(stated('Columns per wall'), LIMITS.maxColumns);
  assert.equal(stated('Columns across all walls of a lock'), LIMITS.maxRingColumns);
  assert.equal(stated('Points per custom profile'), LIMITS.maxProfilePoints);
  assert.equal(stated('Estimated size of the finished hair'), LIMITS.maxVertices);
  assert.deepEqual(RANGES.spacing, [0.002, 0.05]);
  assert.deepEqual(RANGES.bulge, [-0.5, 0.5]);
});

test('README.md: the usage example runs', async () => {
  const block = /```js\n([\s\S]*?)```/.exec(read('README.md'))[1];
  // the example imports the package by name; here it is the source folder
  const code = block.replace(/from '@xocialize\/hair-locks'/g, `from '${new URL('../src/index.js', import.meta.url).href}'`);
  const url = `data:text/javascript;base64,${Buffer.from(`${code}\nexport { hair, glb };`).toString('base64')}`;
  const { hair, glb } = await import(url);
  assert.ok(hair.stats.vertices > 0);
  assert.equal(new DataView(glb.buffer).getUint32(0, true), 0x46546c67);
});
