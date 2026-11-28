#!/usr/bin/env node
// Puts Spec, the head the editor draws hair on (plan §6.1), into public/models/spec.vrm (git-ignored).
// From, in order: $VRMXA_SPEC_VRM, then VRMXA_Specification/assets/spec/spec.vrm beside this repository or beside one
// of its parents. Spec is under the VRM Public License 1.0 (not this repository's Apache-2.0) and is not committed here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = (p) => (p && p.startsWith('~/') ? path.join(process.env.HOME || '', p.slice(2)) : p);
const beside = () => {
  for (let d = root; path.dirname(d) !== d; d = path.dirname(d)) {
    const c = path.resolve(d, '../VRMXA_Specification/assets/spec/spec.vrm');
    if (fs.existsSync(c)) return c;
  }
  return path.resolve(root, '../VRMXA_Specification/assets/spec/spec.vrm');
};
const from = home(process.env.VRMXA_SPEC_VRM) || beside();
const to = path.join(root, 'public/models/spec.vrm');

if (!fs.existsSync(from)) {
  console.warn(`[spec] not found at ${from}: the editor will say Spec is missing (set VRMXA_SPEC_VRM)`);
  process.exit(0);
}
fs.mkdirSync(path.dirname(to), { recursive: true });
const src = fs.statSync(from);
const have = fs.existsSync(to) ? fs.statSync(to) : null;
if (!have || have.size !== src.size || have.mtimeMs < src.mtimeMs) {
  fs.copyFileSync(from, to);
  console.log(`[spec] copied ${(src.size / 1e6).toFixed(1)} MB`);
}

// Two of vrmxa-core's starter clips (Apache-2.0, its assets/motions/kimodo/NOTICE.md), for Try on: the hair worn
// while Spec moves, so the springs show. From the installed package; also git-ignored here.
const clips = path.join(root, 'node_modules/@xocialize/vrmxa-core/assets/motions/kimodo');
for (const name of ['idle', 'dance']) {
  const src = path.join(clips, `${name}.vrma`), dst = path.join(root, 'public/models/clips', `${name}.vrma`);
  if (!fs.existsSync(src)) { console.warn(`[spec] no ${name}.vrma in vrmxa-core: Try on stands still`); continue; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(src).size) fs.copyFileSync(src, dst);
}
