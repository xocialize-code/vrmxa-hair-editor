# V1 inventory: what Stylized HairMesh Creator 1.0.3 holds, and what each part becomes

> Hair editor based on Stylized HairMesh Creator / HairHarpy by catarackta — <https://catarackta.netlify.app/>

| | |
|---|---|
| Source | `hair-modeler.html`, 1.0.3, SHA-256 `f0de637600a2f2a44c804c94cef151eb4c85e408188da5bb523fddf46601050d`, read-only at `reference/stylized-hairmesh-creator-v1.0.3/` (git-ignored) |
| Terms | The author's written permission (2026-11-27) to use, adapt and modify the V1 source, and (2026-11-28) to release it under MIT or Apache-2.0: see [NOTICE](NOTICE). Our version is adapted, not a clean room, and need not match V1 |
| Phases | The phases named below are the editor's build stages (see the README) |
| Made | 2026-11-27, by reading the page's section markers and their functions. Each phase reads its sections closely before adapting them, and corrects this table |

## How V1 is built

- **One ES module**, lines 625–17102 of the page, about 16,500 lines. It is readable and not minified, with English
  comments throughout. It imports three.js 0.160.0 (core, `TransformControls`, `GLTFLoader`, `FBXLoader`, the fat lines)
  from jsDelivr through an import map.
- **State is global.** It has one `items` map (id → item) and one settings object `S`. Item types: `group`, `curve`,
  `surface` (a wall between two curves `a` and `b`), `mesh` (a converted result), `guide`, `tube` (a modifier),
  `xmod` (an extra modifier), `crown`, `cap`, `imesh` (an imported mesh), `skin` (fill), and `tip`, `shell`, `even`.
  Items carry their three.js objects (`it.obj`, `it.surf`), so geometry and drawing are interleaved. Adapting means
  separating them: the data and maths go to `src/core/` (no three objects, no DOM), and the drawing goes to
  `src/viewport/`.
- **Anchors** are `{ id, pos: Vector3, smooth }`. A curve lists anchors, and curves share an anchor object at a weld or
  fork. Curves are cubic Béziers through the anchors, with automatic handles: Bessel tangents (the parabola through
  three anchors, weighted by chord length), shared tangents along a welded trunk, and rounding at junctions. This is the
  same family of curve `hair-locks` uses (`src/math/spline.js`), so the two meet easily.
- **Units are relative to the head.** `S.scale`, `S.headH` and `S.yRef` scale sizes, spacing and brush radii to the
  imported head. We work in metres in Spec's head-bone space (plan §6.1), so each constant that went through `S.scale`
  becomes metres, set once from Spec's head.
- **Undo** takes a snapshot of the scene on every commit (`snapshot` / `restore`). The project file is that snapshot
  plus the head's source file, the settings, the camera and the reference board (`projectData`, format
  `app: 'anime-hair-modeler', version: 1`, extension `.hairmesh`).
- **Drawing on demand:** a `wake` / `needsDraw` frame loop. The studio's stage already redraws only on change.

## The sections

Line numbers are within `hair-modeler.html`. **Adapt** = take V1's code into `src/core/` or `src/viewport/` and change
it as we like. **New** = we write our own for our app (V1's version is UI or launcher-specific). **Drop** = not taken.
**Later** = not in the first version.

| Lines | Section | What it does | Verdict | Phase |
|---|---|---|---|---|
| 641–759 | File bridge | The Windows/Linux launcher's local file server, a File System Access look-alike | Drop | — |
| 760–794 | Renderer / scene | three's renderer, the panes, the floor | **New**: the studio's stage on the VRMXG render host (done, phase 1) | 1 |
| 795–908 | State | `items`, `S`, item types, add and delete with their cascades (a curve's walls, modifiers, crowns, guide hits) | Adapt: the document model in `src/core/document.js`, the delete cascade with it | 2 |
| 909–1133 | Curve math | Bézier through anchors, Bessel and shared tangents, junction rounding, fairing, Taubin smoothing, even spacing, sampling, fitting handles to points | **Adapted** in `src/core/curve.js` (phase 2): Bézier, Bessel and shared tangents, roundness, fairing, sampling. Left for later: junction curves, rotated junctions, frozen handles, Taubin evening, handle fitting | 2 |
| 1134–1314 | Curve objects | Making curves and guides and their line objects; disc guides | Adapt the data parts; drawing through `viewport/overlay.js` | 2–3 |
| 1315–1512 | Undo / redo | Scene snapshots | **Done** (phase 2): `src/core/history.js`, named snapshots of our document | 2 |
| 1513–1581 | Anchor points rendering | Drawing anchors | New, on `overlay.anchors` (done for the test line, phase 1) | 2 |
| 1582–4408 | **Surface (NURBS loft) → quad topology** | 2,827 lines, 88 functions: resampling curves in parallel, lock sections, tips (point, flat, masks), evens, junction rows, the loft and the quad grid | **Partly adapted.** Phase 2: one wall's surface (`surfaceData`, 4005–4070) in `src/core/wall.js`. Phase 3: the row tables' core (`buildRowTables` 3640–, `spineRows` 1882–, `rowPlane`, `curveRowF` 2351–) in `src/core/rows.js`. Not yet: neighbours' and welded trunks' loops, guide and junction rows, tips beyond Point, shells, detail, relaxing | 2–3 |
| 4409–4598 | Union of locks: Y / X junctions | Shared runs, welds, joining locks, closing junctions | Adapt. **4b done differently:** `src/core/join.js` takes V1's sharedRun and facingWeldedAll; conversion leaves facing walls out along the shared run and stitches the trunk (V1's mergeTrunks idea) instead of Unite's junction curves, which opened holes on top of our welded trunks. Not covered: locks passing through each other with no shared anchors, locks in different groups | 4 |
| 4599–5242 | Head import | OBJ parsing, head materials and textures from OBJ, FBX and glTF | Drop: the head is Spec (D6). Read only for what curves need from a head (picking, offset) | — |
| 5243–5617 | Imported meshes | Extra meshes (hats, accessories) with a transform, mask and thickness | Later | — |
| 5618–5931 | Edge selection on meshes | Picking edge loops on meshes | Later, with mesh-to-curves | — |
| 5932–6302 | Mesh → curves & surfaces | Turning an existing hair mesh into curves and walls | Later. Valuable for bringing in existing hair | — |
| 6303–6416 | Camera | Panes, views, orbit, snap views, pan, dolly, frame all | New: the stage's orbit controls and framings | 1 |
| 6417–6722 | Transform gizmo | Axis presses, axis locks, local and world space, multi-target matrices | Adapt the multi-anchor logic onto r187's `TransformControls` | 2 |
| 6723–8404 | **Tools** | 105 functions: tool switching, brushes, placing points on the head, drawing curves, ribbons (Lock mode), cutting, welding, and more | **Adapt**, tool by tool. Phase 2 takes drawing and placing; phase 3 weld, cut, branch; phase 4 ribbons. **4b done:** flat locks (`src/core/ribbon.js`: ribAnchorVals, ribFrame, two-anchor branches, ribConvert), kept live; extrude, offset, glue and volume branches not taken yet | 2–4 |
| 8405–8449 | Picking helpers | Rays, picking anchors, guides, curves | Adapt; head picking is the stage's `pointOnHead` | 2 |
| 8450–9406 | Viewport input | Dragging anchors along curves, brush painting and selection, inflate, shell deformation | Adapt the anchor drag and brushes; shell later | 2–4 |
| 9407–9573 | Guide lines | Pencil guides, disc guides, zones | **Line guides adapted** (phase 3b): drawn as a screen line across curves, held loops and density zones (with `lockGuideRows` 2598– and `zoneWeight`). Disc guides and priority later | 3b |
| 9574–10954 | **Modifiers** | 73 functions: profiles (start, middle, end), sweep frames, tube rings, extra rings, masks and weights (twist, curls, density, extrude, offset, glue) | **Adapt** the chosen set. **4a done:** profiles (start, middle, end; presets; radius, rotation, tip) and twist (painted weights) in `src/core/tube.js`, kept live instead of converted into curves; **4d done:** curls (V1's Curls: four radii, four turns per quarter, phase, follow) and waves (V1's Noise as one plane, regular to irregular), more samples on curled locks (extraRings); glue, density, extrude, offset, masks and V1's anti-clipping (smooth the path, shrink on bends, thin where crowded) not taken yet | 4 |
| 10955–11451 | Crown | Connectors around the parting, attaching curves to them | **Adapted** (phase 3c) in `src/core/crown.js`: the template, `crownFit` (in the viewport), `createCrown` (`addCrown`), `crownData` (`crownMesh`, without the 'seam' whorl). Sliding and attaching anchors not done | 3c |
| 11452–11615 | Selection | Selecting items; zip (curves into one trunk) | Adapt selection (2); zip (4). **4b done:** `src/core/zip.js` (zipParts, zipApply, averaged trunk) | 2, 4 |
| 11616–11859 | Pie menu | Pie menus for tools, cut, lock curves | New: a small pie in Vue, if wanted | later |
| 11860–12081 | Keyboard | Shortcuts, isolate, solo | New: a short shortcut list; isolate later | 2 |
| 12082–12533 | Outliner | The item tree, renaming, smart rename | New: a Vue tree on the studio's components | 2 |
| 12534–13029 | Properties panel | Per-item properties, tool panels | New, in Vue | 2–4 |
| 13030–14032 | **Conversion** | Which groups convert; merge distances; collecting curves and walls into rows; the reference cube | **Partly adapted** (phase 3): `buildGroupMesh` / `mergeWeld` (13770–) in `src/core/convert.js`: lock walls on shared rows, welded at 4 % of the step, one mesh per group, point tips. Not yet: merging shared trunks, sewing seams, sliver removal, gradual tips, caps | 3 |
| 14033–14130 | Symmetry | Mirroring across x = 0 | **Adapted** (phase 3b): a group's live mirror, mirrored at conversion, `applySymmetry` as Make the mirror real (`bakeMirror`) | 3b |
| 14131–14280 | Duplicate; build and confirm conversion | Duplicating; building, regenerating, confirming the converted mesh | Adapt | 3 |
| 14281–14562 | Project save / open | `.hairmesh` JSON, credits card | New: our document (plan §6.2). Reading a `.hairmesh` file in is a possible later import | 2 |
| 14563–14954 | File window | Recents, thumbnails, presets, migration in | Drop the window. Migration later | — |
| 14955–15534 | FAQ | Help, search, picture puzzle, achievements, the chimera | Drop | — |
| 15535–15746 | Export / Bridge | OBJ, PLY, glTF, STL; Blender and Maya bridges | New: the hair item (plan §7). A bare-mesh glTF for debugging | 5 |
| 15747–15856 | Top bar toggles | X-ray, model colour, view settings, surface material | New, in Vue | 2 |
| 15857–15879 | Debug views | Edge debugging | Adapt if useful | — |
| 15880–15884 | UI helpers | Toast, HUD | New | — |
| 15885–16423 | References | Reference board and reference planes with images | Later | — |
| 16424–16874 | Frame loop | Visual sync, light, line depth, render on demand | New: the stage draws; `syncVisuals`'s rules for what shows when are adapted | 2 |
| 16875–17101 | Dock | Dockable tool, settings and convert windows | New: fixed panels | — |
| 17104–17535 | Bridge scripts | Blender and Maya add-ons (Python) | Drop | — |
| 7–429 | CSS, with the icons | Styles; 15 toolbar icons as base64 PNG | Drop; the studio's tokens and icons | — |

## Not taken, whatever the section

- The 27 embedded images: the favicon, the icons, and the FAQ and achievement pictures (character art). These are
  art, not source (permission rule P6).
- The Wolfcut example and any presets (not in this file anyway).
- Anything from V2 (HairHarpy) or from the Blender port.
