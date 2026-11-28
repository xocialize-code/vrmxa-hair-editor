# Notes: the method, in our own words

This module implements the curves-and-walls method of the web app **Stylized HairMesh Creator** by
catarackta. The method is theirs. The code here is ours.

## No code was taken

- No code was copied, translated or paraphrased from Stylized HairMesh Creator or from its Blender
  port (`hairmesh`, GPL-3.0-or-later).
- No identifiers, file layout or tuned constants were reused. Every number in this module is our
  own choice; the table at the end says why each was chosen.
- **How the method was studied.** A separate reader read the reference's geometry code and user
  documents and wrote a description in plain words, under the rule: no code, no names, no numbers.
  That text is kept by Xocialize LLC as the record of the study. The session that designed and wrote `src/`
  worked from that text. It saw the reference's file names and line counts; it did not open the
  reference's source files.
- **What this does not settle.** Whether an independent implementation of a method is clear of the
  reference's licence is a legal judgement. The owner asked the method's author; she agreed
  on 2026-11-28 to a release under MIT or Apache-2.0, and the module is Apache-2.0 (`LICENSE`, `NOTICE`). An earlier review session did read the reference closely; that session
  wrote none of this code.

## The method

**Curves.** The artist places a few anchors along a strand, root to tip. A smooth curve runs through
them. Only the anchors are stored; the tangents are worked out from them. Moving an anchor reshapes
the curve.

**Walls and locks.** Neighbouring curves are joined by walls. Curves joined by walls make a lock.
With walls between consecutive curves only, the lock is a sheet: a hair card. With a wall from the
last curve back to the first, it is a tube. A wall can bow outward.

**Loops.** The lock needs cross-loops from root to tip, and every curve must carry the same number
of them, or the walls cannot be filled with quads. The loops are placed along a spine, the middle
line of the lock, and are closer together where the lock bends.

**Quads.** Each wall becomes a grid: loops one way, columns the other. Where the lock narrows to a
tip, columns are merged so the quads do not become slivers. The ends of a tube can be capped.

**Mirroring.** A lock can be mirrored across the head's centre plane. Anchors on the plane belong to
both halves.

That is the method. What follows is how this module does each step.

## How this module does it

| Step | Our way | File |
|---|---|---|
| Curve through anchors | Cubic Hermite spans. Knots are spaced by the square root of the chord (centripetal spacing), which does not loop or overshoot between unevenly spaced anchors. The tangent at an inner anchor is the slope of the parabola through it and its two neighbours. An end anchor, or an anchor marked as a corner, takes the tangent that makes its span a parabola. | `src/math/spline.js` |
| Arc length | A running sum over 16 samples per span, looked up by binary search. Everything else addresses a curve by arc length. | `src/math/spline.js` |
| Freehand to anchors | One mechanism: measure the stroke against the curve the anchors actually produce, add the worst stroke point as an anchor, repeat; then try removing anchors. Sharp turns are found first and kept as corners. | `src/math/fit.js` |
| Frames | The double reflection method of Wang, Jüttler, Zheng and Liu (2008), a published algorithm. On top of it, our own addition: where "away from the head" is well defined the normal is turned towards it by a rotation about the tangent; where it is not, the carried normal is kept. | `src/math/frames.js` |
| Matching curves | Every curve is sampled at the same stations. If all curves of a lock have the same number of anchors, anchors in the same position belong together and each span is divided by arc length, so the artist controls the ribs. Otherwise each whole curve is divided by arc length. The spine is the average of the matched points. | `src/lock.js` |
| Where loops go | A budget. Each step along the stations costs its length in loop spacings plus its turn in bend allowances; the neediest curve counts. Loops sit at equal amounts of budget. Loop order is correct by construction, so no repair passes are needed. | `src/rows.js` |
| Bulge | A circular arc through the two curve points, with the sagitta as a share of the wall's width. 0.5 gives a half circle, so two curves closed with 0.5 on both walls make a round tube. | `src/surface.js` |
| Which way is outward | One sign for the whole lock, summed over all loops. Tube: the turning direction of the ring about the spine. Sheet: the side the spine's frame normal is on. Two curves closed: the first wall takes the frame's side, the second the other. | `src/surface.js` |
| Tips | Columns merge with an all-quad pattern: three columns become one across a band of four quads. A wall drops two columns once it has room for one and a half fewer. Coinciding vertices (curves that share a tip anchor, or `tip: "point"`) become true triangles. | `src/surface.js` |
| Caps | A hub vertex and kite-shaped quads, each taking two rim edges. An odd rim leaves one triangle. | `src/surface.js` |
| Mirroring | Normally a second piece: the finished mesh reflected. A lock with an edge curve on the plane is joined with its image before meshing, so the centre lock is one surface with one chain of bones. | `src/mirror.js` |

## What this module adds to a bare mesh

| Added | How | File |
|---|---|---|
| UVs | From the grid: u across the piece by wall width, v from root to tip by spine length. A tube has a seam column at u = 1. | `src/surface.js` |
| Normals | Smooth, weighted by the angle each face takes at the vertex, shared across the seam. | `src/surface.js` |
| Winding | A sealed surface is judged by signed volume. An open one is judged against an outward reference stored per vertex. | `src/surface.js` |
| Bones and weights | A chain along the spine under the head bone. Weights go by loop, two influences at most. The first stretch follows the head only. | `src/rig.js` |
| Springs | One spring per chain, the last joint a tail, in the pattern of the HairDeck hair item. | `src/rig.js`, `src/glb.js` |
| Shared chains | Strokes that lie together share one chain along their average line. Which strokes: taken in order, each takes its nearest free neighbours within reach. This is our own; the reference has no bones. | `src/share.js`, `src/rig.js` |
| A document format | Small JSON, versioned, validated, with limits. | `src/document.js`, `FORMAT.md` |
| Incremental rebuild | A cache keyed by each piece's own inputs. | `src/build.js` |
| A hair item file | GLB with skin, MToon material, a colour texture and `VRMC_springBone`. | `src/glb.js` |

## The stroke frame defect, and the fix

The earlier strand code (`hairDesign.js`, in the testing-ground app) took "outward from the head
centre" afresh at every point and made it square to the strand. For a strand that runs straight out
from the head that vector is zero.

This was a reading; it is now measured, in `test/stroke.test.js`:

| Case | Earlier frame | Ours |
|---|---|---|
| Strand exactly along a line through the head centre, axis-aligned | The across vector has length 0 at all 21 points. The ribbon has no width. | Full width (20 mm) at every loop. |
| Same, in a slanted direction | Rounding error is normalised into a direction. The across vector keeps its length but turns at random: up to 167° between neighbouring points, over 30° on 11 of the 20 steps. The ribbon is shredded. | Full width; the ribbon turns less than 1° between loops. |
| Strand that lies on the head and then flicks straight out | Not run. | Full width at every loop. |

The fix is the transported frame: it needs "away from the head" only as a hint, and only where it
means something.

## Numbers we chose, and why

| Number | Value | Why |
|---|---|---|
| Samples per span for arc length | 16 | A quarter-circle span measures to within 0.1 %. |
| Fit tolerance | 1 % of the stroke's length, never under 0.4 mm | Relative, so a short fringe and a long tail get a similar number of anchors. 1 % of 20 cm is 2 mm, about a pen wobble. |
| Corner angle when fitting | 65° over a window of 4 tolerances | Smooth hair bends stay under 60° in a window that small; zigzag tips do not. |
| Anchors per fitted stroke, most | 24 | The format's limit per curve. |
| Hint rejected as a first normal | Less than about 12° off the tangent | Closer than that the choice would be noise. |
| "Away from the head" trusted | From 0.2 to 0.6 of its length lying across the strand | A smooth hand-over between the two rules instead of a switch. |
| Loop spacing | 12 mm | About 20 loops on a 25 cm lock, the same order as the earlier strand code's 20 samples. |
| Bend per loop | 18° | 20 segments to a full circle, the usual count at which a ring reads as round. |
| Stations | 4 per loop spacing | Loops are placed between stations; a quarter of a spacing is fine enough. |
| Turn a station step may spend | One loop | Loops never crowd closer than about a quarter of a spacing, even at a sharp corner. |
| Loops per piece, most | 256 | A ceiling whatever the settings ask for. |
| Columns per wall | 3 | The smallest count that allows one all-quad merge (3 to 1). |
| Wall bulge | 0.15 of the wall's width | A gentle arch: enough to catch toon shading, not enough to read as a pipe. |
| Column merge | When the wall has room for 1.5 fewer columns | Columns never get much narrower than half their starting width. |
| Weld distance within a loop | 1 micron | Far below anything drawn, above rounding in metres. |
| Smallest face kept | 10⁻¹³ m² | A tenth of a millimetre by a micron. |
| Taper curve | Quadratic | A blade outline: full width for a while, then a quick narrowing. |
| Stroke width, thickness | 18 mm, 4 mm | The earlier strand code's defaults, so old strokes look alike. |
| Spring stiffness | 0.6 | VRM's default of 1.0 reads as wire. HairDeck's chains run 0.5 to 1.0. |
| Spring gravity | 0 | The drawn shape is the rest shape; any gravity makes it sag. |
| Spring drag | 0.4 | The same as HairDeck, so all hair on one head settles at the same rate. |
| Hit radius | The piece's own half width, 4 to 30 mm | A thick lock should not sink into a collider further than a thin one. |
| Joint spacing | 4.5 cm of free hair, 6 joints at most | The median spacing of 427,844 VRoid hair chains. A 20 cm lock, half of it held, gets 2 moving joints, as most VRoid chains have. (It was 7 cm until 2026-11-16.) |
| Root held by the head | Half the length, 20 cm at most | In 70,509 moving VRoid hair cards the head holds a median 58 % of the card (mean 52 %), and the held stretch levels off near 20 cm on long hair. (It was 12 % until 2026-11-16.) |
| No chain below | 4 cm | Too short to sway visibly. |
| Strokes per shared chain | 3 | The median number of cards one chain drives in 34,378 VRoid hairstyles (a study kept by Xocialize LLC). |
| Reach for sharing | 3 cm average gap | About two strokes of the default width side by side with a little air between them. |
| Points compared to judge "alongside" | 8 per stroke | Root, tip and six between: enough to tell alongside from crossing. |
| Plane snap for mirroring | 0.5 mm | Finer than a hand places, far above rounding. |
| Shade colour | 0.68, 0.64, 0.72 | A slightly cool shadow. HairDeck uses a neutral 0.6 grey. |
| Colour texture | 8 pixels per group by 64 | A root-to-tip ramp needs no more. |

## Known weak points

- **Arc-length matching can skew quads.** If two curves of a lock have very different shapes and
  different anchor counts, loops are matched by share of length and the quads between them lean.
  Giving the curves the same number of anchors puts the ribs where the artist wants them.
- **A corner is not guaranteed a loop of its own.** Loops crowd at a corner, but none is pinned
  exactly on it, so a sharp corner is cut by up to a quarter of a loop spacing.
- **Hard edges are smoothed.** Normals are smooth everywhere, also along the curves of a lock.
  There is no crease setting yet.
- **The root hold is a guess about where the hair leaves the head.** The default holds half of a
  piece. That suits hair that starts on the scalp and lies on it. A tail that hangs free from its
  root should ask for a small hold; the module does not work this out from the head's shape.
- **A surface drawn through itself folds.** The mesh stays valid (no degenerate faces, consistent
  winding), but no winding can face outward on both sides of a fold.
