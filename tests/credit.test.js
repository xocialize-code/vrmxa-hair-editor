// The credit the author asked for is carried word for word: the README, NOTICE, the inventory, package.json and the app.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { CREDIT_TEXT, CREDIT_URL, APP_NAME } from '../src/credit.js';
import App from '../src/App.vue';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

describe('the credit', () => {
  it('is the line the author asked for', () => {
    expect(CREDIT_TEXT).toBe('Hair editor based on Stylized HairMesh Creator / HairHarpy by catarackta');
    expect(CREDIT_URL).toBe('https://catarackta.netlify.app/');
  });

  for (const f of ['README.md', 'NOTICE', 'V1-INVENTORY.md']) {
    it(`heads ${f}`, () => {
      const text = read(f);
      expect(text).toContain(CREDIT_TEXT);
      expect(text).toContain(CREDIT_URL);
    });
  }

  it('is in package.json, which is Apache-2.0 and kept off npm', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.private).toBe(true);
    expect(pkg.license).toBe('Apache-2.0');
    expect(pkg.description).toContain(CREDIT_TEXT);
  });

  it('shows in the app, at the foot of the display panel and in About', async () => {
    const w = mount(App, { attachTo: document.body });
    const foot = w.find('#credit');
    expect(foot.text()).toBe(CREDIT_TEXT);
    expect(foot.attributes('href')).toBe(CREDIT_URL);
    await w.find('#about').trigger('click');
    await nextTick();
    const about = w.find('#about-credit');
    expect(about.text()).toContain(CREDIT_TEXT);
    expect(about.find('a').attributes('href')).toBe(CREDIT_URL);
    expect(w.text()).toContain(APP_NAME);
    w.unmount();
  });

  it('never names HairHarpy as the tool', () => {
    expect(APP_NAME).not.toMatch(/harpy|hairmesh/i);
    expect(read('index.html')).toContain(`<title>${APP_NAME}</title>`);
  });
});

describe('provenance', () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
  walk(path.join(root, 'src'));

  it('no source file draws on V2 or the Blender port', () => {
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/Rackta\/HairHarpy|riel-gab\/hairmesh|hairmesh-main/i);
    }
  });
});
