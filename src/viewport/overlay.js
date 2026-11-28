// The editor's overlays: curves, walls' edges and anchors drawn over the head (plan §8.3).
//
// V1 drew its curves with three's fat lines (Line2 + LineMaterial), which only WebGLRenderer draws. The render host
// gives a WebGPURenderer where the page has an adapter, so this module hands out the same kind of line on either
// backend: the WebGPU Line2 with Line2NodeMaterial there, the classic Line2 with LineMaterial on WebGL. Everything
// above this module draws without knowing which.
//
// Overlays live under the head bone (`parent`), so their points are in the head bone's space, in metres: the space the
// hair is stored in (plan §6.1) and the space the studio's stage.pointOnHead returns.
//
// Colours: WebGLRenderer draws a material with toneMapped: false as it is; r187's WebGPURenderer tone-maps the whole
// frame, so there a colour goes in pre-compensated (the studio's stage/tonemap.js). `shown` does that.
import * as THREE from 'three';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { untone } from '@/stage/tonemap.js';

/** Which line classes a renderer takes: 'webgpu' or 'webgl'. Plain, so it can be tested without a GPU. */
export function lineKind(renderer) {
  return renderer?.isWebGPURenderer ? 'webgpu' : 'webgl';
}

async function lineClasses(kind) {
  if (kind === 'webgpu') {
    const [{ Line2 }, { Line2NodeMaterial }] = await Promise.all([import('three/addons/lines/webgpu/Line2.js'), import('three/webgpu')]);
    return { Line2, makeMaterial: (o) => new Line2NodeMaterial(o) };
  }
  const [{ Line2 }, { LineMaterial }] = await Promise.all([import('three/addons/lines/Line2.js'), import('three/addons/lines/LineMaterial.js')]);
  return { Line2, makeMaterial: (o) => new LineMaterial(o) };
}

/** Points as a flat [x, y, z, x, y, z, …] for LineGeometry. */
export function flatten(points) {
  const out = new Array(points.length * 3);
  for (let i = 0; i < points.length; i++) { out[i * 3] = points[i][0]; out[i * 3 + 1] = points[i][1]; out[i * 3 + 2] = points[i][2]; }
  return out;
}

const ON_TOP = 900; // drawn after the model, so the lines and anchors read over the hair and the head

/**
 * Make the overlay layer for `renderer`, hung under `parent` (the head bone).
 * → { kind, root, polyline(points, o), anchors(points, o), setSize(w, h), clear(), count, dispose() }
 */
export async function createOverlay(renderer, parent) {
  const kind = lineKind(renderer);
  const { Line2, makeMaterial } = await lineClasses(kind);
  const shown = (c) => { const color = new THREE.Color(c); return kind === 'webgpu' ? untone(color) : color; };
  const size = new THREE.Vector2(1, 1);
  const root = new THREE.Group();
  root.name = 'hair-editor-overlay';
  root.userData.overlay = true; // stage.pointOnHead skips anything marked overlay
  parent.add(root);
  const made = new Set();
  const sphere = new THREE.SphereGeometry(1, 12, 8);

  function track(obj) {
    obj.userData.overlay = true;
    obj.renderOrder = ON_TOP;
    root.add(obj);
    made.add(obj);
    return obj;
  }
  function drop(obj) {
    if (!made.delete(obj)) return;
    obj.removeFromParent();
    if (obj.geometry !== sphere) obj.geometry.dispose();
    obj.material.dispose();
  }

  return {
    kind,
    root,
    get count() { return made.size; },

    /**
     * A line through head-space points. `width` in CSS pixels; `onTop` draws it through the head (no depth test).
     * → { object, set(points), setColor(c), dispose() }
     */
    polyline(points, { color = 0x2f6fed, width = 2, onTop = false, opacity = 1 } = {}) {
      const geometry = new LineGeometry();
      // on top: in the transparent pass, which three draws after the opaque one and sorts by renderOrder, so a see-through
      // wall drawn there doesn't paint over it
      const material = makeMaterial({ color: shown(color), linewidth: width, worldUnits: false, transparent: onTop || opacity < 1, opacity, depthTest: !onTop, depthWrite: false, toneMapped: false });
      if (material.resolution) material.resolution.copy(size);
      const line = track(new Line2(geometry, material));
      const set = (pts) => {
        line.visible = pts.length >= 2;
        if (pts.length < 2) return;
        geometry.setPositions(flatten(pts));
        line.computeLineDistances();
      };
      set(points);
      return { object: line, set, setColor: (c) => material.color.copy(shown(c)), dispose: () => drop(line) };
    },

    /** Small spheres at head-space points, `radius` in metres. → { object, set(points), dispose() } */
    anchors(points, { color = 0xffffff, radius = 0.0025, onTop = true } = {}) {
      const material = new THREE.MeshBasicMaterial({ color: shown(color), transparent: onTop, depthTest: !onTop, depthWrite: false, toneMapped: false });
      let mesh = null;
      const m = new THREE.Matrix4();
      const set = (pts) => {
        if (mesh) drop(mesh);
        mesh = track(new THREE.InstancedMesh(sphere, material.clone(), Math.max(1, pts.length)));
        mesh.count = pts.length;
        pts.forEach((p, i) => mesh.setMatrixAt(i, m.makeScale(radius, radius, radius).setPosition(p[0], p[1], p[2])));
        mesh.instanceMatrix.needsUpdate = true;
      };
      set(points);
      return { get object() { return mesh; }, set, dispose: () => { if (mesh) drop(mesh); material.dispose(); } };
    },

    /**
     * A surface from quads (head space): lit, both sides, in `color`. Walls and, later, the converted hair.
     * → { object, dispose() }
     */
    mesh(pos, faces, { color = 0x6b4a3a, opacity = 1, emissive = 0x000000 } = {}) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(flatten(pos), 3));
      const index = [];
      for (const q of faces) { index.push(q[0], q[1], q[2]); if (q.length === 4) index.push(q[0], q[2], q[3]); }
      geometry.setIndex(index);
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, side: THREE.DoubleSide, transparent: opacity < 1, opacity, emissive, depthWrite: opacity >= 1 });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.overlay = true;
      mesh.renderOrder = opacity < 1 ? ON_TOP - 1 : 0; // a solid wall sorts with the model; a see-through one after it
      root.add(mesh);
      made.add(mesh);
      return { object: mesh, dispose: () => drop(mesh) };
    },

    /** Thin lines between pairs of points (head space), one pixel wide: a wall's grid. → { object, dispose() } */
    segments(pairs, { color = 0xffffff, opacity = 0.5 } = {}) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(flatten(pairs.flat()), 3));
      const material = new THREE.LineBasicMaterial({ color: shown(color), transparent: true, opacity, depthWrite: false, toneMapped: false });
      const lines = track(new THREE.LineSegments(geometry, material));
      lines.renderOrder = ON_TOP - 1;
      return { object: lines, dispose: () => drop(lines) };
    },

    /** The canvas size in CSS pixels: WebGL's LineMaterial needs it for its widths (Line2NodeMaterial reads the renderer's). */
    setSize(w, h) {
      size.set(Math.max(1, w), Math.max(1, h));
      for (const o of made) if (o.material?.resolution) o.material.resolution.copy(size);
    },

    clear() { for (const o of [...made]) drop(o); },

    dispose() { this.clear(); sphere.dispose(); root.removeFromParent(); },
  };
}
