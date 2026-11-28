// Export: a document to a VRM hair item (plan §7; phase 5), and an item back to its document.
//
//   rig (rig.js) → GLB (hair-locks' writeHairGlb, placed by the body's head bone at rest) → .vrmxw (vrmxa-core's item
//   writer), with the editor's document stored inside so the item can be opened and edited again.
import { writeHairGlb, headOf } from '@hair-locks';
import { createItem, writeItem, readItem } from '@vrmxa-core/vrmxw.js';
import { parseGlb } from '@vrmxa-core/glb.js';
import { rigDocument } from './rig.js';
import { serializeDocument, parseDocument } from './document.js';
import { EDITOR_VERSION } from './version.js';
import { APP_NAME, CREDIT_TEXT, CREDIT_URL } from '../credit.js';

// PROVISIONAL, not yet settled: where the editor's document lives in an item. A vendor extension of its own for now
// (hair-locks' documents use x-xocialize.hair-locks).
export const DOCUMENT_EXTENSION = 'x-xocialize.hair-editor';
export const DOCUMENT_FILE = 'document.json';
// PROVISIONAL, not yet settled: the credit travels in the item's origin, beside the tool that made it.
export const TOOL = `${APP_NAME} ${EDITOR_VERSION}`;

/** The licences offered when exporting (a VRMXW item names its authors and a licence URL). */
export const LICENCES = [
  { name: 'VRM Public License 1.0', url: 'https://vrm.dev/licenses/1.0/' },
  { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
];

/** The finished hair as a GLB hair item, placed by `body` (a VRM's glTF JSON, or its bytes). → { glb, hair } */
export function hairGlb(doc, { body, settings, name = 'Hair' } = {}) {
  const hair = rigDocument(doc, { settings });
  if (!hair.groups.some((g) => g.mesh.vertexCount)) throw new RangeError('there is no hair to export: wall some curves first');
  const json = body ? (body instanceof Uint8Array || body instanceof ArrayBuffer ? parseGlb(new Uint8Array(body)).json : body) : null;
  const glb = writeHairGlb(hair, { ...(json ? headOf(json) : {}), name, generator: TOOL });
  return { glb, hair };
}

/**
 * The hair as a .vrmxw item. → { bytes, item, hair }
 *   meta: { authors: [names], licenseUrl } (required by VRMXW §11), name: the item's name.
 *   previous: the manifest of the item this replaces ({ id, revision, created }): the same item, its next revision.
 */
export async function hairItem(doc, { body, meta, name = 'Hair', settings, previous = null } = {}) {
  if (!meta?.authors?.length || !meta.licenseUrl) throw new Error('an item needs its authors and a licence');
  const { glb, hair } = hairGlb(doc, { body, settings, name });
  const item = await createItem({
    model: glb, name, type: 'hair', rig: { humanBones: { head: 0 } }, meta,
    ...(previous?.id ? { id: previous.id, revision: (previous.revision || 1) + 1, created: previous.created } : {}),
    generator: TOOL,
    origin: { made: 'authored', tool: TOOL, credit: `${CREDIT_TEXT} (${CREDIT_URL})` },
    extensions: {
      [DOCUMENT_EXTENSION]: {
        data: { format: 'vrmxa-hair-editor', version: 1, editor: EDITOR_VERSION, file: DOCUMENT_FILE },
        files: { [DOCUMENT_FILE]: new TextEncoder().encode(serializeDocument(doc)) },
      },
    },
  });
  return { bytes: await writeItem(item), item, hair };
}

/** The editor's document inside an item (.vrmxw bytes). → { ok, document } or { ok: false, message } */
export async function documentFromItem(bytes) {
  let item;
  try { item = await readItem(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); } catch (e) { return { ok: false, message: `Not a hair item: ${e.message}` }; }
  const ext = item.manifest?.extensions?.[DOCUMENT_EXTENSION];
  const file = item.entries?.get(`extensions/${DOCUMENT_EXTENSION}/${ext?.file || DOCUMENT_FILE}`);
  if (!ext || !file) return { ok: false, message: 'This item was not made with the hair editor: it holds no editor document' };
  const parsed = parseDocument(new TextDecoder().decode(file));
  return parsed.ok ? { ok: true, document: parsed.document } : { ok: false, message: `The document inside the item is broken: ${parsed.errors?.[0]?.message || 'unreadable'}` };
}
