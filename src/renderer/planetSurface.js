import * as THREE from "three";
import { PLANET_RADIUS_M } from "../engine/ulgPlanetaryPhysics.js";

/** Indexed cube sphere with one shared vertex wherever faces meet. */
export function buildCubeSphere(segments) {
  const normals = [];
  const index = [];
  const seen = new Map();
  const axes = [
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  ];
  for (const [u, v, w] of axes) {
    const ids = [];
    for (let y = 0; y <= segments; y += 1) {
      for (let x = 0; x <= segments; x += 1) {
        // Equal angles keep triangles near the cube corners from bunching up.
        const a = Math.tan(((x / segments) * 2 - 1) * Math.PI / 4);
        const b = Math.tan(((y / segments) * 2 - 1) * Math.PI / 4);
        const l = Math.hypot(a, b, 1);
        const p = [0, 1, 2].map((i) => (u[i] * a + v[i] * b + w[i]) / l);
        const edge = x === 0 || y === 0 || x === segments || y === segments;
        const key = edge ? p.map((c) => Math.round(c * 1e5)).join() : null;
        let id = key ? seen.get(key) : undefined;
        if (id === undefined) {
          id = normals.length / 3;
          normals.push(...p);
          if (key) seen.set(key, id);
        }
        ids.push(id);
      }
    }
    const row = segments + 1;
    for (let y = 0; y < segments; y += 1) {
      for (let x = 0; x < segments; x += 1) {
        const i = y * row + x;
        const [a, b, c, d] = [ids[i], ids[i + 1], ids[i + row], ids[i + row + 1]];
        index.push(a, b, d, a, d, c);
      }
    }
  }
  return { directions: new Float32Array(normals), index: new Uint32Array(index) };
}

/**
 * Crust mesh. Base relief is sampled once per world. A new crater then only
 * touches vertices within its reach while the cavity opens and settles.
 */
export function createPlanetSurface({ physics, segments, material, seaMesh = null }) {
  const { directions, index } = buildCubeSphere(segments);
  const count = directions.length / 3;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  // heat: excess kelvin at birth, melt, char, birth time.
  const heat = new Float32Array(count * 4);
  // form: height added by craters and mounds, contact shade.
  const form = new Float32Array(count * 2);
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("heat", new THREE.BufferAttribute(heat, 4));
  geometry.setAttribute("form", new THREE.BufferAttribute(form, 2));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), PLANET_RADIUS_M + 9);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = true;

  const base = new Float32Array(count);
  const touched = new Uint8Array(count);
  const known = new Set();
  let growing = [];
  let dirty = true;
  let skip = false;

  const seaDirs = seaMesh ? seaMesh.geometry.attributes.position : null;
  const seaBase = seaDirs ? new Float32Array(seaDirs.count) : null;

  function sampleInto(i) {
    const n = [directions[i * 3], directions[i * 3 + 1], directions[i * 3 + 2]];
    const s = physics.sampleSurfaceAtDirection(n, { baseRadius: base[i], forming: true });
    positions[i * 3] = n[0] * s.groundRadius;
    positions[i * 3 + 1] = n[1] * s.groundRadius;
    positions[i * 3 + 2] = n[2] * s.groundRadius;
    form[i * 2] = s.heightDelta;
  }

  // Vertices and triangles inside the craters that are still moving. Rebuilt
  // only when that set changes.
  let movingVerts = [];
  let movingTris = [];
  function collectMoving() {
    touched.fill(0);
    movingVerts = [];
    movingTris = [];
    const limits = growing.map((c) => Math.cos(Math.min(3, (c.radiusM * 1.12) / PLANET_RADIUS_M)));
    for (let i = 0; i < count; i += 1) {
      const x = directions[i * 3], y = directions[i * 3 + 1], z = directions[i * 3 + 2];
      if (!growing.some((c, k) => x * c.dir[0] + y * c.dir[1] + z * c.dir[2] > limits[k])) continue;
      touched[i] = 1;
      movingVerts.push(i);
    }
    for (let t = 0; t < index.length; t += 3) {
      if (touched[index[t]] || touched[index[t + 1]] || touched[index[t + 2]]) movingTris.push(t);
    }
  }

  function computeNormals(partial) {
    const p = positions;
    if (!partial) normals.fill(0);
    else for (const i of movingVerts) normals[i * 3] = normals[i * 3 + 1] = normals[i * 3 + 2] = 0;
    const total = partial ? movingTris.length : index.length / 3;
    for (let k = 0; k < total; k += 1) {
      const t = partial ? movingTris[k] : k * 3;
      const a = index[t], b = index[t + 1], c = index[t + 2];
      const a3 = a * 3, b3 = b * 3, c3 = c * 3;
      const ux = p[b3] - p[a3], uy = p[b3 + 1] - p[a3 + 1], uz = p[b3 + 2] - p[a3 + 2];
      const vx = p[c3] - p[a3], vy = p[c3 + 1] - p[a3 + 1], vz = p[c3 + 2] - p[a3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (!partial || touched[a]) { normals[a3] += nx; normals[a3 + 1] += ny; normals[a3 + 2] += nz; }
      if (!partial || touched[b]) { normals[b3] += nx; normals[b3 + 1] += ny; normals[b3 + 2] += nz; }
      if (!partial || touched[c]) { normals[c3] += nx; normals[c3 + 1] += ny; normals[c3 + 2] += nz; }
    }
    const verts = partial ? movingVerts.length : count;
    for (let k = 0; k < verts; k += 1) {
      const i = (partial ? movingVerts[k] : k) * 3;
      const l = 1 / (Math.sqrt(normals[i] ** 2 + normals[i + 1] ** 2 + normals[i + 2] ** 2) || 1);
      normals[i] *= l; normals[i + 1] *= l; normals[i + 2] *= l;
    }
  }

  // Thrown soot and glowing spatter reach past the rim, where nothing moves.
  function paintHeat(c) {
    const reach = c.isDirtAdd ? 1 : 1.9;
    const limit = Math.cos(Math.min(3, (c.radiusM * reach) / PLANET_RADIUS_M));
    const { t1, t2, phaseA } = c.dynamics;
    for (let i = 0; i < count; i += 1) {
      const x = directions[i * 3], y = directions[i * 3 + 1], z = directions[i * 3 + 2];
      const cos = x * c.dir[0] + y * c.dir[1] + z * c.dir[2];
      if (cos < limit) continue;
      const q = (Math.acos(Math.min(1, cos)) * PLANET_RADIUS_M) / c.radiusM;
      const at = i * 4;
      if (c.isDirtAdd) {
        heat[at] = heat[at + 1] = 0;
        heat[at + 2] *= Math.min(1, q);
        continue;
      }
      const angle = Math.atan2(x * t2[0] + y * t2[1] + z * t2[2], x * t1[0] + y * t1[1] + z * t1[2]);
      const rays = 0.55 + 0.45 * Math.sin(angle * 11 + phaseA + Math.sin(angle * 5 + phaseA) * 1.7);
      const soot = q < 0.85 ? 1 - q * 0.3 : Math.max(0, (reach - q) / (reach - 0.85)) * rays * 0.75;
      const bowl = Math.max(0, 1 - q / 0.78) ** 0.8;
      heat[at + 2] = Math.max(heat[at + 2], c.char * soot);
      const excess = (c.tempK - physics.getPreset().ambientTempK) * bowl;
      if (excess > 0 && excess * c.thermalDecay >= heat[at] * 0.35) {
        heat[at] = excess;
        heat[at + 1] = Math.max(c.melt, 0.25) * bowl;
        heat[at + 3] = c.formedAtS;
      }
    }
  }

  function shadeContacts() {
    const buildings = physics.getBuildings().filter((b) => b.dir);
    for (let i = 0; i < count; i += 1) {
      let shade = 0;
      for (const b of buildings) {
        const x = directions[i * 3], y = directions[i * 3 + 1], z = directions[i * 3 + 2];
        const cos = x * b.dir[0] + y * b.dir[1] + z * b.dir[2];
        if (cos < 0.985) continue;
        const arc = Math.acos(Math.min(1, cos)) * PLANET_RADIUS_M;
        shade = Math.max(shade, 1 - Math.max(0, arc - b.width * 0.45) / 1.5);
      }
      form[i * 2 + 1] = Math.max(0, shade);
    }
  }

  function updateSeaDepth(crater = null) {
    if (!seaDirs) return;
    const bed = seaMesh.geometry.attributes.bed;
    const r = physics.getPreset().seaRadius;
    const limit = crater ? Math.cos(crater.radiusM / PLANET_RADIUS_M) : -2;
    for (let i = 0; i < seaDirs.count; i += 1) {
      const n = [seaDirs.getX(i) / r, seaDirs.getY(i) / r, seaDirs.getZ(i) / r];
      if (crater && n[0] * crater.dir[0] + n[1] * crater.dir[1] + n[2] * crater.dir[2] < limit) continue;
      const s = physics.sampleSurfaceAtDirection(n, crater ? { baseRadius: seaBase[i] } : undefined);
      seaBase[i] = s.baseRadius;
      bed.setX(i, r - s.groundRadius);
    }
    bed.needsUpdate = true;
  }

  function flag(names) {
    for (const name of names) geometry.attributes[name].needsUpdate = true;
  }

  function rebuild() {
    heat.fill(0);
    known.clear();
    dirty = true;
    growing = [];
    for (let i = 0; i < count; i += 1) {
      const n = [directions[i * 3], directions[i * 3 + 1], directions[i * 3 + 2]];
      base[i] = physics.sampleSurfaceAtDirection(n).baseRadius;
    }
    for (const c of physics.getCraters()) {
      known.add(c.id);
      growing.push(c);
      paintHeat(c);
    }
    for (let i = 0; i < count; i += 1) sampleInto(i);
    computeNormals(false);
    shadeContacts();
    updateSeaDepth();
    flag(["position", "normal", "heat", "form"]);
  }

  /** Returns true while the crust is still moving. */
  function update(simTimeS) {
    for (const c of physics.getCraters()) {
      if (known.has(c.id) || !c.dynamics) continue;
      known.add(c.id);
      growing.push(c);
      dirty = true;
      paintHeat(c);
      updateSeaDepth(c);
      flag(["heat"]);
    }
    if (!growing.length) return false;
    if (dirty) collectMoving();
    // The cavity opens over a second or so. Every other frame is enough.
    skip = !skip && !dirty;
    dirty = false;
    if (skip) return true;
    for (const i of movingVerts) sampleInto(i);
    computeNormals(true);
    flag(["position", "normal", "form"]);
    // Drop a crater only after a pass has drawn its final, settled shape.
    const open = growing.filter((c) => simTimeS - c.formedAtS < c.dynamics.formationS * 5 + 0.05);
    dirty = open.length !== growing.length;
    growing = open;
    return true;
  }

  return { mesh, rebuild, update, dispose: () => geometry.dispose() };
}
