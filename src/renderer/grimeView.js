import * as THREE from "three";
import { computeUlgThermalColorHex } from "../engine/ulgMpmBlastEngine.js";

const MAX = 44;
const Z = new THREE.Vector3(0, 0, 1);
// Boxes a clod can cling to: hull and turret, in their own coordinates.
const HULL = { center: [0, -0.36, 0], half: [1.1, 0.4, 1.25] };
const TURRET = { center: [0, 0.26, -0.05], half: [0.62, 0.25, 0.85] };

/**
 * Mud, snow, dust and molten spatter that cling to a tank. Molten drops glow and
 * freeze on. Driving shakes clods loose and deep water washes them off.
 */
export function createGrime(hull, turret) {
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const lit = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true });
  const hot = new THREE.MeshBasicMaterial();
  const layers = [hull, turret].map((parent) => {
    const [cold, glow] = [lit, hot].map((material) => {
      const mesh = new THREE.InstancedMesh(geometry, material, MAX);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.setColorAt(0, new THREE.Color());
      parent.add(mesh);
      return mesh;
    });
    return { parent, cold, glow, clods: [] };
  });
  const local = new THREE.Vector3(), quat = new THREE.Quaternion(), normal = new THREE.Vector3(), scale = new THREE.Vector3();
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  let dirty = false;

  /** Press a grain that touched the tank onto the nearest plate. */
  function stick(worldPos, { sizeM = 0.1, tempK = 300, colorHex = 0x5a4632, row = null, soft = true } = {}) {
    hull.updateWorldMatrix(true, true);
    turret.worldToLocal(local.fromArray(worldPos));
    const onTurret = local.y > 0.12 && Math.abs(local.x) < 1 && Math.abs(local.z) < 1.2;
    const layer = layers[onTurret ? 1 : 0], body = onTurret ? TURRET : HULL;
    if (!onTurret) hull.worldToLocal(local.fromArray(worldPos));
    const p = local.toArray().map((v, i) => Math.max(-1, Math.min(1, (v - body.center[i]) / body.half[i])));
    // Push out through the closest face, and keep clear of the belly.
    let face = 0;
    for (let i = 1; i < 3; i += 1) if (Math.abs(p[i]) * (i === 1 && p[1] < 0 ? 0 : 1) > Math.abs(p[face])) face = i;
    const sign = p[face] < 0 ? -1 : 1;
    p[face] = sign;
    if (layer.clods.length >= MAX) layer.clods.shift();
    const size = Math.max(0.045, Math.min(0.16, sizeM * (soft ? 1.1 : 0.8))) * (0.8 + Math.random() * 0.5);
    layer.clods.push({
      pos: p.map((v, i) => body.center[i] + v * body.half[i]), size, tempK, colorHex, row,
      normal: [0, 1, 2].map((i) => (i === face ? sign : 0)), hold: soft ? 0.5 + Math.random() : 2.5 + Math.random() * 2, flat: 0.35 + Math.random() * 0.3, turn: Math.random() * 6.28,
    });
    dirty = true;
  }

  function draw() {
    for (const layer of layers) {
      let hotCount = 0;
      layer.clods.forEach((c, i) => {
        quat.setFromUnitVectors(Z, normal.fromArray(c.normal));
        quat.multiply(new THREE.Quaternion().setFromAxisAngle(Z, c.turn));
        matrix.compose(local.fromArray(c.pos), quat, scale.set(c.size, c.size * 0.85, c.size * c.flat));
        layer.cold.setMatrixAt(i, matrix);
        const glowing = c.tempK > 800;
        layer.cold.setColorAt(i, color.setHex(glowing || c.froze ? 0x191615 : c.colorHex));
        if (!glowing) return;
        c.froze = true;
        layer.glow.setMatrixAt(hotCount, matrix.scale(scale.setScalar(1.06)));
        layer.glow.setColorAt(hotCount, color.setHex(computeUlgThermalColorHex(c.tempK, c.row, 0)).multiplyScalar(Math.min(4, (c.tempK / 1250) ** 3)));
        hotCount += 1;
      });
      layer.cold.count = layer.clods.length;
      layer.glow.count = hotCount;
      for (const mesh of [layer.cold, layer.glow]) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  return {
    stick,
    /** `movedM` since the last call. `wash` is true in deep water. */
    update(dt, movedM = 0, wash = false) {
      for (const layer of layers) {
        if (!layer.clods.length) continue;
        const before = layer.clods.length;
        layer.clods = layer.clods.filter((c) => {
          if (c.tempK > 500) { c.tempK -= (c.tempK / 1000) ** 4 * 95 * dt + 30 * dt; dirty = true; }
          c.hold -= movedM * 0.012 + (wash ? dt * 1.4 : 0) + dt * 0.004;
          return c.hold > 0;
        });
        if (layer.clods.length !== before) dirty = true;
      }
      if (dirty) { draw(); dirty = false; }
    },
    count: () => layers[0].clods.length + layers[1].clods.length,
    clear() { for (const l of layers) l.clods = []; dirty = true; },
    dispose() { for (const l of layers) { l.cold.dispose(); l.glow.dispose(); } geometry.dispose(); lit.dispose(); hot.dispose(); },
  };
}
