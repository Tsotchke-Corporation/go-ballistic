import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const matrix = new THREE.Matrix4();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();

export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export const drum = (top, bottom, h, sides = 16) => new THREE.CylinderGeometry(top, bottom, h, sides);

/** Extrude a side profile of [z, y] points across `width`, centered on x. */
export function profile(points, width, bevel = 0.03) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, steps: 1,
  });
  geo.translate(0, 0, -width / 2 + bevel);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

/**
 * Collects many small parts and merges them per material, so a detailed model
 * still costs one draw call for each material it uses.
 */
export function createKit() {
  const parts = new Map();
  const api = {
    add(material, geometry, [x, y, z] = [0, 0, 0], [rx, ry, rz] = [0, 0, 0], scale = 1) {
      const geo = geometry.index ? geometry.toNonIndexed() : geometry.clone();
      geometry.dispose();
      for (const name of Object.keys(geo.attributes)) {
        if (!["position", "normal", "uv"].includes(name)) geo.deleteAttribute(name);
      }
      const s = Array.isArray(scale) ? scale : [scale, scale, scale];
      geo.applyMatrix4(matrix.compose(new THREE.Vector3(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), new THREE.Vector3(...s)));
      if (!parts.has(material)) parts.set(material, []);
      parts.get(material).push(geo);
      return api;
    },
    build({ castShadow = true } = {}) {
      const group = new THREE.Group();
      const meshes = [];
      for (const [material, list] of parts) {
        const mesh = new THREE.Mesh(mergeGeometries(list), material);
        for (const g of list) g.dispose();
        mesh.castShadow = castShadow && !material.transparent;
        mesh.receiveShadow = true;
        group.add(mesh);
        meshes.push({ mesh });
      }
      return { group, meshes };
    },
  };
  return api;
}
