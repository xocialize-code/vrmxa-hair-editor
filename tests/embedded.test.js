// Phase 7: the editor embedded in VRMXA Avatar Studio (its Hair › Locks screen), and items kept as new revisions.
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import App from '../src/App.vue';
import { parseDocument } from '../src/core/document.js';
import { hairItem } from '../src/core/export.js';
import { createEditor } from '../src/editor.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = fs.readFileSync(path.resolve(here, '../samples/sample-hair.json'), 'utf8');
const META = { authors: ['Tests'], licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };

describe('embedded in the studio', () => {
  it('opens the given document, offers Back and Keep, no New or Try on, and keeps the credit', async () => {
    const w = mount(App, { props: { embedded: true, document: sample, storageKey: 'test:locks', previous: { id: 'x', name: 'Bob', revision: 2 } }, attachTo: document.body });
    await nextTick();
    expect(w.find('#back').exists()).toBe(true);
    expect(w.find('#keep').exists()).toBe(true);
    expect(w.find('#new').exists()).toBe(false);
    expect(w.find('#try-on').exists()).toBe(false);
    expect(w.find('#export').exists()).toBe(false);
    expect(w.find('#credit').text()).toContain('catarackta');
    expect(window.__hairEditor.editor.document.groups[0].name).toBe('Fringe');
    await w.find('#back').trigger('click');
    expect(w.emitted('close')).toHaveLength(1);
    w.unmount();
  });

  it('keeps its work under the key it is given', () => {
    const m = new Map(), storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
    const ed = createEditor({ storage, key: 'studio:character-1' });
    ed.addStroke([[0.06, 0.16, 0.09], [0.07, 0.11, 0.1], [0.08, 0.05, 0.1]]);
    expect(m.has('studio:character-1')).toBe(true);
    expect(m.has('vrmxa-hair-editor:document')).toBe(false);
    expect(createEditor({ storage, key: 'studio:character-1' }).document.curves).toHaveLength(1);
  });
});

describe('a new revision of a hair piece', () => {
  it('keeps the item id and creation time, and counts the revision on', async () => {
    const doc = parseDocument(sample).document;
    const first = await hairItem(doc, { meta: META, name: 'Bob' });
    const m = first.item.manifest;
    const next = await hairItem(doc, { meta: META, name: 'Bob', previous: m });
    expect(next.item.manifest.id).toBe(m.id);
    expect(next.item.manifest.revision).toBe(m.revision + 1);
    expect(next.item.manifest.created).toBe(m.created);
  });
});
