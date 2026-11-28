# The hair locks document, version 1

The editable source of drawn hair: groups of locks and strokes. It is small JSON.

| | |
|---|---|
| Format name | `vrmxa-hair-locks` |
| Version | `1` (a whole number; this code reads version 1 only) |
| Units | Metres |
| Space | The **head bone's own space**: the hair follows the head, its size and its motion. In VRM 1.0 that is +Y up, +Z to the front, +X to the model's left. |
| Mirror plane | x = 0 |
| Status | The app's own data for now. It is **not** part of the VRMXA edit document (specification open issue G22). Decided 2026-11-16: hair made from locks is a **hair item**, not part of drawn hair. |
| Where it is kept | Decided 2026-11-16: **inside the hair item**, as an extension named `x-xocialize.hair-locks`. Its files go under `extensions/x-xocialize.hair-locks/` in the `.vrmxw` (item format section 10, decision W14; PRD APP-11). The item's model stays the finished hair. Store the document as `fillDefaults` returns it. Writing the `.vrmxw` is the app's job, not this module's. |

Reference code: `src/document.js` (validator, limits), `src/lock.js`, `src/stroke.js`, `src/rig.js`
(defaults).

## Example

```json
{
  "format": "vrmxa-hair-locks",
  "version": 1,
  "headCenter": [0, 0.09, 0],
  "groups": [
    {
      "id": "fringe",
      "name": "Fringe",
      "color": { "root": [0.2, 0.13, 0.1], "tip": [0.45, 0.3, 0.22] },
      "locks": [
        {
          "id": "fringe-1",
          "anchors": [[-0.03, 0.2, 0.05], [-0.035, 0.12, 0.12], [-0.02, 0.09, 0.124],
                      [0.0, 0.2, 0.055], [0.0, 0.12, 0.125], [-0.01, 0.09, 0.124]],
          "curves": [{ "anchors": [0, 1, 2] }, { "anchors": [3, 4, 5] }],
          "closed": false,
          "walls": [{ "columns": 3, "bulge": 0.1 }],
          "settings": { "tip": "open", "spring": { "stiffness": 0.7 } },
          "mirror": false
        }
      ],
      "strokes": [
        {
          "id": "wisp",
          "anchors": [[0.08, 0.17, 0.06], [0.11, 0.1, 0.05], [0.1, 0.0, 0.04]],
          "settings": { "profile": "crescent", "width": 0.014, "tip": "point" },
          "mirror": true
        }
      ]
    }
  ]
}
```

## The document

| Key | Required | Meaning |
|---|---|---|
| `format` | yes | `"vrmxa-hair-locks"` |
| `version` | yes | `1` |
| `moduleVersion` | no | The version of the module that wrote the document, as text like `"0.2.0"`. `fillDefaults` sets it. Building does not read it; it is there for the app. See "Defaults, and what happens when they change". |
| `headCenter` | no | The middle of the head, `[0, y, z]`. It is only a hint for which way hair faces. x must be 0. Default `[0, 0.09, 0]`, measured on `spec.vrm`. |
| `groups` | yes | A list of groups. May be empty. |

## A group

One group becomes one mesh and has one colour ramp.

| Key | Required | Meaning |
|---|---|---|
| `id` | yes | 1 to 40 characters from `A-Z a-z 0-9 _ . -`. Unique among groups. |
| `name` | no | Text for people, at most 60 characters. |
| `color` | no | `{ "root": [r, g, b], "tip": [r, g, b] }`, sRGB values 0 to 1, as a colour picker shows them. `tip` is optional and defaults to `root`. |
| `strokeChains` | no | How the group's strokes share bone chains. See "Shared chains" below. |
| `locks` | no | A list of locks. |
| `strokes` | no | A list of strokes. |

## A lock

Two or more curves with walls between neighbours.

| Key | Required | Meaning |
|---|---|---|
| `id` | yes | Same rule as a group's. Unique among all locks and strokes of the document. |
| `anchors` | yes | The lock's anchors, a list of `[x, y, z]`. |
| `curves` | yes | 2 to 8 curves. Each is `{ "anchors": [...], "corners": [...] }`. |
| `closed` | no | `false` (default): a sheet, with walls between consecutive curves. `true`: a tube, with a wall from the last curve back to the first as well. |
| `walls` | no | One entry per wall: curves − 1 for a sheet, curves for a tube. Wall *i* joins curve *i* and curve *i* + 1. |
| `settings` | no | See below. |
| `mirror` | no | `true` to mirror the lock across x = 0. |

**A curve** lists positions in the lock's `anchors`, root first. Two curves that list the same
anchor share it: move it once and both follow. That is how a lock comes to a single point at its
tip. `corners` lists positions *within the curve* (not at its ends) where the curve turns sharply
instead of passing smoothly.

**Matching.** If every curve of a lock has the same number of anchors, anchors in the same position
belong together: loops run from rib to rib. Otherwise each curve is divided by its own length.

**A wall**:

| Key | Range | Default | Meaning |
|---|---|---|---|
| `columns` | 1 to 8, whole | 3 | Quads across the wall at its widest. |
| `bulge` | −0.5 to 0.5 | 0.15 | How far the wall bows outward, as a share of its width at each loop. 0.5 is a half circle. Negative bows inward. |

A tube of two curves needs `bulge` of at least 0.02 and at least 2 `columns` on both walls;
otherwise it would enclose nothing.

**Lock settings** (all optional):

| Key | Range | Default | Meaning |
|---|---|---|---|
| `spacing` | 0.002 to 0.05 m | 0.012 | Distance between loops on a straight run. |
| `bend` | 5 to 90 degrees | 18 | Turn allowed per loop on a bend. Smaller means more loops on curves. |
| `taper` | `{ "start": 0..1, "tip": 0..1 }` | start 0.6, tip 1 | Extra narrowing about the spine: full width until `start` along the length, then down to `tip` × the drawn width. `tip` 1 means none. |
| `merge` | true / false | true | Merge columns where the lock narrows towards its tip. |
| `root` | `open`, `cap` | `open` | Close the root end of a tube. Ignored for a sheet. |
| `tip` | `open`, `cap`, `point` | `cap` | Close the tip of a tube with a cap, or pull the last loop to a point. `cap` is ignored for a sheet. |
| `follow` | 0 to 1 | 1 | How strongly the lock's face turns away from the head. |
| `spring` | object | see below | Bones and sway. |

## A stroke

One curve with a profile swept along it. The quick way.

| Key | Required | Meaning |
|---|---|---|
| `id` | yes | As for a lock. |
| `anchors` | yes | 2 to 24 anchors `[x, y, z]`, root first. (A freehand line is turned into anchors with `fitAnchors` before it is stored.) |
| `corners` | no | Positions of inner anchors that turn sharply. |
| `settings` | no | See below. |
| `mirror` | no | `true` to mirror the stroke across x = 0. |

**Stroke settings** (all optional):

| Key | Range | Default | Meaning |
|---|---|---|---|
| `width` | 0.001 to 0.1 m | 0.018 | Across the hair. |
| `thickness` | 0 to 0.05 m | 0.004 | Out from the head. |
| `profile` | see below | `flat` | The cross-section. |
| `profileMiddle` | 0 to 1 | 0.5 | Where the middle profile sits along the length. |
| `twist` | −4 to 4 turns | 0 | Turns of the profile about the curve. |
| `twistStart` | 0 to 1 | 0.5 | Where along the length the twist begins. |
| `lift` | −0.02 to 0.05 m | 0.002 | How far the stroke floats off its curve, away from the head. |
| `taper` | `{ "start", "tip" }` | start 0.5, tip 0.2 | As for a lock. |
| `root` | `open`, `cap` | `open` | For closed profiles. |
| `tip` | `open`, `cap`, `point` | `open` | `point` pulls the last loop to a point (tip collapse). |
| `spacing`, `bend`, `follow`, `spring` | | | As for a lock. |

**Profiles.** A profile is an outline in two dimensions: x across the hair, y out from the head, both
−1 to 1 (the built-in ones use −0.5 to 0.5, so `width` and `thickness` are the full size).

| Form | Meaning |
|---|---|
| `"flat"`, `"crescent"` | Built-in open profiles: a ribbon; a curved card of 5 points. |
| `"diamond"`, `"triangle"`, `"round"` | Built-in closed profiles of 4, 3 and 8 points. |
| `{ "points": [[x, y], ...], "closed": true }` | A custom outline: 2 to 16 points open, 3 to 16 closed. |
| `{ "start": ..., "middle": ..., "end": ... }` | Up to three profiles blended along the length. `middle` and `end` are optional. All must be open, or all closed. Outlines with different point counts are resampled to the largest count. |

## Spring settings

Each lock or stroke gets a chain of bones along its spine, under the head bone, and one spring.

| Key | Range | Default | Meaning |
|---|---|---|---|
| `stiffness` | 0 to 4 | 0.6 | Pull back towards the drawn shape. |
| `gravityPower` | 0 to 2 | 0 | Strength of gravity. |
| `gravityDir` | `[x, y, z]`, each −1 to 1, not all zero | `[0, -1, 0]` | Direction of gravity, in the world. |
| `dragForce` | 0 to 1 | 0.4 | Damping. |
| `hitRadius` | 0 to 0.1 m, or `null` | `null` | Collision radius. `null`: the piece's own half width, kept between 4 and 30 mm. |
| `joints` | 0 to 6 whole, or `null` | `null` | Moving joints in the chain. `null`: one per 4.5 cm of free hair, 6 at most. `0`: no chain; the piece is fixed to the head. |
| `hold` | 0 to 0.9, or `null` | `null` | Share of the length, from the root, that follows the head only. `null`: half the length, but never more than 20 cm. A piece that leaves the head at once, such as a tail, should ask for a small share. |
| `shared` | true / false | true | **Strokes only.** `false`: this stroke keeps a chain of its own. Not allowed on a lock. |

A piece shorter than 4 cm gets no chain.

## Shared chains

A lock always has its own chain. Thin strokes that lie side by side move as one tuft, so by default
they share one chain: it runs along their average line, and each stroke is weighted to it by how
far along its own length a vertex sits.

`strokeChains`, on a group (all keys optional):

| Key | Range | Default | Meaning |
|---|---|---|---|
| `mode` | `shared`, `each` | `shared` | `each`: every stroke gets its own chain. |
| `size` | 2 to 12, whole | 3 | Most strokes on one chain. |
| `reach` | 0.005 to 0.2 m | 0.03 | How far apart two strokes may run and still share: the average gap between their lines, measured at eight matching points from root to tip. |

Rules:

- Strokes are taken in the order they are listed. Each stroke not yet on a chain starts one and
  takes its nearest free neighbours within `reach`, up to `size`.
- Strokes share only with strokes of the same group, the same spring settings, and the same side:
  mirror images share among themselves, so both sides of the head come out alike. Spring settings
  are compared as they take effect: a value written out and the same value left to its default
  count as the same.
- A stroke much shorter than its neighbour, or pointing another way, is out of reach by the
  measure above and keeps its own chain.
- A stroke with `joints: 0`, or shorter than 4 cm, stays fixed to the head.
- The shared chain's hit radius, when not set, covers the tuft: the strokes' own half width plus
  their distance from the average line.

## Mirroring

| Case | Result |
|---|---|
| `mirror: true`, no curve on the plane | A second piece: the reflection. It has its own chain. Its id in the output is the source id plus `~m`. |
| An anchor within 0.5 mm of x = 0 | It is put exactly on the plane, and the piece and its reflection share it. |
| A sheet with one edge curve wholly on the plane | The sheet and its reflection are joined into **one** lock: no seam, one chain on the plane. |
| A sheet with both edge curves on the plane | Joined into one tube. |
| A tube with two neighbouring curves on the plane | Joined into one tube; the wall that lay in the plane is dropped. |
| Every anchor on the plane | One piece. It is its own reflection. |

Bulge needs no change of sign when mirrored: "outward" is decided from the geometry.

## Limits

A document over any limit is refused whole. Nothing is built from a refused document.

| Limit | Value |
|---|---|
| JSON text | 1,048,576 characters |
| Groups | 32 |
| Locks per group | 128 |
| Strokes per group | 512 |
| Locks plus strokes, whole document | 1,024 |
| Curves per lock | 8 |
| Anchors per curve, and per stroke | 24 |
| Anchors per lock | 96 |
| Anchors, whole document | 16,384 |
| Columns per wall | 8 |
| Columns across all walls of a lock | 48 |
| Points per custom profile | 16 |
| Any coordinate | Within 2 m of the head bone |
| Neighbouring anchors of a curve | At least 0.1 mm apart |
| Estimated size of the finished hair | 400,000 vertices |
| Loops per piece (applied when building) | 256 |
| Bones in the finished hair (applied when building) | 1,024; pieces past this are fixed to the head |

## Validation rules

- **Unknown keys are refused**, at every level. A newer version of the format must raise `version`.
- `moduleVersion`, when given, must be text of three whole numbers joined by dots, such as `0.2.0`.
- Every number must be finite. Lists must have no missing entries.
- Ids must be unique: group ids among groups, lock and stroke ids across the whole document.
- A curve must not list the same anchor twice in a row.
- `walls`, when given, must have exactly one entry per wall.
- The validator never throws, whatever it is given. It reports up to 32 problems, each with a path
  such as `.groups[0].locks[2].anchors[3]`.

| Function | Use |
|---|---|
| `parseDocument(text)` | For text from outside: checks the size, parses, validates. Returns `{ ok, document, errors }`. |
| `validateDocument(value)` | For a value already in memory. Returns `{ ok, errors }`. |
| `assertDocument(value)` | Throws `HairDocumentError` with `.errors` if the value is not valid. |
| `fillDefaults(value)` | Returns a copy with every default written out and `moduleVersion` set. For storing. Throws `HairDocumentError` if the value is not valid. |

## Defaults, and what happens when they change

A key left out of a document takes the module's default. So a bare document means something else
after a default changes. The module's answer: **a stored document carries its own defaults.**

**The rule the module follows**

| Change | What it raises | Effect on a stored document |
|---|---|---|
| A plain default changes (a value in a "Default" column above) | The module version | None, if the document went through `fillDefaults`: it does not use the default. |
| An automatic rule changes (see below), or the way hair is built from a full document | The module version | The document may rebuild a little differently. Its `moduleVersion` says it was written by another version. |
| A key is added, removed, or given another meaning or range, so that a document valid before is refused or read differently | The format `version` | The module refuses versions it does not read. |

So a change of a default does **not** raise the format version. It is made harmless by storing
documents with their defaults written out, and it raises the module version.

**How to store a document**

1. Pass it through `fillDefaults(document)` and store the result.
2. When reading it back, compare its `moduleVersion` with `MODULE_VERSION`. If they differ, a
   rebuild may not equal the finished hair stored beside it. Keep the finished hair until the user
   edits.

`fillDefaults` returns a new document; the one given is not changed. The hair built from the result
is the same as the hair built from the original, byte for byte (a test checks this on every fixture).

**What it writes out**

| Where | Written out |
|---|---|
| The document | `moduleVersion`, `headCenter` |
| A group | `name` (the id, if there was none), `color` with both `root` and `tip`, `strokeChains` with all three keys, `locks`, `strokes` (empty lists if there were none) |
| A lock | `closed`, `mirror`, `corners` on every curve, `walls` with one full entry per wall, every lock setting, the full `spring` |
| A stroke | `corners`, `mirror`, every stroke setting, the full `spring` with `shared` |
| A profile of start / middle / end | `end` (the start, if there was none). A missing `middle` stays out: it means "no middle". |

**Automatic values stay automatic.** A spring's `hitRadius`, `joints` and `hold` are written as
`null` when they were not set. `null` is not a default value: it is a rule that looks at the
finished piece (its width, its length). Writing a number instead would freeze it, and the hair would
stop adapting when a lock is made longer. The rule itself belongs to the module version.

**A document that did not go through `fillDefaults`** (no `moduleVersion`, keys left out) is read
with the defaults of the module that reads it.

**Size.** A filled document is about twice the size of a bare one: the example hairstyle goes from
7.5 KB to 13.5 KB (minified). The 1,048,576 character limit applies to the text as it is read, so
it applies to the filled text when that is what is stored.

**Module versions so far**

| Version | Changes to the finished hair |
|---|---|
| 0.1.0 | First code. One chain per piece. The head held the first 12 % of a piece. Joints 7 cm apart. |
| 0.2.0 | Strokes that lie together share a chain. The head holds half a piece, 20 cm at most. Joints 4.5 cm apart. Spring settings are compared as they take effect when strokes share. `fillDefaults` and `moduleVersion` added. |

`moduleVersion` was added to format version 1 on 2026-11-16, before any document was stored
anywhere. By the rule above a new key raises the format version; this one did not, because there
was nothing yet to keep compatible with.

## What the format does not hold yet

- Locks that share roots, junctions, and seams between locks.
- Colliders, and anything about the body.
- A way for a stroke to follow a lock's chain, or for locks to share one.
- Texture settings beyond the two colours of a group.
- Raw freehand points: a stroke stores its fitted anchors.
