// The editor's actions without a GPU: drawing, walls, deleting, undo, save, open, autosave.
import { describe, it, expect } from 'vitest';
import { createEditor, AUTOSAVE_KEY } from '../src/editor.js';

function memory() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
const side = (x) => [[x, 0.17, 0.08], [x + 0.02, 0.1, 0.09], [x + 0.025, 0.02, 0.08]];
function drawCurve(ed, pts) { for (const p of pts) ed.drawPoint(p); return ed.finishDrawing(); }

describe('the editor', () => {
  it('draws a curve click by click, as one undo step', () => {
    const ed = createEditor({ storage: memory() });
    const c = drawCurve(ed, side(0.05));
    expect(c.anchors).toHaveLength(3);
    expect(ed.ui.undoName).toBe('Draw Curve 1');
    expect(ed.ui.drawing).toBeNull();
    ed.undo();
    expect(ed.document.curves).toHaveLength(0);
  });

  it('ignores a second click on the same spot, and drops a one-anchor curve', () => {
    const ed = createEditor({ storage: memory() });
    ed.drawPoint([0, 0.17, 0.08]);
    ed.drawPoint([0.0005, 0.17, 0.08]);
    expect(ed.document.curves[0].anchors).toHaveLength(1);
    expect(ed.finishDrawing()).toBeNull();
    expect(ed.document.curves).toHaveLength(0);
    expect(ed.ui.message).toMatch(/at least 2/);
  });

  it('adds a freehand stroke as one curve', () => {
    const ed = createEditor({ storage: memory() });
    const c = ed.addStroke(side(0.05));
    expect(ed.sel.curves).toEqual([c.id]);
    expect(ed.ui.undoName).toBe('Draw Curve 1');
  });

  it('walls the selected curves in the order they were picked', () => {
    const ed = createEditor({ storage: memory() });
    const [a, b, c] = [0.03, 0.06, 0.09].map((x) => ed.addStroke(side(x)));
    ed.clearSelection();
    for (const x of [a, b, c]) ed.select('curve', x.id, { add: true });
    const made = ed.wallSelected();
    expect(made.map((w) => [w.a, w.b])).toEqual([[a.id, b.id], [b.id, c.id]]);
    expect(ed.ui.undoName).toBe('Add 2 walls');
    expect(ed.wallSelected()).toEqual([]);
    expect(ed.ui.message).toMatch(/already/);
  });

  it('moves anchors live and commits once', () => {
    const ed = createEditor({ storage: memory() });
    const c = ed.addStroke(side(0.05));
    ed.select('anchor', c.anchors[1]);
    ed.setAnchors([[c.anchors[1], [0.1, 0.1, 0.1]]]);
    ed.setAnchors([[c.anchors[1], [0.11, 0.1, 0.1]]]);
    ed.commitMove();
    expect(ed.ui.undoName).toBe('Move anchor');
    ed.undo();
    expect(ed.document.anchors[c.anchors[1]]).toEqual(side(0.05)[1]);
  });

  it('moves every anchor of the selected curves when no anchor is selected', () => {
    const ed = createEditor({ storage: memory() });
    const c = ed.addStroke(side(0.05));
    expect(ed.movingAnchors().sort()).toEqual([...c.anchors].sort());
  });

  it('deletes the selection with its walls', () => {
    const ed = createEditor({ storage: memory() });
    const [a, b] = [0.03, 0.06].map((x) => ed.addStroke(side(x)));
    ed.select('curve', a.id); ed.select('curve', b.id, { add: true }); ed.wallSelected();
    ed.select('curve', a.id);
    ed.deleteSelected();
    expect(ed.document.curves.map((c) => c.id)).toEqual([b.id]);
    expect(ed.document.walls).toHaveLength(0);
    expect(ed.sel.curves).toEqual([]);
  });

  it('changes settings live and records them on release', () => {
    const ed = createEditor({ storage: memory() });
    const [a, b] = [0.03, 0.06].map((x) => ed.addStroke(side(x)));
    ed.select('curve', a.id); ed.select('curve', b.id, { add: true });
    const [w] = ed.wallSelected();
    ed.setProps('wall', w.id, { bulge: 0.4 });
    ed.setProps('wall', w.id, { bulge: 0.5 });
    expect(ed.ui.undoName).toBe('Add Wall 1');
    ed.commitProps('Bulge');
    expect(ed.ui.undoName).toBe('Bulge');
    ed.undo();
    expect(ed.document.walls[0].bulge).toBe(0.15);
  });

  it('saves and opens, starting the undo list over', () => {
    const ed = createEditor({ storage: memory() });
    ed.addStroke(side(0.05));
    const text = ed.saveText();
    const other = createEditor({ storage: memory() });
    expect(other.open(text).ok).toBe(true);
    expect(other.document.curves).toHaveLength(1);
    expect(other.ui.undoName).toBeNull();
    expect(other.open('{"format":"nope"}').ok).toBe(false);
    expect(other.ui.message).toMatch(/Not a hair document/);
    expect(other.document.curves).toHaveLength(1);
  });

  it('keeps the document across a reload (autosave)', () => {
    const storage = memory();
    const ed = createEditor({ storage });
    ed.addStroke(side(0.05));
    expect(storage.getItem(AUTOSAVE_KEY)).toContain('vrmxa-hair-editor');
    const again = createEditor({ storage });
    expect(again.document.curves).toHaveLength(1);
  });

  it('autosaves a valid document while a curve is being drawn', () => {
    const storage = memory();
    const ed = createEditor({ storage });
    const c = ed.addStroke(side(0.05));
    ed.drawPoint([0.1, 0.1, 0.1]); // a new curve with one anchor, still being drawn
    ed.setProps('curve', c.id, { round: 0.2 }, 'Roundness'); // a step recorded meanwhile
    const again = createEditor({ storage });
    expect(again.document.curves).toHaveLength(1);
    expect(again.document.curves[0].round).toBe(0.2);
  });

  it('ignores a broken autosave', () => {
    const storage = memory();
    storage.setItem(AUTOSAVE_KEY, '{"broken": true');
    const ed = createEditor({ storage });
    expect(ed.document.curves).toHaveLength(0);
    expect(ed.document.groups).toHaveLength(1);
  });

  it('puts new curves in the selected group', () => {
    const ed = createEditor({ storage: memory() });
    const g = ed.newGroup();
    const c = ed.addStroke(side(0.05));
    expect(c.group).toBe(g.id);
  });
});

describe('the editor, phase 3b', () => {
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
  it('adds a guide, cuts a curve, splits a wall and bakes a mirror, each as one step', () => {
    const ed = createEditor({ storage: store() });
    const a = ed.addStroke(side(0.04)), b = ed.addStroke(side(0.08)), c = ed.addStroke(side(0.12));
    expect(ed.addGuide([{ curve: a.id, t: 0.5 }])).toBeNull();
    expect(ed.ui.message).toMatch(/at least two curves/);
    const g = ed.addGuide([{ curve: a.id, t: 0.5 }, { curve: b.id, t: 0.5 }]);
    expect(ed.sel.guides).toEqual([g.id]);
    ed.select('anchor', c.anchors[1]);
    const n = ed.splitAtAnchor();
    expect(n.anchors[0]).toBe(c.anchors[1]);
    expect(ed.ui.undoName).toBe(`Cut ${c.name}`);
    ed.select('curve', a.id); ed.select('curve', b.id, { add: true });
    const [w] = ed.wallSelected();
    ed.select('wall', w.id);
    const r = ed.splitSelectedWall();
    expect(ed.document.walls).toHaveLength(2);
    expect(ed.sel.curves).toEqual([r.curve.id]);
    const gid = ed.document.groups[0].id;
    ed.setProps('group', gid, { sym: true }, 'Mirror on');
    const m = ed.bakeMirror(gid);
    expect(ed.sel.group).toBe(m.id);
    expect(ed.ui.undoName).toBe(`Make ${m.name}`);
    ed.undo();
    expect(ed.document.groups).toHaveLength(1);
    expect(ed.document.groups[0].sym).toBe(true);
  });
});
