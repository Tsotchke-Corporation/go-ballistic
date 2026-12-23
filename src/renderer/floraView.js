import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PLANET_RADIUS_M } from "../engine/ulgTectonics.js";
import { PARTICLE } from "./particleField.js";

const UP = new THREE.Vector3(0, 1, 0);
const roll = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

function part(geometry, hex, [x, y, z] = [0, 0, 0], [sx, sy, sz] = [1, 1, 1], rough = 0) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  geo.scale(sx, sy, sz).translate(x, y, z);
  const p = geo.attributes.position, c = new THREE.Color(hex), colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 1) {
    if (rough) {
      const k = 1 + (roll(Math.round(p.getX(i) * 91) + Math.round(p.getY(i) * 57) * 3 + Math.round(p.getZ(i) * 73) * 7) - 0.5) * rough;
      p.setXYZ(i, x + (p.getX(i) - x) * k, y + (p.getY(i) - y) * k, z + (p.getZ(i) - z) * k);
    }
    // Darker underneath, as if shaded by its own leaves.
    const lit = 0.62 + 0.45 * Math.min(1, Math.max(0, p.getY(i)));
    colors.set([c.r * lit, c.g * lit, c.b * lit], i * 3);
  }
  geo.computeVertexNormals();
  geo.deleteAttribute("uv");
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geo;
}
const ball = (r, detail = 1) => new THREE.IcosahedronGeometry(r, detail);
const cone = (r, h, s = 7) => new THREE.ConeGeometry(r, h, s);
const stem = (r, h) => new THREE.CylinderGeometry(r * 0.7, r, h, 5);

// Everything is about 1 m tall and stands on y = 0.
const SHAPES = {
  oak: () => [part(stem(0.055, 0.42), 0x5a4030, [0, 0.21, 0]), part(ball(0.3), 0x4f8a34, [0, 0.62, 0], [1, 0.9, 1], 0.25), part(ball(0.2), 0x62a03e, [0.17, 0.74, 0.08], [1, 0.9, 1], 0.25), part(ball(0.18), 0x3f7a2c, [-0.17, 0.56, -0.08], [1, 0.9, 1], 0.25)],
  autumn: () => [part(stem(0.05, 0.42), 0x5a4030, [0, 0.21, 0]), part(ball(0.29), 0xc0702a, [0, 0.62, 0], [1, 1, 1], 0.25), part(ball(0.18), 0xd99a35, [0.14, 0.78, -0.06], [1, 0.9, 1], 0.25)],
  poplar: () => [part(stem(0.04, 0.3), 0x6b5440, [0, 0.15, 0]), part(ball(0.2), 0x5b9440, [0, 0.66, 0], [0.85, 2.1, 0.85], 0.2)],
  pine: () => [part(stem(0.045, 0.24), 0x4b3527, [0, 0.12, 0]), part(cone(0.31, 0.46), 0x1f4f30, [0, 0.4, 0]), part(cone(0.24, 0.42), 0x28603a, [0, 0.63, 0]), part(cone(0.155, 0.36), 0x347246, [0, 0.86, 0])],
  bush: () => [part(ball(0.2), 0x44772f, [0, 0.13, 0], [1.2, 0.8, 1.1], 0.3), part(ball(0.13), 0x5a913c, [0.15, 0.13, 0.09], [1, 0.8, 1], 0.3)],
  rock: () => [part(ball(0.36), 0xffffff, [0, 0.14, 0], [1.1, 0.72, 0.9], 0.5)],
  shard: () => [part(cone(0.13, 1, 5), 0xffffff, [0, 0.45, 0]), part(cone(0.09, 0.62, 5), 0xd8f2ff, [0.14, 0.27, 0.05]), part(cone(0.07, 0.45, 5), 0xc8ecff, [-0.11, 0.19, 0.09])],
  snag: () => [part(stem(0.055, 0.85), 0x1d1714, [0, 0.42, 0]), part(stem(0.025, 0.36), 0x1d1714, [0.09, 0.66, 0]).rotateZ(-0.2), part(stem(0.02, 0.3), 0x241c18, [-0.07, 0.72, 0.02]).rotateZ(0.2)],
};
const STONE = { mars: 0x8a4528, lunar: 0x8b8c90, volcanic: 0x3a302c, ice: 0x9fc4d6, iron: 0x3a4258, foundry: 0x6b5a4c, alpine: 0x7c7871, city: 0x7d7a74 };
// kind: [share, least height, most height, burns]
const WORLDS = {
  city: { most: 1, wild: 0.16, kinds: { oak: [0.42, 0.9, 1.7], autumn: [0.1, 0.8, 1.4], poplar: [0.13, 1.1, 2], pine: [0.12, 1, 1.9], bush: [0.23, 0.6, 1.1] } },
  alpine: { most: 1, wild: 0.1, kinds: { pine: [0.74, 1, 2.3], autumn: [0.05, 0.8, 1.3], bush: [0.11, 0.5, 0.9], rock: [0.1, 0.5, 1.6] } },
  mars: { most: 0.2, wild: 0.5, kinds: { rock: [1, 0.3, 1.8] } },
  lunar: { most: 0.18, wild: 0.6, kinds: { rock: [1, 0.25, 1.7] } },
  ice: { most: 0.24, wild: 0.25, kinds: { shard: [0.75, 0.6, 2.2], rock: [0.25, 0.4, 1.2] } },
  volcanic: { most: 0.24, wild: 0.2, kinds: { snag: [0.55, 0.8, 1.7], rock: [0.45, 0.4, 1.6] } },
  iron: { most: 0.2, wild: 0.25, kinds: { shard: [0.6, 0.6, 2], rock: [0.4, 0.4, 1.4] } },
  foundry: { most: 0.12, wild: 0.4, kinds: { rock: [1, 0.3, 1] } },
};
const LEAFY = new Set(["oak", "autumn", "poplar", "pine", "bush", "snag"]);
const STANDING = 0, FALLING = 1, DOWN = 2, GONE = 3;

/**
 * Woods and boulders. Blasts flatten and scorch them, fire spreads downwind
 * from tree to tree, and tanks drive them over.
 */
export function createFloraView({ scene, physics, preset, tier, particles, hasAtmosphere, waterAt = () => 0 }) {
  const world = WORLDS[preset.biome];
  const capacity = Math.round(({ low: 600, medium: 2600, high: 5600 }[tier.name] ?? 2600) * (world?.most ?? 0));
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: preset.biome === "ice" || preset.biome === "iron" ? 0.25 : 0.88, metalness: preset.biome === "iron" ? 0.6 : 0, flatShading: true });
  const meshes = new Map();
  for (const kind of Object.keys(world?.kinds || {})) {
    const parts = SHAPES[kind]();
    const geo = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    const mesh = new THREE.InstancedMesh(geo, material, Math.ceil(capacity * world.kinds[kind][0] * 1.25) + 8);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = tier.name !== "low";
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    scene.add(mesh);
    meshes.set(kind, mesh);
  }
  let plants = [];
  let buckets = new Map();
  const falling = new Set();
  const burning = new Set();
  const matrix = new THREE.Matrix4(), quat = new THREE.Quaternion(), lean = new THREE.Quaternion(), spin = new THREE.Quaternion();
  const pos = new THREE.Vector3(), axis = new THREE.Vector3(), scale = new THREE.Vector3(), color = new THREE.Color();
  const keyOf = (p) => `${Math.floor(p[0] / 3)},${Math.floor(p[1] / 3)},${Math.floor(p[2] / 3)}`;

  function near(p, reachM, visit) {
    const r = Math.ceil(reachM / 3);
    const [x, y, z] = p.map((v) => Math.floor(v / 3));
    for (let i = -r; i <= r; i += 1) for (let j = -r; j <= r; j += 1) for (let k = -r; k <= r; k += 1) {
      for (const plant of buckets.get(`${x + i},${y + j},${z + k}`) || []) {
        const d = Math.hypot(plant.pos[0] - p[0], plant.pos[1] - p[1], plant.pos[2] - p[2]);
        if (d <= reachM) visit(plant, d);
      }
    }
  }

  function draw(plant) {
    const mesh = meshes.get(plant.kind);
    pos.fromArray(plant.pos);
    axis.fromArray(plant.dir);
    quat.setFromUnitVectors(UP, axis);
    spin.setFromAxisAngle(UP, plant.turn);
    quat.multiply(spin);
    if (plant.tilt) quat.premultiply(lean.setFromAxisAngle(axis.fromArray(plant.over), plant.tilt));
    const size = plant.state === GONE ? 0 : plant.size;
    mesh.setMatrixAt(plant.slot, matrix.compose(pos, quat, scale.set(size * plant.girth, size, size * plant.girth)));
    mesh.instanceMatrix.needsUpdate = true;
  }
  function tintPlant(plant) {
    const mesh = meshes.get(plant.kind);
    mesh.setColorAt(plant.slot, color.setHex(plant.kind === "rock" ? STONE[preset.biome] : 0xffffff).multiplyScalar(plant.shade * (1 - plant.char * 0.9)));
    mesh.instanceColor.needsUpdate = true;
  }

  /** Tip over away from `from`. */
  function topple(plant, from) {
    if (plant.state !== STANDING || plant.kind === "rock") return;
    plant.state = FALLING;
    plant.spin = 0.4;
    pos.set(...plant.pos.map((v, i) => v - from[i])).normalize();
    axis.fromArray(plant.dir).cross(pos).normalize();
    plant.over = axis.lengthSq() ? axis.toArray() : [1, 0, 0];
    falling.add(plant);
  }
  function ignite(plant, seconds = 5 + Math.random() * 6) {
    if (!hasAtmosphere || plant.burnt || plant.state === GONE || !LEAFY.has(plant.kind) || burning.size > 140) return;
    plant.burnt = true;
    plant.fire = seconds;
    plant.spread = 0.8 + Math.random() * 1.6;
    burning.add(plant);
  }

  /** What a crater or a dirt mound does to the plants around it. */
  function hit(c) {
    const at = c.worldPos || c.dir.map((v) => v * PLANET_RADIUS_M);
    near(at, c.radiusM * (c.isDirtAdd ? 1 : 2.4), (plant, d) => {
      const q = d / c.radiusM;
      if (c.isDirtAdd ? q < 0.8 : q < 0.85) { plant.state = GONE; burning.delete(plant); falling.delete(plant); draw(plant); return; }
      if (c.isDirtAdd) return;
      plant.char = Math.max(plant.char, Math.min(1, (2.1 - q) * 0.75) * (c.char > 0 ? 1 : 0.4));
      tintPlant(plant);
      if (q < 1.75) topple(plant, at);
      if (Math.random() < 0.75 - q * 0.22) ignite(plant);
    });
  }

  function step(dt, { tanks = [], wind = [0, 0, 0] }) {
    for (const tank of tanks) near(tank, 1.25, (plant) => topple(plant, tank));
    for (const plant of falling) {
      plant.spin += Math.sin(Math.min(1.5, plant.tilt + 0.25)) * 6.5 * dt;
      plant.tilt += plant.spin * dt;
      if (plant.tilt >= 1.46) { plant.tilt = 1.46; plant.state = DOWN; falling.delete(plant); }
      draw(plant);
    }
    for (const plant of burning) {
      plant.fire -= dt;
      plant.spread -= dt;
      plant.char = Math.min(1, plant.char + dt * 0.22);
      const top = plant.dir.map((v, i) => plant.pos[i] + v * (plant.tilt > 1 ? 0.2 : plant.size * (0.35 + Math.random() * 0.5)) + (Math.random() - 0.5) * 0.4);
      if (Math.random() < dt * 9) particles.emit({ pos: top, vel: plant.dir.map((v, i) => v * 1.5 + wind[i] * 0.12), life: 0.4 + Math.random() * 0.4, size: plant.size * 0.55, endSize: 0.15, tempK: 1900 + Math.random() * 500, kind: PARTICLE.FIRE, lift: 1.2 });
      if (Math.random() < dt * 2.2) particles.emit({ pos: top, vel: plant.dir.map((v, i) => v * 1.2 + wind[i] * 0.2), life: 2.4 + Math.random() * 1.6, size: 0.4, endSize: 2.4, color: [0.07, 0.065, 0.06], lift: 1.3 });
      if (plant.spread <= 0) {
        plant.spread = 1.2 + Math.random() * 1.5;
        const ahead = plant.pos.map((v, i) => v + wind[i] * 0.12);
        near(ahead, 1.7, (other) => { if (!other.burnt && Math.random() < 0.34) ignite(other); });
      }
      if (Math.random() < dt * 3) tintPlant(plant);
      if (plant.fire <= 0) { tintPlant(plant); burning.delete(plant); }
    }
  }

  function rebuild() {
    plants = [];
    buckets = new Map();
    falling.clear();
    burning.clear();
    for (const mesh of meshes.values()) mesh.count = 0;
    if (!capacity) return;
    const buildings = physics.getBuildings().filter((b) => b.dir);
    const volcanoes = physics.getVolcanoes();
    const hydrology = physics.getHydrology();
    const kinds = Object.entries(world.kinds);
    const total = Math.round(capacity * (world.most === 1 ? 5 : 2.4) / Math.max(world.most, 0.3));
    const golden = Math.PI * (3 - Math.sqrt(5));
    const sites = [];
    for (let k = 0; k < total; k += 1) {
      const y = 1 - ((k + 0.5) / total) * 2, r = Math.sqrt(1 - y * y), a = golden * k + (roll(k) - 0.5) * 2.2 / Math.sqrt(total) / Math.max(r, 0.05);
      const dir = [Math.cos(a) * r, y, Math.sin(a) * r];
      const cover = physics.getCover(dir);
      const chance = cover.forest * 1.05 + world.wild * (1 - cover.urban) + cover.urban * 0.05;
      if (roll(k + 0.37) < chance) sites.push({ k, dir, dense: cover.forest });
    }
    // Thin evenly when there are more sites than instances.
    const keep = Math.min(1, capacity / Math.max(1, sites.length));
    for (const { k, dir, dense } of sites) {
      if (roll(k + 0.71) > keep) continue;
      if (hydrology && (hydrology.wetDistance(dir) < 0.7 || waterAt(dir) > 0.03)) continue;
      if (volcanoes.some((v) => dir[0] * v.dir[0] + dir[1] * v.dir[1] + dir[2] * v.dir[2] > v.cos)) continue;
      const s = physics.sampleSurfaceAtDirection(dir);
      if (Number.isFinite(preset.seaRadius) && s.groundRadius < preset.seaRadius + 0.25) continue;
      const rise = s.groundRadius - PLANET_RADIUS_M;
      if (buildings.some((b) => Math.hypot(...dir.map((v, i) => v - b.dir[i])) * PLANET_RADIUS_M < b.width * 0.75 + 0.5)) continue;
      let pick = roll(k + 0.13), kind = kinds[0][0];
      for (const [name, [share]] of kinds) { if (pick < share) { kind = name; break; } pick -= share; }
      if (preset.biome === "alpine" && rise > 4.2 && kind !== "rock") { if (roll(k + 0.9) > 0.16) continue; kind = "pine"; }
      const mesh = meshes.get(kind);
      if (mesh.count >= mesh.instanceMatrix.count) continue;
      const [, lo, hi] = world.kinds[kind];
      const plant = {
        kind, slot: mesh.count, dir, pos: dir.map((v) => v * (s.groundRadius - 0.05)), turn: roll(k + 0.2) * 6.283,
        size: lo + roll(k + 0.5) ** 1.6 * (hi - lo) * (0.75 + dense * 0.35), girth: 0.85 + roll(k + 0.8) * 0.4,
        shade: 0.78 + roll(k + 0.6) * 0.4, char: 0, tilt: 0, spin: 0, over: [1, 0, 0], state: STANDING, burnt: false, fire: 0, spread: 0,
      };
      mesh.count += 1;
      plants.push(plant);
      const key = keyOf(plant.pos);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(plant);
      draw(plant);
      tintPlant(plant);
    }
    // Late joiners see the damage already done, without the fires.
    for (const c of physics.getCraters()) if (c.dir) hit(c);
    burning.clear();
  }

  return {
    rebuild, hit, step, ignite,
    getStats: () => ({ plants: plants.length, standing: plants.filter((p) => p.state === STANDING).length, burning: burning.size }),
    dispose() { for (const mesh of meshes.values()) { scene.remove(mesh); mesh.geometry.dispose(); mesh.dispose(); } material.dispose(); },
  };
}
