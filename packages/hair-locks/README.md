# hair-locks

Turns hair **locks** and **strokes** into finished hair for a VRM character: quads, UVs, normals,
bones, skin weights and spring bones.

> Licensed under the [Apache License 2.0](LICENSE) (since 2026-11-28); credit and terms in [NOTICE](NOTICE).

| | |
|---|---|
| What it is | A standalone JavaScript module (ES modules). The core has no dependencies and runs in Node and in a browser. |
| Made for | VRMXA Avatar Studio, PRD requirement APP-8 ("hair locks"). |
| Method | The curves-and-walls method of Stylized HairMesh Creator. Our own code; none was taken. See `NOTES.md`. |
| three.js | Optional. One file, `src/three-adapter.js`, imports it. |
| State | Version 0.2.0. Single locks and strokes. 103 tests pass. |

## What it does

| Input | Output |
|---|---|
| A **lock**: two or more curves, with walls between neighbours | A sheet (a hair card) or, closed, a tube. Clean quads, loops tighter on bends, columns merging towards the tip, optional caps. |
| A **stroke**: one curve and a profile | A swept ribbon or tube, with width, thickness, twist, taper, tip collapse, and start / middle / end profiles. |
| Either | UVs (u across, v root to tip), smooth normals, outward winding, a chain of bones under the head bone, skin weights by loop, and spring settings. A lock has its own chain; strokes that lie together share one. |
| A whole document | One mesh per group; one skeleton; a GLB hair item with skin, MToon material, colour texture and `VRMC_springBone`. |

## The data model

```
document
└─ group            one mesh, one colour ramp
   ├─ lock          anchors + curves + walls + settings      (mirror: true/false)
   │  ├─ anchors    points [x, y, z] in the head bone's space, metres
   │  ├─ curves     each lists positions in `anchors`, root first; two curves may share an anchor
   │  └─ walls      one per pair of neighbouring curves: columns, bulge
   ├─ stroke        anchors + settings                       (mirror: true/false)
   └─ strokeChains  whether strokes that lie together share a bone chain, and how many to a chain
```

- **Anchors are the only stored geometry.** Tangents are worked out from them.
- **Space:** the head bone's own space, metres. Hair follows the head. The mirror plane is x = 0.
- **Open lock** = sheet. **Closed lock** = tube. Two curves closed = a lens-shaped tube.
- The full description, with ranges, defaults and limits, is `FORMAT.md`.

## Use

```js
import { parseDocument, createHairBuilder, writeHairGlb } from '@xocialize/hair-locks';

const text = JSON.stringify({
  format: 'vrmxa-hair-locks', version: 1,
  groups: [{
    id: 'side', color: { root: [0.2, 0.13, 0.1], tip: [0.45, 0.3, 0.22] },
    locks: [{
      id: 'card',
      anchors: [[0.09, 0.17, 0.05], [0.115, 0.08, 0.05], [0.11, -0.02, 0.04],
                [0.1, 0.17, 0.02], [0.122, 0.08, 0.015], [0.115, -0.02, 0.02]],
      curves: [{ anchors: [0, 1, 2] }, { anchors: [3, 4, 5] }],
      mirror: true,
    }],
  }],
});

const parsed = parseDocument(text);          // refuses malformed or oversized input
if (!parsed.ok) throw new Error(parsed.errors[0].message);

const builder = createHairBuilder();         // keep it: it holds the cache
const hair = builder.build(parsed.document); // { groups, rig, stats }

// later: change one lock and build again; only that lock is rebuilt
parsed.document.groups[0].locks[0].anchors[2][1] -= 0.02;
console.log(builder.build(parsed.document).stats); // built: 1

// a GLB hair item, placed by the body's head bone at rest
const glb = writeHairGlb(hair, { headBoneName: 'J_Bip_C_Head', headTranslation: [0, 1.3716, -0.0247], headRotation: [0.0054, 0, 0, 0.99999] });
```

With three.js:

```
import { buildHairGeometry, createHairObjects, exportHairGlb } from '@xocialize/hair-locks/three';

const { groups, rig, stats, hair } = buildHairGeometry(doc, { builder }); // a BufferGeometry per group
const objects = createHairObjects(hair, headBone);   // bones under the head, a SkinnedMesh per group
const glb = exportHairGlb(hair, headBone);           // reads the head bone's name and rest transform
```

### Storing a document

Store what `fillDefaults(document)` returns, not the bare document. It has every default written
out and names the module version, so a later change of a default does not change stored hair. The
rule is in `FORMAT.md`, "Defaults, and what happens when they change".

### What a build returns

| Field | Content |
|---|---|
| `groups[i].mesh` | `positions`, `normals`, `uvs`, `skinIndex` (4 per vertex), `skinWeight` (4 per vertex), `indices`, and `ranges` (which vertices belong to which piece). Typed arrays. |
| `groups[i].pieces[j].mesh` | One lock or stroke on its own: the same arrays plus `quads`, `tris` (true triangles, at point tips and odd caps), `curveVerts` (one vertex per curve per loop), `spine`, `canon` (which vertices are the same point). |
| `groups[i].pieces[j].chain` | The id of the chain the piece follows, or `null` when it is fixed to the head. Strokes on one shared chain have the same id, such as `wisp-1+2` (wisp-1 and two more). |
| `rig.joints` | `{ name, parent, position }`. Joint 0 is the head bone. Positions are in the head bone's space. Maps directly onto glTF nodes and a skin. |
| `rig.springs` | `{ name, joints: [{ joint, stiffness, gravityPower, gravityDir, dragForce, hitRadius }, …, { joint }] }`. The last joint is the tail. Maps directly onto `VRMC_springBone`. |
| `stats` | `pieces`, `built`, `reused`, `vertices`, `triangles`, `joints`, `chains`, `sharedChains`, `fixedForBudget`. |

### Main exports

| Export | For |
|---|---|
| `buildCurve`, `fitAnchors`, `transportFrames` | Core maths: curve through anchors, freehand line to anchors, twist-free frames. |
| `buildStroke`, `buildLock` | One piece to a mesh. |
| `rigPiece`, `SPRING_DEFAULTS` | Bones, weights and spring settings for one piece. |
| `rigShared`, `groupTogether`, `SHARE_DEFAULTS` | One chain for several strokes; which strokes lie together. |
| `joinWithMirror`, `mirrorMesh` | Mirroring. |
| `validateDocument`, `parseDocument`, `LIMITS` | The document format. |
| `fillDefaults`, `MODULE_VERSION` | A copy of a document with every default written out and the module version in it. Store that one. |
| `createHairBuilder`, `buildHair` | Document to finished hair, with the cache. |
| `writeHairGlb` | The GLB hair item. No three.js needed. |

## Run the tests

```bash
npm install
```

```bash
npm test
```

Node's built-in test runner; Node 20 or later. `npm install` is needed only for the adapter test and
the demo (it fetches `three` and `@pixiv/three-vrm`). The core tests need nothing.

| Test file | Covers |
|---|---|
| `test/math.test.js` | Curves, arc length, fitting, frame continuity and no collapse. |
| `test/stroke.test.js` | Loop placement, sweep, taper, tip collapse, twist, profiles. **The radial strand case: the earlier frame collapses, ours holds.** |
| `test/lock.test.js` | Sheets, tubes, lens, bulge side, equal loop counts, column merging, caps, watertightness. |
| `test/rig-mirror.test.js` | Weights sum to 1, every vertex bound, the skeleton, mirror symmetry, joined centre locks. |
| `test/document-build.test.js` | The five fixtures, 70 validator rejections, 1,500 rounds of random damage, cache hits. |
| `test/share.test.js` | Strokes sharing a chain: which ones group, the chain's place, weights, mirror sides alike, the cache, the hair item. |
| `test/glb.test.js` | The GLB's structure, skin data, bind matrices, springs, the PNG. |
| `test/three-adapter.test.js` | Geometry per group, skinning at rest, export; three is imported by one file only. |
| `test/docs.test.js` | The examples and limits in `FORMAT.md` and this file match the code. |
| `test/defaults.test.js` | `fillDefaults`: the filled document is valid, builds the same hair byte for byte, holds every default; `moduleVersion`; the module version matches `package.json`. |

Fixtures are in `fixtures/` (written by `npm run fixtures`):

| File | What |
|---|---|
| `fringe.json` | Five flat cards across the forehead. |
| `twisted-tube.json` | A thick tube of four curves, three quarters of a turn, capped. |
| `mirrored-pair.json` | A mirrored side lock, a centre lock joined with its image, a mirrored stroke. |
| `radial-stroke.json` | Strokes that run straight out from the head. |
| `stroke-bundle.json` | Seven thin strokes side by side, mirrored: three bone chains a side instead of seven. |

## Run the demo

```bash
npm run demo
```

Then open <http://localhost:5179/demo/>.

- The demo loads the base model from `VRMXA_Specification/assets/spec/spec.vrm`, looked for beside
  this repository. Another body: `node demo/serve.mjs --vrm path/to/body.vrm`. If no body is found,
  the page asks for a file.
- Pick a piece in the list and drag a blue anchor. The panel says how many pieces were rebuilt; the
  rebuilt one flashes orange.
- "Mirror the selected piece", "Show quads", "Show bones", "Play springs".
- "Download hair item" writes the GLB.
- `?doc=none&vrm=/out/x.vrm` shows a `.vrm` as it is (used to look at a merged avatar).

Screenshots from a browser are in `demo/shots/`.

## Tools

| Command | Does |
|---|---|
| `node tools/export-glb.mjs doc.json out.glb --body spec.vrm` | Builds a document and writes the hair item, placed by that body's head bone. |
| `node tools/merge-check.mjs --merge path/to/vrmMerge.js --body spec.vrm --hair out.glb --out merged.vrm` | Runs the app's merge step on the item and checks the result. The merge step is not part of this module; its path is given on the command line. |

`samples/example-hair.glb` is the demo hairstyle exported for `spec.vrm`.

## What was verified, and how

| Claim | How it was checked | Result |
|---|---|---|
| Frames do not collapse or spin | Tests: unit and square vectors at every sample; planar curve keeps its normal; a helix returns with the twist geometry predicts; radial and tangential-to-radial curves stay continuous | Pass |
| The earlier strand frame fails on a radial strand | Its formula, restated in the test and run | Zero width when axis-aligned; turns up to 167° between points when slanted |
| Equal loop counts across a lock's curves | Tests on every lock and every fixture | Pass |
| No degenerate faces, consistent winding | Tests on every mesh: no repeated vertex in a face, no zero-area triangle, every shared edge runs opposite ways in its two faces | Pass |
| Capped tubes are watertight and face outward | Tests: no boundary edges; positive signed volume | Pass |
| UVs in range, v rising root to tip | Tests on every fixture piece | Pass |
| Weights sum to 1, every vertex bound | Tests, on pieces, on group meshes and on the GLB's bytes | Pass |
| Mirror symmetry | Tests: exact reflection; joined centre lock symmetric to 0.02 mm | Pass |
| Validator refuses bad input and never throws | 70 named rejections; 1,500 rounds of random damage, everything that passed was then built | Pass. This found one real hole (a list with a missing entry), now closed. |
| Only the changed lock is rebuilt | Tests on the cache; and in the browser: dragging one anchor reported "Rebuilt 1 of 20" | Pass |
| The GLB is a sound hair item | The `vrm` skill's inspector on `samples/example-hair.glb` | "no problems found": 1 mesh, 1 MToon material, 1 texture, 76 joints, 23 springs |
| The item merges onto `spec.vrm` | `tools/merge-check.mjs` with the app's merge step, then the inspector on the result | 23 springs carried over, 75 bones added under the body's head bone; the merged file is a valid VRM 1.0 |
| The merged avatar looks right and its hair sways | Loaded in a browser with three-vrm; screenshots; the hair's joints measured moving while the head swayed, by up to 8 to 10 cm. The browser pane was hidden for the last run and only a few frames ran, so read that as "it moves", not as a clean number. | Pass (`demo/shots/14` to `16`) |
| Strokes that lie together share a chain | Tests (`test/share.test.js`); in the browser the bundle fixture showed "6 bone chains, 4 of them shared" for 14 pieces and swayed (joints 0.2 to 1.1 cm from rest, over 302 frames); turning a shared joint moved all three of its strokes and not the next tuft | Pass (`demo/shots/17`, `18`) |
| A document with its defaults written out builds the same hair | Tests: the GLB from the filled document equals the GLB from the original, byte for byte, for the example, the five fixtures and the `FORMAT.md` example | Pass |
| A rebuild gives the same bytes | The example built in Node 26.12.1 from separate processes, from a warm cache, with keys reordered: one hash. Node 26.12.1 against Chrome 156: same length, another hash (joint positions differ in the last digit; 14 of 13,683 normal components differ by under 2e-17). Safari not tried. | Same bytes within one runtime. Across runtimes, equal within rounding only: do not compare by hash. |
| The demo works | In a browser: load, a real pointer drag of an anchor, mirror toggle, springs. No console errors. | Pass (`demo/shots/`) |

## Decisions by the owner (2026-11-16)

| # | Question | Decision |
|---|---|---|
| 1 | Is hair made from locks a hair item, or part of drawn hair in the edit document? | **A hair item.** |
| 2 | How does it get into a `.vrm`? | **Hair items are baked into the VRM when the character is exported.** A VRMXA keeps a `.vrm` inside for quick previews, and also keeps the data needed for the enhancements being built. So this module's job ends at the hair item; baking is the export step. |
| 3 | One bone chain per piece, or one shared by a group of strokes? | **Locks keep one chain each. Strokes that lie together share one, three to a chain by default.** Decided and built on 2026-11-16, from a study of VRoid hair kept by Xocialize LLC: in 34,378 VRoid hairstyles a chain drives about three cards. The same research also set two defaults, decided and changed on 2026-11-16: the head holds half a piece's length, 20 cm at most (it was 12 %), and joints sit about 4.5 cm apart (it was 7 cm). Chain-count warnings were suggested too; not decided, not built. |
| 4 | Does the method study stay in the module? | **No.** Since the module went public (2026-11-28) it is kept privately by Xocialize LLC, with the VRoid chain study. |
| 5 | Where does a hair item keep its editable lock document? | **Inside the hair item, as an extension** named `x-xocialize.hair-locks` (item format decision W14; PRD APP-11). The document is stored as `fillDefaults` returns it: every default written out, and the module version. When that version differs from the app's, the app keeps the stored finished hair until the person edits it. Writing the `.vrmxw` is the app's item writer; this module's job ends at the hair item's model and the filled document. |

Still open in the specification (issue G22): whether the document's format can be specified. That
waits on the answer from the method's author.

## Limits and what is not built

**Out of scope for this version:**

- **Locks that share roots, junctions, and seams between locks.** Each lock is meshed on its own.
  Two locks that touch are not stitched and their loops are not lined up.

**Not built:**

| Missing | Note |
|---|---|
| Hard edges | Normals are smooth everywhere, also along a lock's curves. |
| A loop pinned on a corner | Loops crowd at a corner; none sits exactly on it. |
| Colliders | The hair item has none, like HairDeck's. Long hair passes through the shoulders. |
| Sharing beyond strokes | Strokes that lie together share a chain. A lock never shares, and a stroke never joins a lock's chain. |
| A warning for too many chains | The only limit is 1,024 bones. The research suggests warnings above 24 and 48 chains. |
| Outlines, alpha, per-group materials | One MToon material and one colour texture for the whole item. |
| Drawing in the demo | The demo edits anchors. It does not draw new strokes; `fitAnchors` is tested but not wired to a pen. |
| Thickness for sheets | A sheet is a single surface, shown double-sided. |
| Baking into a `.vrm` | This module writes a hair item. Hair items are baked into the VRM when the character is exported (decision 2 above); that is the app's step. |

**Not verified:**

- Other VRM viewers (UniVRM, VRChat, VSeeFace). Only three-vrm 3.5.5 in a browser was tried.
- The look under the app's own lighting and outline settings.
- Speed on large documents. Only the demo hairstyle was timed (31 pieces, 4,561 vertices, on an
  Apple M5 Max). In Node: 19 ms for the first full build, 8 ms once warm, under half a millisecond
  to rebuild after one lock or one shared stroke changes, validation included. In the browser:
  12 to 70 ms for the first build and about 1 ms after a drag.
- Whether shared chains look better or worse than separate ones. They were seen to work, not
  compared by eye.
- How the new root hold looks. With half of each piece held, hair sways less than it did. It was seen
  to sway in the browser; nobody has judged the look in the app.
- Screenshots 05 and 06 in `demo/shots/` were taken before the wisps were added to the example.
- Joint names are unique within one item (`HairLock_<piece id>_NN`). Two items merged onto one body
  would need different piece ids or a prefix; this was not tried.

## Files

| Path | Content |
|---|---|
| `src/math/` | `vec.js`, `spline.js`, `fit.js`, `frames.js`. No dependencies. |
| `src/rows.js`, `src/surface.js` | Loop placement; cross-sections to quads, UVs, normals. |
| `src/stroke.js`, `src/lock.js` | The two kinds of piece. |
| `src/rig.js`, `src/share.js`, `src/mirror.js` | Bones, weights, springs; which strokes share a chain; mirroring. |
| `src/document.js`, `src/build.js` | The format and validator; the builder and cache. |
| `src/defaults.js`, `src/version.js` | `fillDefaults`; the module version. |
| `src/glb.js` | The GLB writer, with a small PNG encoder. |
| `src/three-adapter.js` | The only file that imports three. |
| `demo/`, `fixtures/`, `tools/`, `samples/`, `test/` | As named. |
