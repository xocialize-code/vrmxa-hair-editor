// The ease heat map on worn garments (FITTING.md §10 step 2; PRD FIT-2): each Spec-fitted item's vertices
// coloured by their ease, the cloth's distance outside Spec's skin as its fit coordinates measure it (against
// the stations' convex profiles, so hollows such as between the breasts are bridged). three.js as provided:
// the meshes get a vertex-colour material for as long as the map shows, and their own back after. The colours are
// drawn as they are, past the stage's tone mapping, so they match the legend on either backend: toneMapped: false on
// WebGL; on WebGPURenderer, which tone-maps the whole frame, colours pre-compensated through the curve (tonemap.js).

import * as THREE from 'three';
import { untone } from './tonemap.js';

// tight (on or under the skin) → the 3 mm floor → loose (2 cm and more)
export const HEAT_STOPS = Object.freeze([
  { at: -0.002, color: '#c2362f', label: 'under the skin' },
  { at: 0, color: '#e2622b', label: 'touching' },
  { at: 0.003, color: '#e6a817', label: '3 mm' },
  { at: 0.01, color: '#4c9a52', label: '1 cm' },
  { at: 0.02, color: '#2f6fbd', label: '2 cm or more' },
]);
const STOPS = HEAT_STOPS.map((s) => ({ at: s.at, c: new THREE.Color(s.color) }));

/** The colour of an ease (metres): linear between the stops, clamped at the ends; grey where there is none. */
export function heatColour(e, out = new THREE.Color()) {
  if (!Number.isFinite(e)) return out.setRGB(0.6, 0.6, 0.6);
  if (e <= STOPS[0].at) return out.copy(STOPS[0].c);
  for (let i = 1; i < STOPS.length; i++) {
    if (e <= STOPS[i].at) return out.copy(STOPS[i - 1].c).lerp(STOPS[i].c, (e - STOPS[i - 1].at) / (STOPS[i].at - STOPS[i - 1].at));
  }
  return out.copy(STOPS[STOPS.length - 1].c);
}

const ORIGINAL = Symbol('heat');

/**
 * Colour the meshes whose POSITION accessor is in byAccessor (Map(accessor → ease per file vertex)). `untoned`: the
 * renderer tone-maps every pixel (WebGPURenderer), so the colours are given pre-compensated.
 */
export function show(root, byAccessor, live, { untoned = false } = {}) {
  const c = new THREE.Color();
  root.traverse((o) => {
    if (!o.isMesh || !o.userData.piece || !live) return;
    const fv = live.fileVertices(o);
    const ease = fv && byAccessor.get(fv.accessor);
    if (!ease) return;
    const n = o.geometry.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { heatColour(ease[fv.used[k]], c); if (untoned) untone(c); col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; }
    o.userData[ORIGINAL] = { material: o.material, color: o.geometry.getAttribute('color') || null };
    o.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    o.material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
    o.userData.heat = true;
  });
}

/** Put every coloured mesh's own material back. */
export function clear(root) {
  root.traverse((o) => {
    const orig = o.userData?.[ORIGINAL];
    if (!orig) return;
    o.material.dispose();
    o.material = orig.material;
    if (orig.color) o.geometry.setAttribute('color', orig.color); else o.geometry.deleteAttribute('color');
    delete o.userData[ORIGINAL];
    delete o.userData.heat;
  });
}
