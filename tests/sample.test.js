// Phase 6: the sample hair (samples/sample-hair.json, made on Spec by src/samples/generate.js) and Block out.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument, blockOutDocument, BLOCK_OUT } from '../src/core/document.js';
import { placeCrown } from '../src/core/crown.js';
import { convertDocument } from '../src/core/convert.js';
import { hairItem } from '../src/core/export.js';
import { checkItem } from '@vrmxa-core/checker.js';
import { createEditor } from '../src/editor.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sampleText = fs.readFileSync(path.resolve(here, '../samples/sample-hair.json'), 'utf8');

describe('the sample hair', () => {
  it('is a valid document: Fringe, mirrored Sides, Back and the crown, with locks, a ringlet and a crown strand', () => {
    const r = parseDocument(sampleText);
    expect(r.ok).toBe(true);
    const d = r.document;
    expect(d.groups.map((g) => g.name)).toEqual(['Fringe', 'Sides', 'Back', 'Crown 1']);
    expect(d.groups[1].sym).toBe(true);
    expect(d.walls.length).toBeGreaterThanOrEqual(8);
    expect(d.tubes.some((t) => t.curl)).toBe(true);
    expect(d.crowns).toHaveLength(1);
  });

  it('converts cleanly: no edge carries more than two faces', () => {
    for (const g of convertDocument(parseDocument(sampleText).document)) {
      const e = new Map();
      for (const f of g.faces) f.forEach((a, k) => { const b = f[(k + 1) % f.length]; const key = a < b ? `${a}_${b}` : `${b}_${a}`; e.set(key, (e.get(key) || 0) + 1); });
      expect([...e.values()].filter((n) => n > 2).length, g.group).toBe(0);
      expect(g.quads).toBeGreaterThan(g.tris);
    }
  });

  it('exports an item the reference checker passes, within the bone budget', async () => {
    const { bytes, hair } = await hairItem(parseDocument(sampleText).document, { meta: { authors: ['Sample'], licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' } });
    expect((await checkItem(bytes)).filter((p) => p.severity === 'error')).toEqual([]);
    expect(hair.stats.fixedForBudget).toBe(0);
    expect(hair.rig.springs.length).toBeGreaterThanOrEqual(10);
  });
});

describe('Block out', () => {
  it('starts the Fringe, Sides (mirrored) and Back groups and the crown', () => {
    const doc = blockOutDocument(placeCrown({ scale: 0.0125, back: [0, 0.17, -0.1] }));
    expect(doc.groups.map((g) => g.name)).toEqual([...BLOCK_OUT.map((b) => b.name), 'Crown 1']);
    expect(doc.groups[1].sym).toBe(true);
    expect(doc.crowns).toHaveLength(1);
  });
  it('is one step in the editor, and the sample opens as one', () => {
    const m = new Map();
    const ed = createEditor({ storage: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } });
    ed.blockOut(placeCrown({ scale: 0.0125, back: [0, 0.17, -0.1] }));
    expect(ed.ui.undoName).toBe('Block out');
    expect(ed.openAsNew(sampleText, 'Open the sample hair')).toBe(true);
    expect(ed.document.groups[0].name).toBe('Fringe');
    ed.undo();
    expect(ed.document.groups.map((g) => g.name)).toContain('Sides');
  });
});

describe('notices for what a build carries', () => {
  it('list Spec and the clips only when the build has them', async () => {
    const { contentNotices } = await import('../scripts/notices.mjs');
    const os = await import('node:os');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hair-notices-'));
    expect(contentNotices(root)).toEqual([]);
    fs.mkdirSync(path.join(root, 'public/models/clips'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public/models/spec.vrm'), 'x');
    fs.writeFileSync(path.join(root, 'public/models/clips/idle.vrma'), 'x');
    const n = contentNotices(root);
    expect(n.map((c) => c.license)).toEqual(['VRM Public License 1.0', 'Apache-2.0']);
    expect(n[1].name).toContain('idle.vrma');
    fs.rmSync(root, { recursive: true, force: true });
  });
});
