# VRMXA Hair Editor

> Hair editor based on Stylized HairMesh Creator / HairHarpy by catarackta — <https://catarackta.netlify.app/>

Hair for VRMXA characters: curves drawn on the head, walls between them, converted to clean quads, then rigged into a
VRM hair item. It is a small Vue app on the [VRMXG engine](https://github.com/xocialize-code/vrmxa-game-engine). It
starts from the V1 source of catarackta's Stylized HairMesh Creator (1.0.3), adapted with the author's written
permission and released, with the author's agreement, under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
It will also become the **Locks** way of the Hair Studio in VRMXA Avatar Studio.

| | |
|---|---|
| Licence | [Apache-2.0](LICENSE), with the credit and terms in [NOTICE](NOTICE), which forks keep |
| What V1 holds, and what each part becomes | [V1-INVENTORY.md](V1-INVENTORY.md) |
| State | **1.0.0**, phases 1–7: curves drawn on Spec's head, walls, guides, mirrored groups, a crown, welded trunks and Scissors; conversion to one quad mesh per group (Walls / Mesh display); **rigging** (a chain per lock, forks as chains branching from their host, crowns on the head, mirrored chains) and **export** to a VRMXW hair item with its spring bones and this document inside (Export), which Open reads back; **Try on** wears the hair on Spec with a clip playing; **profile locks** (a profile swept along one curve: start, middle and end profiles, radius, rotation, a narrowing tip) with **twist** painted along them (T); **flat locks** (Draw → Flat lock: a strip with a width and rotation at each anchor, branching from two selected anchors, convertible into curves and a wall) and **zip** (a selected anchor's curves pulled into one trunk); **joined locks**: volume locks sharing a trunk become one surface at conversion (their facing walls left out along the shared run, bulge faded towards it, trunk vertices stitched); **Volume** per group (the hair lifted off the head, building over 6 cm from the root), crown anchors to root locks at the parting (green while drawing), profile locks tapering by default; **curls** (a coil round the lock's path: radius, turns, start angle, either way round, the profile turning with it) and **waves** (S-curves in one plane, regular or irregular) on profile locks; **New** → Block out or the sample hair; notices for what a build carries. Mounted by VRMXA Avatar Studio as Hair › Locks (embedded mode). Hand test: [HAND-TEST.md](HAND-TEST.md). Next: [2.0](https://github.com/xocialize-code/vrmxa-hair-editor) (reference pictures, drawing onto the body, spring colliders) |

## Run

```bash
npm install
npm run engine fetch   # the VRMXG engine at the pinned commit, into .engine/
npm run dev        # http://127.0.0.1:5230 (copies Spec first: npm run spec)
npm test
npm run build
```

- **Spec**: the head the editor draws on. `npm run spec` copies `spec.vrm` from `$VRMXA_SPEC_VRM`, or from
  `VRMXA_Specification/assets/spec/spec.vrm` beside this folder (or beside a parent), into `public/models/`
  (git-ignored). Spec is under the VRM Public License 1.0 and is not in this repository; without it the editor says
  Spec is missing.
- **The engine**: three r187, three-vrm 3.5.5 and `@vrmxg/*` come from the VRMXG engine at the commit pinned in
  `vrmxg.json`, found by `scripts/engine.mjs`: `$VRMXG_ENGINE`, else `.engine/`, else a `vrmxa-game-engine` checkout
  beside this folder or a parent. `npm run engine fetch` clones the pinned commit into `.engine/` and installs it.
  `oneCopy` refuses a build with two copies of anything.
- **Renderer**: `?renderer=webgpu` or `?renderer=webgl` forces one; otherwise WebGPU where there is an adapter.
- **From the page**: `window.__hairEditor` (`info`, `editor`, `tool`, `view()`, `tryOn()`, `item()`) and its probe
  commands, `window.__hairEditor.commands`: `newDocument('empty' | 'blockout' | 'sample')`, `convert()` (per group:
  quads, triangles, vertices, open and overfull edges), `exportItem()` (the item's size and rig counts), `still({ size,
  view })` (a PNG data URL of the stage), `generateSample()` (the sample made afresh on this head).
- **Samples**: `samples/sample-hair.json`, ours, made on Spec by `src/samples/generate.js` (run `generateSample()` in the
  page and store its text to remake it). New → Block out starts Fringe, Sides and Back groups and the crown.
- **Notices**: a build lists its bundled packages, and Spec and the clips when it carries them (`npm run spec` copies
  them into `public/models/`), in `THIRD-PARTY-NOTICES.txt`.
- **Keys**: V select, D draw, G move, T twist brush, W wall between the selected curves, J weld the selected anchors, U guide, X scissors, C walls or mesh, ⌫ delete, ⌘Z / ⇧⌘Z undo and redo, ⌘S save; Enter, Esc or a double click finishes a curve.
- **Export**: a `.vrmxw` hair item: the hair rigged by `src/core/rig.js` (chains planned by hair-locks), written by hair-locks' GLB writer placed by Spec's head bone, wrapped by vrmxa-core's item writer with the document in the extension `x-xocialize.hair-editor` (provisional). It asks who made it and under what licence. **Open** reads a `.vrmxw` made here back into the editor. **Try on** shows the item merged onto Spec (vrmxa-core's `mergeWorn`), with vrmxa-core's starter clips (Apache-2.0) copied by `npm run spec`.
- **Files**: Save writes `hair.vrmxa-hair.json` (format `vrmxa-hair-editor`, version 1, every default written out); Open reads one back through the validator. The page also keeps the document in `localStorage` between visits.

## Embedded in VRMXA Avatar Studio

The studio's Hair › Locks screen mounts `src/App.vue` with `embedded` and these props:

| Prop | |
|---|---|
| `document` | the document text to open (a hair piece made here, read from inside the item) |
| `previous` | that piece's manifest: **Keep** writes its next revision (same id, revision + 1) |
| `storageKey` | where the work in progress is kept between visits (one per character and piece) |
| `defaultName`, `defaultAuthor` | the Keep dialog's starting name and author |

Embedded, there is no New or Try on (the studio's stage shows the character); **Keep** emits `keep` with
`{ bytes, name, replaces }` (the `.vrmxw`) instead of downloading, and **Hair** (back) emits `close`. The studio aliases
`@hair-editor` to `src/` and `@hair-locks` to `packages/hair-locks/src/index.js`; the editor's own `@` imports resolve to
the studio's `app/src`, which `src/studio` copies.

## How it is put together

| Folder | What |
|---|---|
| `src/App.vue` | The one screen: tools, viewport, display panel, About with the credit |
| `src/viewport/` | `Viewport.vue` (Spec on the studio's stage, `src/studio/stage/engine.js`), `overlay.js` (lines and anchors on either backend) |
| `src/core/` | The editor's model and maths, with no DOM and no three objects: `document.js` (format, validator, limits), `curve.js`, `wall.js`, `rows.js` (where loops go), `convert.js` (to quads), `crown.js`, `tube.js` (profile locks and twist), `ribbon.js` (flat locks), `zip.js`, `join.js` (locks that grow together), `volume.js`, `rig.js` (bones and weights), `export.js` (the hair item), `history.js` |
| `src/editor.js` | The editor's state and actions over the document: what the panels and the viewport call |
| `src/viewport/hairView.js` | What the viewport draws for a document, and picking |
| `src/credit.js` | The credit line, in one place |
| `src/studio/` | Pieces of VRMXA Avatar Studio: design tokens and styles, components, the stage (`stage/engine.js`) |
| `src/stage-effects/` | The studio's stage effects (the reveal the stage plays) |
| `packages/hair-locks/` | Locks and strokes to rigged hair: quads, UVs, bones, skin weights, spring bones and the VRM hair item (`@hair-locks`). Its own package, tests (`npm run test:hair-locks`, after `npm ci --prefix packages/hair-locks`) and [README](packages/hair-locks/README.md) |
| `tests/` | vitest |

`@` is `src/studio`. `@vrmxa-core` is the public [vrmxa-core](https://github.com/xocialize-code/vrmxa-core) library,
installed from GitHub at a pinned commit.

## Contributing

Contributions are welcome under Apache-2.0. Two sources are off limits, and nothing here may be taken or adapted from
them:

- **Stylized HairMesh Creator V2 and later (HairHarpy, the C++ version)**: its source is excluded from the author's
  permission.
- **The Blender port of V1 (`hairmesh`, GPL-3.0-or-later)**: a separate work under a licence this repository can't
  take.

`tests/credit.test.js` checks that the credit stays word for word in the README, NOTICE, `package.json` and the app,
and that no source file points at either.
