#!/usr/bin/env node
// Check that a hair item written by this module goes through the app's merge step.
//
//   node tools/merge-check.mjs --merge <path to vrmMerge.js> --body <body.vrm> --hair <hair.glb> --out <merged.vrm>
//
// The merge step is not part of this module and is not imported by it: its path is given here, on
// the command line, for this check only. It must export mergeVrm(bodyBytes, [{ name, bytes }]).

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readGlbJson } from './body.mjs';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const merge = flag('--merge'), body = flag('--body'), hairPath = flag('--hair'), out = flag('--out');
if (!merge || !body || !hairPath || !out) {
  console.error('usage: node tools/merge-check.mjs --merge <vrmMerge.js> --body <body.vrm> --hair <hair.glb> --out <merged.vrm>');
  process.exit(2);
}
const { mergeVrm } = await import(pathToFileURL(resolve(merge)).href);
const { bytes, report } = mergeVrm(new Uint8Array(readFileSync(body)), [{ name: 'hair', bytes: new Uint8Array(readFileSync(hairPath)) }]);
writeFileSync(out, bytes);

const before = readGlbJson(body), item = readGlbJson(hairPath), after = readGlbJson(out);
const springs = (j) => j.extensions?.VRMC_springBone?.springs?.length || 0;
const count = (j, k) => (j[k] || []).length;
console.log('merge report:', JSON.stringify(report));
console.log(`springs: body ${springs(before)} + item ${springs(item)} -> merged ${springs(after)}`);
console.log(`nodes:   body ${count(before, 'nodes')} + item ${count(item, 'nodes')} -> merged ${count(after, 'nodes')}`);
console.log(`meshes:  body ${count(before, 'meshes')} + item ${count(item, 'meshes')} -> merged ${count(after, 'meshes')}`);

// the item's chain joints must have landed under the body's own head bone, by name
const headName = item.nodes[0].name;
const bodyHead = after.nodes.findIndex((n) => n.name === headName);
const chainRoots = item.nodes[0].children || [];
const mergedChildren = new Set((after.nodes[bodyHead].children || []).map((c) => after.nodes[c].name));
const missing = chainRoots.map((c) => item.nodes[c].name).filter((n) => !mergedChildren.has(n));
const heads = after.nodes.filter((n) => n.name === headName).length;
let ok = true;
const expect = (cond, text) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${text}`); if (!cond) ok = false; };
expect(heads === 1, `one node named ${headName} after the merge (the item's head was matched to the body's, not added)`);
expect(missing.length === 0, `all ${chainRoots.length} chains hang under the body's head bone`);
expect(springs(after) === springs(before) + springs(item), 'every spring of the item was carried over');
expect(count(after, 'meshes') === count(before, 'meshes') + count(item, 'meshes'), 'the hair mesh was added');
console.log(`wrote ${out} (${bytes.length} bytes)`);
process.exit(ok ? 0 : 1);
