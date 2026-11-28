#!/usr/bin/env node
// Third-party notices, made at build time from the packages' own licence files (release plan, blocker 2).
//
// The web app: a Vite plugin (thirdPartyNotices, used in vite.config.js) looks at every module that went into the build,
// finds the npm package each came from, and writes into app/dist:
//   THIRD-PARTY-NOTICES.txt     each package's name, version, licence and its licence text, as the package ships it
//   third-party-notices.json    the same, for the Mac app's notices page
// A bundled package without a licence file fails the build. Our own packages (packages/*, and the VRMXG engine's
// engine/packages/*) are not third-party; the engine's vendored libraries (engine/vendor/*) are.
//
// The Mac app: `node app/scripts/notices.mjs mac …`, run by mac/scripts/copy-web.sh during the Xcode build, adds the
// Swift packages the app links (from Package.resolved, with the licence files in their checkouts), the starter motion
// clips' notice and Spec's licence, and writes Resources/THIRD-PARTY-NOTICES.html, which the app shows from its menu
// and from the About window's credits. mac/scripts/release.sh refuses a bundle without it.
//
// Written here rather than taken from a plugin: it is ~200 lines with no dependencies, and it reads exactly the modules
// Rolldown put in the bundle (a plugin like rollup-plugin-license does the same, but adds a dependency tree to vet).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LICENCE_FILE = /^(licen[cs]e|copying|notice)([.\-_].*)?$/i;
const HERE = path.dirname(fileURLToPath(import.meta.url));

// Packages whose npm tarball leaves their licence file out: the file from their own repository, kept in
// scripts/licences/ (README there). Used only when the package ships none; any other package without one fails.
export const SUPPLIED = {
  '@cfworker/json-schema': { file: '@cfworker__json-schema.LICENSE.md', source: 'https://github.com/cfworker/cfworker/blob/27592a13550dbe0df2c1e80de80a7c5908090872/LICENSE.md' },
};

/** The npm package a bundled module came from: the nearest package.json under a node_modules folder, or null. */
export function packageOf(moduleId) {
  let file = String(moduleId).replace(/^\0+/, '').split('?')[0];
  if (!path.isAbsolute(file)) return null;
  // the VRMXG engine's vendored libraries (engine/vendor/<name>: @vrmxg/three-vrm, pixiv's three-vrm under its MIT
  // licence) are third-party; the engine's own packages (engine/packages/*) are ours, as packages/* here are
  const vendored = /^(.*\/engine\/vendor\/[^/]+)\//.exec(file);
  if (vendored && !file.split(path.sep).includes('node_modules')) return fs.existsSync(path.join(vendored[1], 'package.json')) ? vendored[1] : null;
  if (!file.split(path.sep).includes('node_modules')) return null;
  // The package's root is the folder right inside node_modules (or inside node_modules/@scope); its own package.json
  // may be shadowed by nested ones (dist/package.json with only "type"), so the root is found by position.
  let dir = path.dirname(file);
  while (dir !== path.dirname(dir)) {
    const parent = path.dirname(dir);
    const atRoot = path.basename(parent) === 'node_modules'
      || (path.basename(parent).startsWith('@') && path.basename(path.dirname(parent)) === 'node_modules');
    if (atRoot) return fs.existsSync(path.join(dir, 'package.json')) ? dir : null;
    dir = parent;
  }
  return null;
}

/** The licence files a package ships in its own folder, in name order. */
export function licenceFiles(dir) {
  return fs.readdirSync(dir).filter((f) => LICENCE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile()).sort()
    .map((f) => ({ name: f, text: fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n').trimEnd() }));
}

function repoUrl(pj) {
  const r = typeof pj.repository === 'string' ? pj.repository : pj.repository?.url;
  return r ? r.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://').replace(/^github:/, 'https://github.com/') : (pj.homepage || null);
}

/**
 * The notices for a set of bundled module ids: one entry per package (name and version), sorted by name.
 * Throws, naming them, when a bundled package has no licence file.
 */
export function collectNotices(moduleIds) {
  const dirs = new Set();
  for (const id of moduleIds) { const d = packageOf(id); if (d) dirs.add(d); }
  const byKey = new Map(), missing = [];
  for (const dir of dirs) {
    const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const key = `${pj.name}@${pj.version}`;
    if (byKey.has(key)) continue;
    let files = licenceFiles(dir);
    if (!files.length && SUPPLIED[pj.name]) {
      const sup = SUPPLIED[pj.name];
      files = [{ name: sup.file.replace(/^.*?\.(?=LICEN)/, ''), text: fs.readFileSync(path.join(HERE, 'licences', sup.file), 'utf8').trimEnd(), source: sup.source }];
    }
    if (!files.length) { missing.push(key); continue; }
    byKey.set(key, { name: pj.name, version: pj.version, license: typeof pj.license === 'string' ? pj.license : (pj.license?.type || 'see licence text'), repository: repoUrl(pj), files });
  }
  if (missing.length) throw new Error(`these bundled packages ship no licence file, so their notices can't be written: ${missing.sort().join(', ')}`);
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

const RULE = '-'.repeat(80);

/** The plain-text notices file. */
export function renderText(packages, heading = 'VRMXA Hair Editor: third-party notices') {
  const out = [heading, '', `The web app bundles these ${packages.length} packages. Each one's licence text follows, as the package ships it.`, ''];
  for (const p of packages) out.push(`  ${p.name} ${p.version} (${p.license})`);
  for (const p of packages) {
    out.push('', RULE, `${p.name} ${p.version}`, `Licence: ${p.license}${p.repository ? `\nSource: ${p.repository}` : ''}`, '');
    for (const f of p.files) {
      if (f.source) out.push(`(The package doesn't include its licence file; this is the one from its repository: ${f.source})`, '');
      out.push(p.files.length > 1 ? `[${f.name}]\n${f.text}\n` : f.text);
    }
  }
  return out.join('\n').trimEnd() + '\n';
}

// Content a build carries from public/ (git-ignored, copied there by npm run spec): Spec, the head (VRM Public License
// 1.0, not this repository's Apache-2.0), and vrmxa-core's starter clips for Try on (Apache-2.0, with their NOTICE).
// Listed only when the build has them.
export function contentNotices(root = path.resolve(HERE, '..')) {
  const out = [];
  if (fs.existsSync(path.join(root, 'public/models/spec.vrm'))) {
    out.push({
      name: 'Spec, the VRMXA base model (models/spec.vrm)', license: 'VRM Public License 1.0', source: 'https://vrm.dev/licenses/1.0/',
      text: [
        'Spec is by Xocialize LLC ("copyright xocialize 2026"), licensed under the VRM Public License 1.0:',
        'https://vrm.dev/licenses/1.0/ . Its permissions, as stated in the model\'s own meta: avatar use by everyone;',
        'commercial use by corporations; modification and redistribution allowed; credit not required; excessively',
        'violent, sexual and political or religious use allowed; antisocial or hateful use not allowed.',
      ].join('\n'),
    });
  }
  const clips = path.join(root, 'public/models/clips'), kimodo = path.join(root, 'node_modules/@xocialize/vrmxa-core/assets/motions/kimodo');
  if (fs.existsSync(clips) && fs.readdirSync(clips).some((f) => f.endsWith('.vrma'))) {
    const read = (f) => (fs.existsSync(path.join(kimodo, f)) ? fs.readFileSync(path.join(kimodo, f), 'utf8').trimEnd() : '');
    out.push({
      name: `Starter motion clips (models/clips: ${fs.readdirSync(clips).filter((f) => f.endsWith('.vrma')).join(', ')}), from vrmxa-core`,
      license: 'Apache-2.0', source: 'https://github.com/xocialize-code/vrmxa-core',
      text: [read('NOTICE.md'), read('LICENSE-Apache-2.0.txt')].filter(Boolean).join('\n\n'),
    });
  }
  return out;
}

/** The Vite plugin: writes THIRD-PARTY-NOTICES.txt and third-party-notices.json into the build. */
export function thirdPartyNotices() {
  return {
    name: 'vrmxa-third-party-notices',
    apply: 'build',
    generateBundle(_options, bundle) {
      // Every module in the build's graph, not only those with code left after tree-shaking: `vue` itself is re-exports
      // of @vue/*, so it renders to nothing, but it is what the app imports. Erring this way lists a package too many,
      // never one too few. Files a page loads by address (sql.js's script and WebAssembly, via ?url) are modules too.
      const ids = new Set(this.getModuleIds());
      for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk') for (const id of chunk.moduleIds || []) ids.add(id);
      const packages = collectNotices(ids);
      const content = contentNotices();
      const text = renderText(packages) + content.map((c) => `\n${RULE}\n${c.name}\nLicence: ${c.license}${c.source ? `\nSource: ${c.source}` : ''}\n\n${c.text}\n`).join('');
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: text });
      this.emitFile({ type: 'asset', fileName: 'third-party-notices.json', source: JSON.stringify({ format: 'vrmxa-third-party-notices', version: 1, packages, content }, null, 2) + '\n' });
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The Mac app's page

const CODE = /\.(swift|c|cc|cpp|h|hpp|m|mm|metal|py|js|mjs|ts|rs|go|java|kt|json|ya?ml|plist)$/i;
const SKIP = new Set(['.git', '.build', '.swiftpm', 'node_modules', 'Tests', 'tests', 'test', 'Examples', 'examples', 'docs', 'Docs']);

/** A checkout's licence files: its own, then those of code it vendors (Source/Cmlx/mlx/LICENSE…), by relative path. */
export function licenceFilesDeep(root) {
  const out = [];
  const walk = (dir, rel, depth) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory()) { if (depth < 5 && !SKIP.has(e.name)) walk(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, depth + 1); continue; }
      if (!e.isFile() || !LICENCE_FILE.test(e.name) || CODE.test(e.name)) continue;
      out.push({ name: rel ? `${rel}/${e.name}` : e.name, text: fs.readFileSync(path.join(dir, e.name), 'utf8').replace(/\r\n/g, '\n').trimEnd() });
    }
  };
  walk(root, '', 0);
  return out.sort((a, b) => (a.name.includes('/') - b.name.includes('/')) || a.name.localeCompare(b.name));
}

/** The Swift packages in Package.resolved, each with the licence files of its checkout. Throws when one has none. */
export function swiftPackages(resolvedFile, checkoutsDir) {
  const resolved = JSON.parse(fs.readFileSync(resolvedFile, 'utf8'));
  const pins = resolved.pins || resolved.object?.pins || [];
  const out = [], missing = [];
  for (const pin of pins) {
    const identity = pin.identity || pin.package?.toLowerCase();
    const location = pin.location || pin.repositoryURL;
    const dir = fs.readdirSync(checkoutsDir).find((d) => d.toLowerCase() === identity) || path.basename(location || '', '.git');
    const full = path.join(checkoutsDir, dir);
    const files = fs.existsSync(full) ? licenceFilesDeep(full) : [];
    if (!files.some((f) => !f.name.includes('/'))) { missing.push(identity); continue; }
    out.push({ name: dir, license: guessLicence(files[0].text), version: pin.state?.version || pin.state?.revision?.slice(0, 12) || '', revision: pin.state?.revision || '', repository: (location || '').replace(/\.git$/, ''), files });
  }
  if (missing.length) throw new Error(`no licence file in the checkout of these Swift packages: ${missing.join(', ')} (in ${checkoutsDir})`);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** A short name for a licence text, from its first lines, for the list (the text itself is what counts). */
export function guessLicence(text) {
  const head = text.slice(0, 400);
  if (/MIT License|Permission is hereby granted, free of charge/i.test(head) || /Permission is hereby granted, free of charge/i.test(text.slice(0, 1200))) return 'MIT';
  if (/Apache License[\s\S]{0,40}Version 2\.0/i.test(head)) return 'Apache-2.0';
  if (/ISC License|Permission to use, copy, modify, and\/or distribute/i.test(head)) return 'ISC';
  if (/Redistribution and use in source and binary forms/i.test(text.slice(0, 1500))) return 'BSD';
  return '';
}

/** The licence fields of a VRM's meta (VRM 1.0), read from the GLB's JSON chunk. */
export function vrmMeta(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file} is not a GLB`);
  const len = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
  return json.extensions?.VRMC_vrm?.meta || null;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The Mac app's notices page: the Swift packages, the web app's packages, the starter motion clips and Spec.
 * `clips` is { notice, licence } (text), `spec` is { meta, url }.
 */
export function renderHtml({ web, swift, clips, spec, version = '' }) {
  const section = (title, id, intro, items) => `<section id="${id}"><h2>${esc(title)}</h2>${intro}${items.map((p) => `
<details id="${id}-${slug(p.name)}"><summary><b>${esc(p.name)}</b> ${esc(p.version)}${p.license ? ` · ${esc(p.license)}` : ''}</summary>
${p.repository ? `<p class="src">${esc(p.repository)}${p.revision ? ` @ ${esc(p.revision.slice(0, 12))}` : ''}</p>` : ''}
${p.files.map((f) => `${p.files.length > 1 ? `<h4>${esc(f.name)}</h4>` : ''}${f.source ? `<p class="src">The package doesn't include its licence file; this is the one from its repository: ${esc(f.source)}</p>` : ''}<pre>${esc(f.text)}</pre>`).join('\n')}
</details>`).join('')}</section>`;
  const metaRows = spec?.meta ? ['licenseUrl', 'avatarPermission', 'commercialUsage', 'modification', 'allowRedistribution', 'creditNotation', 'allowExcessivelyViolentUsage', 'allowExcessivelySexualUsage', 'allowPoliticalOrReligiousUsage', 'allowAntisocialOrHateUsage']
    .filter((k) => k in spec.meta).map((k) => `<tr><td>${esc(k)}</td><td>${esc(spec.meta[k])}</td></tr>`).join('') : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Third-Party Notices</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{color-scheme:light dark;--fg:#1d1d1f;--muted:#6e6e73;--bg:#fff;--card:#f5f5f7;--line:#d2d2d7}
@media (prefers-color-scheme:dark){:root{--fg:#f5f5f7;--muted:#a1a1a6;--bg:#1e1e1e;--card:#2a2a2c;--line:#3a3a3c}}
body{font:13px/1.45 -apple-system,system-ui,sans-serif;color:var(--fg);background:var(--bg);margin:0;padding:20px 28px 40px;max-width:900px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:28px 0 8px;padding-top:8px;border-top:1px solid var(--line)}
h4{margin:10px 0 4px;font-size:12px}p{margin:4px 0 8px}.muted,.src{color:var(--muted)}.src{font-size:12px;margin:2px 0 6px}
details{background:var(--card);border-radius:8px;padding:6px 12px;margin:6px 0}summary{cursor:default}
pre{white-space:pre-wrap;font:11px/1.4 ui-monospace,Menlo,monospace;margin:6px 0 4px}
table{border-collapse:collapse;margin:6px 0}td{padding:2px 12px 2px 0;font-size:12px}td:first-child{color:var(--muted)}
nav a{margin-right:14px;color:inherit}
</style></head><body>
<h1>Third-Party Notices</h1>
<p class="muted">VRMXA Avatar Studio${version ? ` ${esc(version)}` : ''} · © 2026 Xocialize LLC. It includes the software and content below, under their own licences. Each licence text is given as its author ships it.</p>
<nav><a href="#swift">Mac app (${swift.length})</a><a href="#web">Web app (${web.length})</a><a href="#clips">Starter motions</a><a href="#spec">Spec</a></nav>
${section('The Mac app: Swift packages', 'swift', '<p>Linked into the app, as resolved by Swift Package Manager.</p>', swift)}
${section('The web app: npm packages', 'web', '<p>Bundled into the page the app shows.</p>', web)}
<section id="clips"><h2>The starter motion clips</h2><p>Shipped with the app in <code>models/motions/kimodo/</code>.</p>
<details open><summary><b>NOTICE</b></summary><pre>${esc(clips.notice)}</pre></details>
<details><summary><b>Apache License 2.0</b></summary><pre>${esc(clips.licence)}</pre></details></section>
<section id="spec"><h2>Spec, the base figure</h2>
<p>Every character is built on Spec, which the app carries (<code>models/spec.vrm</code>). Spec is licensed under the
<b>VRM Public License 1.0</b>: <a href="${esc(spec?.url || 'https://vrm.dev/licenses/1.0/')}">${esc(spec?.url || 'https://vrm.dev/licenses/1.0/')}</a>. The model states its permissions in its own meta:</p>
<table>${metaRows}</table></section>
</body></html>
`;
}

/** `node notices.mjs mac --dist <app/dist> --resolved <Package.resolved> --checkouts <dir> --out <file.html> [--version v]` */
async function main(argv) {
  if (argv[0] !== 'mac') { console.error('usage: notices.mjs mac --dist <dir> --resolved <Package.resolved> --checkouts <dir> --out <file> [--version <v>]'); process.exit(2); }
  const opt = {};
  for (let i = 1; i < argv.length; i += 2) opt[argv[i].replace(/^--/, '')] = argv[i + 1];
  const webFile = path.join(opt.dist, 'third-party-notices.json');
  if (!fs.existsSync(webFile)) throw new Error(`${webFile} is missing: build the web app first (npm run build in app/)`);
  const web = JSON.parse(fs.readFileSync(webFile, 'utf8')).packages;
  const swift = swiftPackages(opt.resolved, opt.checkouts);
  const kimodo = path.join(opt.dist, 'models', 'motions', 'kimodo');
  const read = (f) => { if (!fs.existsSync(f)) throw new Error(`${f} is missing`); return fs.readFileSync(f, 'utf8').trimEnd(); };
  const clips = { notice: read(path.join(kimodo, 'NOTICE.md')), licence: read(path.join(kimodo, 'LICENSE-Apache-2.0.txt')) };
  const specFile = path.join(opt.dist, 'models', 'spec.vrm');
  const meta = fs.existsSync(specFile) ? vrmMeta(specFile) : null;
  const spec = { meta, url: meta?.licenseUrl || 'https://vrm.dev/licenses/1.0/' };
  fs.mkdirSync(path.dirname(opt.out), { recursive: true });
  fs.writeFileSync(opt.out, renderHtml({ web, swift, clips, spec, version: opt.version || '' }));
  console.log(`Wrote ${path.basename(opt.out)}: ${swift.length} Swift packages, ${web.length} npm packages, the starter clips and Spec`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
