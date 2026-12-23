import * as THREE from "three";
import { GRID, LAYER, cellBox, floorScale, isRound, structureFrame } from "../engine/ulgStructures.js";
import { box, createKit, drum } from "./modelKit.js";

const TAU = Math.PI * 2;
const roll = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// Facades and paints repeat across a skyline, so all buildings share them.
const shared = new Map();
function once(key, make) {
  if (!shared.has(key)) shared.set(key, make());
  return shared.get(key);
}
export function disposeBuildingAssets() {
  for (const item of shared.values()) item.dispose();
  shared.clear();
}

function facadeTextures(lightHex) {
  return ["map", "emissive"].map((kind) => once(`${kind}:${lightHex}`, () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const lit = kind === "emissive";
      ctx.fillStyle = lit ? "#000" : "#5d6b80";
      ctx.fillRect(0, 0, 256, 256);
      const hue = new THREE.Color(lightHex);
      for (let row = 0; row < 8; row += 1) for (let col = 0; col < 8; col += 1) {
        const seed = row * 31 + col * 7 + (lightHex % 997);
        const on = roll(seed) > 0.46;
        const x = col * 32 + 4;
        const y = row * 32 + 5;
        if (lit) {
          if (!on) continue;
          const c = hue.clone().lerp(new THREE.Color(0xffdca8), roll(seed + 3) * 0.75).multiplyScalar(0.35 + roll(seed + 9) * 0.65);
          ctx.fillStyle = `#${c.getHexString()}`;
          ctx.fillRect(x, y, 24, 22);
          // Blinds, desks and people break up the flat panes.
          ctx.fillStyle = "rgba(0,0,0,.5)";
          ctx.fillRect(x, y, 24, roll(seed + 5) * 14);
          ctx.fillRect(x + 11, y, 2, 22);
          if (roll(seed + 6) > 0.6) ctx.fillRect(x + 3 + roll(seed) * 12, y + 13, 5, 9);
        } else {
          ctx.fillStyle = on ? "#33414f" : "#141d29";
          ctx.fillRect(x, y, 24, 22);
          ctx.fillStyle = "rgba(170,205,235,.13)";
          ctx.fillRect(x, y, 24, 4);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }));
}

const paint = (hex, roughness, metalness, extra = {}) => once(
  `paint:${hex}:${roughness}:${metalness}:${JSON.stringify(extra)}`,
  () => new THREE.MeshStandardMaterial({ color: hex, roughness, metalness, ...extra }),
);
const light = (hex, power = 2) => once(`light:${hex}:${power}`, () => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(power) }));

/** Four walls with window texture coordinates that count real windows. */
function walls(w, h, d, bayW, rows, floor) {
  const geo = box(w, h, d);
  const { uv, normal } = geo.attributes;
  for (let i = 0; i < uv.count; i += 1) {
    if (Math.abs(normal.getY(i)) > 0.5) { uv.setXY(i, 0.01, 0.01); continue; }
    const span = Math.abs(normal.getX(i)) > 0.5 ? d : w;
    uv.setXY(i, (uv.getX(i) * Math.round(span / bayW) + (normal.getX(i) + normal.getZ(i) * 2 + 3)) / 8, (uv.getY(i) * rows + floor * rows) / 8);
  }
  return geo;
}

function cityTower(kit, b, key) {
  const accent = [0x70e6ff, 0xffb559, 0x71bfff, 0xffd79a, 0xff7ac0][Math.floor(key * 5)];
  const [map, emissiveMap] = facadeTextures(accent);
  const glass = once(`glass:${accent}:${b.colorHex}`, () => new THREE.MeshStandardMaterial({
    color: new THREE.Color(b.colorHex).lerp(new THREE.Color(0xffffff), 0.45), map, emissive: 0xffffff, emissiveMap,
    emissiveIntensity: 1.25, roughness: 0.24, metalness: 0.62,
  }));
  const frame = paint([0x8893a3, 0x4b5668, 0xa59a8a][Math.floor(key * 17) % 3], 0.5, 0.45);
  const dark = paint(0x20262f, 0.7, 0.4);
  const neon = light(accent, 1.9);
  const size = (f) => floorScale(b, f);
  const h = b.floorHeight;
  for (let f = 0; f < b.floors; f += 1) {
    const s = size(f), w = b.width * s, d = b.depth * s, y = f * h;
    kit.add(glass, walls(w * 0.95, h - 0.06, d * 0.95, 0.34, 3, f), [0, y + h / 2 - 0.03, 0]);
    kit.add(frame, box(w, 0.1, d), [0, y + h - 0.05, 0]);
    for (const x of [-1, 1]) for (const z of [-1, 1]) kit.add(frame, box(0.12, h, 0.12), [x * (w / 2 - 0.05), y + h / 2, z * (d / 2 - 0.05)]);
    if (key > 0.5) for (const x of [-0.17, 0.17]) for (const z of [-1, 1]) kit.add(frame, box(0.06, h, 0.06), [x * w, y + h / 2, z * d * 0.49]);
    if (f === 0) {
      kit.add(dark, box(w * 0.55, 0.44, d + 0.24), [0, 0.22, 0]).add(neon, box(w * 0.56, 0.05, d + 0.27), [0, 0.47, 0]);
    }
    if (size(f + 1) < s && f + 1 < b.floors) kit.add(neon, box(w + 0.03, 0.045, d + 0.03), [0, y + h + 0.01, 0]);
    // One vertical sign on some blocks.
    if (key > 0.62 && f === 1) kit.add(neon, box(0.07, h * 0.85, 0.3), [w / 2 + 0.05, y + h / 2, d * 0.22]);
  }
  const s = size(b.floors - 1), w = b.width * s, d = b.depth * s, top = b.floors * h;
  for (const side of [-1, 1]) kit.add(frame, box(w, 0.2, 0.08), [0, top + 0.1, side * (d / 2 - 0.04)]).add(frame, box(0.08, 0.2, d), [side * (w / 2 - 0.04), top + 0.1, 0]);
  kit.add(dark, box(w * 0.4, 0.42, d * 0.36), [w * 0.12, top + 0.21, -d * 0.12]);
  kit.add(frame, drum(0.17, 0.17, 0.3, 12), [-w * 0.25, top + 0.24, d * 0.2]).add(dark, drum(0.12, 0.12, 0.06, 10), [-w * 0.25, top + 0.42, d * 0.2]);
  if (b.hasSpire) {
    kit.add(frame, drum(0.05, 0.13, 2.1, 8), [0, top + 1.2, 0]).add(frame, drum(0.015, 0.04, 1.2, 6), [0, top + 2.8, 0]);
    for (let i = 0; i < 3; i += 1) kit.add(neon, new THREE.TorusGeometry(0.15 - i * 0.03, 0.017, 5, 14), [0, top + 0.8 + i * 0.6, 0], [Math.PI / 2, 0, 0]);
    kit.add(light(0xff2a2a, 3), new THREE.SphereGeometry(0.07, 8, 6), [0, top + 3.42, 0]);
  } else if (key < 0.5) {
    kit.add(frame, drum(0.42, 0.42, 0.05, 20), [0, top + 0.46, 0]).add(neon, new THREE.TorusGeometry(0.36, 0.02, 5, 24), [0, top + 0.5, 0], [Math.PI / 2, 0, 0]);
  }
}

const DRUMS = {
  alpine: { sides: 8, wall: [0x77726a, 0.92, 0.02], trim: [0x4c4742, 0.9, 0.05], glow: 0xffb04a },
  foundry: { sides: 18, wall: [0x5b636c, 0.42, 0.8], trim: [0x8a4a22, 0.62, 0.6], glow: 0xff7a1e },
  mars: { sides: 20, wall: [0xd8c6b2, 0.6, 0.15], trim: [0xa8492a, 0.65, 0.25], glow: 0xffc06a },
  ice: { sides: 6, wall: [0x9fd4ee, 0.12, 0.1], trim: [0xe9f6ff, 0.35, 0.15], glow: 0x37dcff },
  volcanic: { sides: 6, wall: [0x2c2625, 0.75, 0.2], trim: [0x57463d, 0.7, 0.4], glow: 0xff5a14 },
  lunar: { sides: 24, wall: [0xe3e6ea, 0.45, 0.2], trim: [0xc79a3c, 0.28, 0.95], glow: 0xbfe3ff },
  obsidian: { sides: 5, wall: [0x151a26, 0.16, 0.85], trim: [0x3a4560, 0.3, 0.9], glow: 0x3f8dff },
};

function drumTower(kit, b, key) {
  const style = DRUMS[b.style] ? b.style : "obsidian";
  const look = DRUMS[style];
  const wall = paint(...look.wall, { flatShading: look.sides < 9 });
  const trim = paint(...look.trim, { flatShading: look.sides < 9 });
  const dark = paint(0x1b1e23, 0.7, 0.4);
  const glow = light(look.glow, 2.1);
  const h = b.floorHeight;
  const base = Math.min(b.width, b.depth) * 0.5;
  const at = (f) => base * floorScale(b, f);
  for (let f = 0; f < b.floors; f += 1) {
    const r0 = at(f), r1 = at(f + 1), y = f * h;
    kit.add(wall, drum(r1, r0, h, look.sides), [0, y + h / 2, 0]);
    kit.add(trim, drum(r1 + 0.09, r1 + 0.09, 0.13, look.sides), [0, y + h - 0.07, 0]);
    const windows = look.sides < 9 ? look.sides : 10;
    for (let i = 0; i < windows; i += 1) {
      const a = ((i + 0.5) / windows) * TAU;
      const face = (look.sides < 9 ? Math.cos(Math.PI / look.sides) : 1) * (r0 + r1) * 0.5;
      const lit = roll(i * 3.7 + f * 11.3 + key * 91) > 0.35;
      const tall = style === "obsidian" || style === "volcanic";
      kit.add(lit ? glow : dark, box(tall ? 0.055 : 0.17, tall ? h * 0.72 : style === "alpine" ? 0.36 : 0.2, 0.07), [Math.sin(a) * face, y + h * 0.5, Math.cos(a) * face], [0, a, 0]);
    }
    if (style === "foundry") {
      kit.add(trim, drum(0.09, 0.09, h, 8), [r0 + 0.13, y + h / 2, 0]).add(trim, drum(0.06, 0.06, h, 8), [r0 * 0.86, y + h / 2, r0 * 0.72]);
      kit.add(dark, new THREE.TorusGeometry(r0 + 0.05, 0.035, 5, 20), [0, y + h * 0.24, 0], [Math.PI / 2, 0, 0]);
    }
    if (style === "lunar" && f % 2 === 0) {
      for (const s of [-1, 1]) kit.add(trim, box(0.4, 0.05, 0.05), [s * (r0 + 0.18), y + h * 0.7, 0]).add(paint(0x15264f, 0.2, 0.7), box(0.95, 0.03, 0.55), [s * (r0 + 0.8), y + h * 0.7, 0], [0.45, 0, 0]);
    }
    if (style === "mars") kit.add(wall, new THREE.SphereGeometry(0.34, 12, 8), [Math.sin(f * 2.1 + key * 6) * r0, y + 0.45, Math.cos(f * 2.1 + key * 6) * r0]);
  }
  const top = b.floors * h, r = at(b.floors);
  if (style === "alpine") {
    for (let i = 0; i < 8; i += 1) { const a = (i / 8) * TAU; kit.add(wall, box(0.24, 0.26, 0.16), [Math.sin(a) * r, top + 0.13, Math.cos(a) * r], [0, a, 0]); }
    kit.add(paint(0x37506b, 0.7, 0.1, { flatShading: true }), new THREE.ConeGeometry(r * 0.86, 1.5, 8), [0, top + 0.85, 0]).add(trim, drum(0.02, 0.02, 0.8, 5), [0, top + 1.95, 0]);
    kit.add(light(0xe8403a, 1.1), box(0.42, 0.22, 0.02), [0.22, top + 2.2, 0]);
  } else if (style === "foundry") {
    kit.add(trim, drum(0.24, 0.34, 1.3, 14), [-r * 0.3, top + 0.65, 0]).add(glow, drum(0.2, 0.2, 0.05, 14), [-r * 0.3, top + 1.31, 0]);
    kit.add(wall, drum(0.16, 0.2, 0.8, 12), [r * 0.4, top + 0.4, r * 0.2]).add(glow, drum(0.13, 0.13, 0.04, 12), [r * 0.4, top + 0.81, r * 0.2]);
  } else if (style === "mars" || style === "lunar") {
    kit.add(paint(style === "mars" ? 0x8fd0c8 : 0xb8d4ee, 0.08, 0.3), new THREE.SphereGeometry(r * 0.86, 20, 10, 0, TAU, 0, Math.PI / 2), [0, top, 0]).add(trim, new THREE.TorusGeometry(r * 0.87, 0.05, 6, 24), [0, top + 0.03, 0], [Math.PI / 2, 0, 0]);
    if (b.hasSpire) kit.add(trim, drum(0.025, 0.04, 1, 6), [0, top + r + 0.35, 0]).add(wall, new THREE.SphereGeometry(0.42, 14, 6, 0, TAU, 0, 1.1), [0, top + r + 1.15, 0], [2.3, 0, 0.3]);
  } else {
    for (let i = 0; i < 5; i += 1) {
      const a = i * 1.257 + key * 6, tall = i ? 0.55 + roll(i + key) * 0.8 : 1.9;
      kit.add(i % 2 ? trim : wall, new THREE.ConeGeometry(i ? r * 0.26 : r * 0.46, tall, look.sides), [i ? Math.sin(a) * r * 0.62 : 0, top + tall / 2 - 0.05, i ? Math.cos(a) * r * 0.62 : 0], [Math.cos(a) * 0.16, a, -Math.sin(a) * 0.16]);
    }
    kit.add(glow, new THREE.OctahedronGeometry(0.17), [0, top + 2.15, 0]);
  }
}

/** Floor slabs and partitions. Hidden until a wall comes off. */
function interior(kit, b) {
  const slab = paint(new THREE.Color(b.colorHex).lerp(new THREE.Color(0x8a8378), 0.7).getHex(), 0.95, 0.04);
  const wall = paint(new THREE.Color(b.colorHex).lerp(new THREE.Color(0x4a443d), 0.6).getHex(), 0.97, 0.03);
  const count = LAYER * b.floors;
  for (let i = 0; i < count; i += 1) {
    const { center: [x, y, z], half: [w, h, d] } = cellBox(b, i);
    const limit = isRound(b) ? Math.min(b.width, b.depth) * 0.46 * floorScale(b, Math.floor(i / LAYER) + 1) : Infinity;
    const put = (mat, geo, dy) => {
      geo.translate(x * 0.97, y + dy, z * 0.97);
      const p = geo.attributes.position;
      for (let k = 0; k < p.count; k += 1) {
        const r = Math.hypot(p.getX(k), p.getZ(k));
        if (r > limit) p.setXYZ(k, (p.getX(k) * limit) / r, p.getY(k), (p.getZ(k) * limit) / r);
      }
      geo.computeVertexNormals();
      kit.add(mat, geo);
    };
    put(slab, box(w * 1.9, 0.13, d * 1.9), -h + 0.08);
    put(wall, box(w * 1.86, h * 1.8, 0.09), 0);
    put(wall, box(0.09, h * 1.8, d * 1.86), 0);
  }
}

const STRIDE = 8;
function clip(poly, axis, value, below) {
  const out = [];
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const c = poly[(i + 1) % poly.length];
    const da = below ? value - a[axis] : a[axis] - value;
    const dc = below ? value - c[axis] : c[axis] - value;
    if (da >= 0) out.push(a);
    if ((da > 0 && dc < 0) || (da < 0 && dc > 0)) out.push(a.map((v, k) => v + ((c[k] - v) * da) / (da - dc)));
  }
  return out;
}

/** Cut a mesh along the structure's cell planes, ordered cell by cell. */
function sliceByCell(geo, b) {
  const { position, normal, uv } = geo.attributes;
  const buckets = Array.from({ length: LAYER * b.floors }, () => []);
  const top = b.floors - 1;
  const rows = (lo, hi, size) => [clampRow(Math.floor((lo / size + 0.5) * GRID + 1e-4)), clampRow(Math.floor((hi / size + 0.5) * GRID - 1e-4))];
  for (let t = 0; t < position.count; t += 3) {
    const tri = [0, 1, 2].map((k) => [
      position.getX(t + k), position.getY(t + k), position.getZ(t + k),
      normal.getX(t + k), normal.getY(t + k), normal.getZ(t + k), uv.getX(t + k), uv.getY(t + k),
    ]);
    const span = (axis) => [Math.min(tri[0][axis], tri[1][axis], tri[2][axis]), Math.max(tri[0][axis], tri[1][axis], tri[2][axis])];
    const [y0, y1] = span(1);
    const f0 = Math.min(top, Math.max(0, Math.floor(y0 / b.floorHeight + 1e-3)));
    const f1 = Math.max(f0, Math.min(top, Math.floor(y1 / b.floorHeight - 1e-3)));
    for (let f = f0; f <= f1; f += 1) {
      let story = tri;
      if (f > f0) story = clip(story, 1, f * b.floorHeight, false);
      if (f < f1) story = clip(story, 1, (f + 1) * b.floorHeight, true);
      if (story.length < 3) continue;
      const w = b.width * floorScale(b, f);
      const d = b.depth * floorScale(b, f);
      const [x0, x1] = rows(...span(0), w);
      const [z0, z1] = rows(...span(2), d);
      for (let ix = x0; ix <= x1; ix += 1) {
        let strip = story;
        if (ix > x0) strip = clip(strip, 0, w * (ix / GRID - 0.5), false);
        if (ix < x1) strip = clip(strip, 0, w * ((ix + 1) / GRID - 0.5), true);
        for (let iz = z0; iz <= z1 && strip.length > 2; iz += 1) {
          let piece = strip;
          if (iz > z0) piece = clip(piece, 2, d * (iz / GRID - 0.5), false);
          if (iz < z1) piece = clip(piece, 2, d * ((iz + 1) / GRID - 0.5), true);
          for (let k = 1; k + 1 < piece.length; k += 1) buckets[ix + GRID * (iz + GRID * f)].push(piece[0], piece[k], piece[k + 1]);
        }
      }
    }
  }
  const data = new Float32Array(buckets.reduce((n, l) => n + l.length, 0) * STRIDE);
  const starts = [0];
  let at = 0;
  for (const list of buckets) {
    for (const v of list) { data.set(v, at * STRIDE); at += 1; }
    starts.push(at);
  }
  return { data, starts };
}
const clampRow = (v) => Math.max(0, Math.min(GRID - 1, v));

function geometryOf({ data, starts }, cells) {
  const count = cells.reduce((n, i) => n + starts[i + 1] - starts[i], 0);
  if (!count) return null;
  const out = new Float32Array(count * STRIDE);
  let at = 0;
  for (const i of cells) {
    out.set(data.subarray(starts[i] * STRIDE, starts[i + 1] * STRIDE), at);
    at += (starts[i + 1] - starts[i]) * STRIDE;
  }
  const buffer = new THREE.InterleavedBuffer(out, STRIDE);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  geo.setAttribute("normal", new THREE.InterleavedBufferAttribute(buffer, 3, 3));
  geo.setAttribute("uv", new THREE.InterleavedBufferAttribute(buffer, 2, 6));
  return geo;
}

/**
 * Draws one bonded ULG structure. The detailed model is cut along the same cell
 * planes the physics uses, so any set of cells can be shown on its own: the part
 * still standing, or a piece that broke off.
 */
export function createDestructibleBuildingVisual(b) {
  const group = new THREE.Group();
  const key = roll(b.width * 91.7 + b.depth * 37.1);
  const kit = createKit();
  (b.style === "city" ? cityTower : drumTower)(kit, b, key);
  interior(kit, b);
  const { meshes } = kit.build();
  const slices = meshes.map(({ mesh }) => {
    const slice = { material: mesh.material, ...sliceByCell(mesh.geometry, b) };
    mesh.geometry.dispose();
    return slice;
  });

  const foot = createKit();
  const stone = paint(new THREE.Color(b.colorHex).multiplyScalar(0.7).getHex(), 0.9, 0.15);
  if (b.style === "city") foot.add(stone, box(b.width + 0.3, 2, b.depth + 0.3), [0, -0.96, 0]);
  else foot.add(stone, drum(b.width * 0.58, b.width * 0.66, 2, 12), [0, -0.96, 0]);
  group.add(foot.build().group);

  /** Meshes for a set of cells, in building coordinates. */
  function cellMeshes(cells) {
    const out = new THREE.Group();
    for (const slice of slices) {
      const geo = geometryOf(slice, cells);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, slice.material);
      mesh.castShadow = mesh.receiveShadow = true;
      out.add(mesh);
    }
    return out;
  }

  let tower = null;
  let shown = "";
  function syncCells(next) {
    const cells = [];
    for (let i = 0; i < LAYER * next.floors; i += 1) if (!next.cells || next.cells[i]) cells.push(i);
    const code = cells.join();
    if (tower && code === shown) return;
    shown = code;
    if (tower) {
      group.remove(tower);
      for (const mesh of tower.children) mesh.geometry.dispose();
    }
    tower = cellMeshes(cells);
    group.add(tower);
  }

  function syncTransform(next) {
    const { origin, quat } = structureFrame(next);
    group.position.fromArray(origin);
    group.quaternion.fromArray(quat);
  }

  syncTransform(b);
  syncCells(b);

  return {
    group,
    cellMeshes,
    syncCells,
    syncTransform,
    dispose() { group.traverse((node) => node.geometry?.dispose()); },
    signature: `${b.topology}:${b.style}:${b.width.toFixed(3)}:${b.depth.toFixed(3)}:${b.floors}:${b.hasSpire}`,
  };
}

/** Draws every loose rigid body: broken structure and tank wreckage. */
export function createWreckageView(scene, buildingVisuals) {
  const views = new Map();
  const remove = (id) => {
    const view = views.get(id);
    scene.remove(view.group);
    view.group.traverse((node) => { if (view.owned) node.geometry?.dispose(); node.dispose?.(); });
    views.delete(id);
  };
  return {
    sync(bodies) {
      const live = new Set();
      for (const body of bodies) {
        live.add(body.id);
        let view = views.get(body.id);
        if (!view) {
          const inner = body.node || buildingVisuals.get(body.buildingId)?.cellMeshes(body.parts.map((p) => p.index));
          if (!inner) continue;
          inner.position.fromArray(body.com).negate();
          const group = new THREE.Group();
          group.add(inner);
          group.traverse((node) => { node.raycast = () => {}; });
          view = { group, owned: !body.node };
          views.set(body.id, view);
          scene.add(group);
        }
        view.group.position.fromArray(body.pos);
        view.group.quaternion.fromArray(body.quat);
      }
      for (const id of [...views.keys()]) if (!live.has(id)) remove(id);
    },
    dispose() { for (const id of [...views.keys()]) remove(id); },
  };
}
