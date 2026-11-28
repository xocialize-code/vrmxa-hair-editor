// Read what a hair item needs from a body .vrm file (src/body.js does the work on its JSON). Reads the JSON chunk only.

import { readFileSync } from 'node:fs';
import { headOf as headOfJson } from '../src/body.js';

export function readGlbJson(path) {
  const b = readFileSync(path);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${path} is not a GLB / VRM file`);
  const length = b.readUInt32LE(12);
  return JSON.parse(b.subarray(20, 20 + length).toString('utf8'));
}

/** -> { headBoneName, headTranslation, headRotation } for a VRM 1.0 body file. */
export function headOf(path) {
  return headOfJson(readGlbJson(path));
}
