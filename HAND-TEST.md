# Hand test: VRMXA Hair Editor 0.11.0

A hands-on check of the standalone editor before it goes into VRMXA Avatar Studio. Run it with
`npm run dev` (http://127.0.0.1:5230, after `npm run engine fetch` and with Spec reachable: `npm run spec`). Tick each
row as you try it: ✅ works, ❌ broken (say what), 👀 works but looks wrong, ⏳ not tried.

| # | Try | Expect | Result |
|---|---|---|---|
| 1 | Open the page | Spec with the hair framing; the renderer named under Display; no error note | ⏳ |
| 2 | New (file icon) → **The sample hair** | A fringe of four pointed clumps, mirrored sides with a ringlet each, back to the nape, the crown, a small strand up at the crown | ⏳ |
| 3 | Press **C** (Mesh) on the sample | One surface per group, no holes along trunks or where locks meet the crown; counts under Converted | ⏳ |
| 4 | **Try on** → Dance | The sample worn by Spec; the clumps and ringlets sway and settle; nothing pokes through the head | ⏳ |
| 5 | New → **Block out** | Fringe, Sides (mirrored) and Back groups in browns, the crown fitted on the head; Undo returns the sample | ⏳ |
| 6 | **D** (Draw): click four points down the side of the head, Enter | A curve; starting on a green crown anchor shares it | ⏳ |
| 7 | Draw a second curve beside it; select both (Shift); **W** | A wall between them; Bulge and Segments in Properties change it live | ⏳ |
| 8 | Select a group: **Volume** 10 mm | Its hair stands off the head, the root staying put | ⏳ |
| 9 | Select one plain curve → **Add profile**; edit the profile (drag a point, click an edge, double-click a point) | A swept lock; Start / Middle / End profiles; radius tapering | ⏳ |
| 10 | On that profile lock: **Add curls**, then Coil radius, Turns, Wind the other way | A ringlet that follows the settings | ⏳ |
| 11 | **Add twist**, then **T** and paint along it (Ctrl anticlockwise, Alt erase, Shift smooth) | The profile turns where painted; green and pink dots along the curve | ⏳ |
| 12 | Draw → **Flat lock**, four clicks, Enter; change Width and Rotation; **Convert to curves and a wall** | A strip facing you; then two curves and a wall | ⏳ |
| 13 | Select two anchors, Draw → Flat lock, click | A flat lock branching from between them | ⏳ |
| 14 | Select an anchor where curves meet → **Zip n below** | Their curves pulled into one trunk | ⏳ |
| 15 | Group → **Mirror across the head**, then **Make the mirror real** | A mirrored copy shown faint, then real curves in a group of their own | ⏳ |
| 16 | **Export** (name, made by, licence) | A `.vrmxw` downloads; **Open** reads it back into the editor | ⏳ |
| 17 | Undo / Redo (⌘Z / ⇧⌘Z) through the steps above | Each step undoes as one | ⏳ |
| 18 | Reload the page | The document is as it was (autosave) | ⏳ |
| 19 | Renderer **WebGL**, then **WebGPU** (Display) | The same hair on both | ⏳ |
| 20 | **About**, and the foot of the right panel | The credit to catarackta, linked; the Apache-2.0 release noted | ⏳ |

Notes:
