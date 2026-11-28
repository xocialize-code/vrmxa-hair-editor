#!/usr/bin/env node
// Build a hair document and write it as a GLB hair item.
//
//   node tools/export-glb.mjs <document.json> <out.glb> [--body <body.vrm>] [--name <mesh name>]
//
// With --body, the hair is placed by that body's head bone (its name and rest transform), which is
// what the merge step needs. Without it the hair is written in the head bone's own space.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseDocument, buildHair, writeHairGlb } from '../src/index.js';
import { headOf } from './body.mjs';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : null; };
const body = flag('--body'), name = flag('--name');
const [input, output] = args;
if (!input || !output) {
  console.error('usage: node tools/export-glb.mjs <document.json> <out.glb> [--body <body.vrm>] [--name <mesh name>]');
  process.exit(2);
}
const parsed = parseDocument(readFileSync(input, 'utf8'));
if (!parsed.ok) {
  console.error('document refused:');
  for (const e of parsed.errors) console.error(`  ${e.path || '(document)'}: ${e.message}`);
  process.exit(1);
}
const hair = buildHair(parsed.document, { validate: false });
const glb = writeHairGlb(hair, { ...(body ? headOf(body) : {}), ...(name ? { name } : {}) });
writeFileSync(output, glb);
const s = hair.stats;
console.log(`${output}: ${glb.length} bytes, ${s.pieces} pieces, ${s.vertices} vertices, ${s.triangles} triangles, ${s.joints} joints, ${hair.rig.springs.length} springs`);
