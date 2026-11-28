#!/usr/bin/env node
// The VRMXG engine the stage runs on (vrmxg.json at the repository's root pins it by commit).
//
// Where it is, in this order:
//   1. $VRMXG_ENGINE (CI checks the pinned commit out and points this at it)
//   2. <repo>/.engine, a clone of the pinned commit made by `engine.mjs fetch` (git-ignored)
//   3. ../vrmxa-game-engine beside the repository: the engine's own working checkout, which other sessions move
//
// The app's builds (vite.config.js, vite.viewer.config.js, vitest) resolve `three`, `three/*`, `@pixiv/*`, `@vrmxg/*`
// and `three.quarks` from there and nowhere else, so every bundle has one copy of three and three-vrm: the engine's
// pinned versions, with its three-vrm patch for MToonNodeMaterial applied by the engine's own postinstall.
//
//   node app/scripts/engine.mjs path                print where it is
//   node app/scripts/engine.mjs check [--strict]    the engine is there, its three-vrm is patched (the engine's own
//                                                   check, --require-patched), three is 0.187.0; --strict also fails
//                                                   when its HEAD isn't the pinned commit or its tracked files changed
//   node app/scripts/engine.mjs fetch               clone or move <repo>/.engine to the pinned commit and npm ci there
//   node app/scripts/engine.mjs commit              the pinned commit
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** vrmxg.json: { repository, commit }. */
export function enginePin() {
  return JSON.parse(fs.readFileSync(path.join(REPO, 'vrmxg.json'), 'utf8'));
}

/** The engine's folder (see the top), whether or not it exists. */
export function enginePath(env = process.env) {
  if (env.VRMXG_ENGINE) return path.resolve(env.VRMXG_ENGINE);
  const own = path.join(REPO, '.engine');
  if (fs.existsSync(path.join(own, 'package.json'))) return own;
  return besideAParent() || path.resolve(REPO, '../vrmxa-game-engine');
}

/** A parent's pinned clone (`.engine/`), else an engine checkout beside this repository or one of its parents (as when the
 * editor sits inside the studio, whose own `.engine/` is found first). */
function besideAParent() {
  for (let d = REPO; path.dirname(d) !== d; d = path.dirname(d)) {
    for (const c of [path.join(d, '.engine'), path.resolve(d, '../vrmxa-game-engine')]) {
      if (c !== path.join(REPO, '.engine') && fs.existsSync(path.join(c, 'package.json'))) return c;
    }
  }
  return null;
}

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();

/** Problems with the engine at `dir` (empty: fine). `strict` adds the pin and a clean checkout. */
export function engineProblems(dir = enginePath(), { strict = false } = {}) {
  const problems = [];
  if (!fs.existsSync(path.join(dir, 'package.json'))) return [`no engine at ${dir} (node app/scripts/engine.mjs fetch, or set VRMXG_ENGINE)`];
  const three = path.join(dir, 'node_modules/three/package.json');
  if (!fs.existsSync(three)) return [`the engine at ${dir} has no node_modules (npm ci there)`];
  const v = JSON.parse(fs.readFileSync(three, 'utf8')).version;
  if (v !== '0.187.0') problems.push(`the engine's three is ${v}, not 0.187.0`);
  try {
    execFileSync(process.execPath, [path.join(dir, 'scripts/patch-three-vrm.mjs'), '--check', '--require-patched'], { cwd: dir, stdio: 'pipe' });
  } catch (e) { problems.push(`the engine's three-vrm isn't patched: ${String(e.stderr || e.stdout || e.message).trim()}`); }
  if (strict) {
    const want = enginePin().commit;
    let head = null;
    try { head = git(dir, 'rev-parse', 'HEAD'); } catch { problems.push(`${dir} isn't a git checkout, so its commit can't be checked`); }
    if (head && head !== want) problems.push(`the engine at ${dir} is at ${head.slice(0, 12)}, not the pinned ${want.slice(0, 12)} (vrmxg.json)`);
    if (head) { const dirty = git(dir, 'status', '--porcelain', '--untracked-files=no'); if (dirty) problems.push(`the engine at ${dir} has changed tracked files:\n${dirty}`); }
  }
  return problems;
}

/** The engine's commit (HEAD of its checkout), or null. */
export function engineCommit(dir = enginePath()) {
  try { return git(dir, 'rev-parse', 'HEAD'); } catch { return null; }
}

function fetchEngine() {
  const pin = enginePin(), dir = path.join(REPO, '.engine');
  if (!fs.existsSync(path.join(dir, '.git'))) {
    const local = besideAParent();
    const url = `https://github.com/${pin.repository}.git`; // public, so no key is needed
    const from = local && fs.existsSync(path.join(local, '.git')) ? local : url;
    execFileSync('git', ['clone', '-q', from, dir], { stdio: 'inherit' });
    git(dir, 'remote', 'set-url', 'origin', url);
  }
  try { git(dir, 'cat-file', '-e', `${pin.commit}^{commit}`); } catch { execFileSync('git', ['-C', dir, 'fetch', '-q', 'origin'], { stdio: 'inherit' }); }
  execFileSync('git', ['-C', dir, 'checkout', '-q', pin.commit], { stdio: 'inherit' });
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
  return dir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd = 'check', ...rest] = process.argv.slice(2);
  if (cmd === 'path') console.log(enginePath());
  else if (cmd === 'commit') console.log(enginePin().commit);
  else if (cmd === 'fetch') console.log(`engine at ${fetchEngine()} (${enginePin().commit.slice(0, 12)})`);
  else if (cmd === 'check') {
    const dir = enginePath(), problems = engineProblems(dir, { strict: rest.includes('--strict') });
    if (problems.length) { console.error(`engine check (${dir}):\n- ${problems.join('\n- ')}`); process.exit(1); }
    console.log(`engine check: ${dir} at ${(engineCommit(dir) || '?').slice(0, 12)}, three 0.187.0, three-vrm patched${rest.includes('--strict') ? ', the pinned commit' : ''}`);
  } else { console.error(`unknown command ${cmd}`); process.exit(2); }
}
