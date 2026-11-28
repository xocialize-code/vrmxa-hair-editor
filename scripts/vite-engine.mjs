// Vite plugins for building on the VRMXG engine (decision 2026-11-25, vrmxg.json; the companion's pattern, AB-D-0262).
//
// fromEngine(): `three`, `three/*`, `three.quarks`, `@pixiv/*` and `@vrmxg/*` imported from anywhere outside the engine
// (the app, the viewer, packages/stage-effects and packages/vrmxa-core read as source, the tests) resolve as if the
// engine had imported them, from its workspace, so there is one copy of each: the engine's pinned three 0.187.0, its
// vendored @vrmxg/three-vrm and its patched @pixiv/three-vrm (MToonNodeMaterial). Imports inside the engine resolve as
// usual. A shared package the engine doesn't have fails the build rather than coming from anywhere else.
// `without`: modules the studio never loads, built as a stand-in that throws if it ever is: '@vrmxg/post', the post
// stack the render host imports only when RenderHost.create is given `post` (AB-A-0335), whose lazy chunks (pmndrs
// postprocessing, ~240 KB) would otherwise ship in the app and the Quick Look extension unused.
//
// oneCopy({ strict }): after a build, every bundled module of three and three-vrm came from the engine, no package
// came in twice from two folders, and (strict, the Quick Look viewer, whose CSP allows no eval and no WebAssembly) no
// chunk calls eval, new Function or WebAssembly. It writes engine.json into the output: the engine's commit and what
// was bundled from it.
import fs from 'node:fs';
import path from 'node:path';
import { enginePath, engineCommit, enginePin } from './engine.mjs';
import { packageOf } from './notices.mjs';

const SHARED = /^(three|three\.quarks|@pixiv\/[^/]+|@vrmxg\/[^/]+)(\/.*)?$/;

const STAND_IN = '\0vrmxa-studio:without:';

export function fromEngine({ engine = enginePath(), without = [] } = {}) {
  const root = fs.realpathSync(engine) + path.sep;
  const anchor = path.join(root, 'package.json');
  return {
    name: 'vrmxa-studio:from-engine',
    enforce: 'pre',
    async resolveId(id, importer, opts) {
      if (without.includes(id)) return STAND_IN + id;
      if (!SHARED.test(id)) return null;
      if (importer && importer.replace(/^\0+/, '').startsWith(root)) return null;
      const r = await this.resolve(id, anchor, { ...opts, skipSelf: true });
      if (!r) this.error(`${id} doesn't resolve in the engine at ${engine} (vrmxg.json; node app/scripts/engine.mjs check)`);
      return r;
    },
    load(id) {
      if (!id.startsWith(STAND_IN)) return null;
      const name = id.slice(STAND_IN.length);
      return `const no = () => { throw new Error(${JSON.stringify(`${name} isn't in this build (vite-engine.mjs fromEngine without)`)}); };\nexport const makePostStack = no;\nexport default no;\n`;
    },
  };
}

/** The folder a bundled module belongs to: an npm package, or one of the engine's own packages and vendored libraries. */
function ownerOf(id, engineRoot) {
  const file = String(id).replace(/^\0+/, '').split('?')[0];
  const pkg = packageOf(file);
  if (pkg) return pkg;
  if (!file.startsWith(engineRoot)) return null;
  const m = /^(.*?\/engine\/(?:packages|vendor)\/[^/]+)\//.exec(file);
  return m ? m[1] : null;
}

export function oneCopy({ strict = false, engine = enginePath() } = {}) {
  const root = fs.realpathSync(engine) + path.sep;
  return {
    name: 'vrmxa-studio:one-copy',
    apply: 'build',
    generateBundle(_o, bundle) {
      const byName = new Map(), problems = [], fromEngineList = new Set();
      // what the chunks hold after tree-shaking (a module none of whose code was kept isn't in the bundle)
      const kept = new Map(); // module id -> bytes it put in the bundle (before minification)
      for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk') for (const [id, m] of Object.entries(chunk.modules)) if (m.renderedLength > 0) kept.set(id, (kept.get(id) ?? 0) + m.renderedLength);
      const bytes = {};
      for (const [id, n] of kept) {
        const dir = ownerOf(id, root);
        let name;
        try { name = dir ? JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name : '(the studio)'; } catch { continue; }
        bytes[name] = (bytes[name] ?? 0) + n;
        if (!dir) continue;
        if (!byName.has(name)) byName.set(name, new Set());
        byName.get(name).add(dir);
        if (/^(three|@pixiv\/|@vrmxg\/)/.test(name)) {
          if (!fs.realpathSync(dir).startsWith(root)) problems.push(`${name} was bundled from ${dir}, not from the engine`);
          else fromEngineList.add(name);
        }
      }
      for (const [name, dirs] of byName) if (dirs.size > 1) problems.push(`${name} was bundled from ${dirs.size} folders: ${[...dirs].join(', ')}`);
      if (strict) {
        for (const [file, chunk] of Object.entries(bundle)) {
          if (chunk.type !== 'chunk') continue;
          for (const [what, re] of [['eval', /\beval\s*\(/], ['new Function', /new\s+Function\s*\(/], ['WebAssembly', /\bWebAssembly\b/]]) {
            if (re.test(chunk.code)) problems.push(`${file} uses ${what}, which the viewer's CSP refuses`);
          }
        }
      }
      if (problems.length) this.error(`one copy of three and three-vrm, from the engine:\n- ${[...new Set(problems)].join('\n- ')}`);
      this.emitFile({ type: 'asset', fileName: 'engine.json', source: `${JSON.stringify({ repository: enginePin().repository, pinned: enginePin().commit, commit: engineCommit(engine), bundled: [...fromEngineList].sort(), renderedBytes: Object.fromEntries(Object.entries(bytes).sort((a, b) => b[1] - a[1])) }, null, 2)}\n` });
    },
  };
}
