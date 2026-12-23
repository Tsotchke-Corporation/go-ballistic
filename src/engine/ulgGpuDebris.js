/**
 * Fine debris on WebGPU: an MLS-MPM solver for tens of thousands of rock, rubble
 * and melt particles on a round, cratered planet.
 *
 * Pressure is ULG's Mie-Gruneisen law with each material's own slope and
 * Gruneisen gamma. Its sound speed is lowered to what a 60 Hz step can resolve;
 * ratios between materials are kept. Loose rock resists shear by friction in
 * proportion to pressure, so it piles up and flows like rubble.
 *
 * The grid is a window that moves to the newest blast. Grains outside it no longer
 * press on each other, but they still fly under gravity, land and roll to rest.
 *
 * These particles are for the eye. Which walls fail and what hits whom is
 * decided by the deterministic CPU engine, so peers always agree.
 */
import { MIE_GRUNEISEN_WGSL_SNIPPET } from "@ulg-src/runtime/material/gruneisenEos.js";
import { deriveMaterialHugoniot } from "./ulgMaterialCatalog.js";
import { PLANET_RADIUS_M } from "./ulgTectonics.js";

export const GPU_DEBRIS_CAPACITY = 40960;
const GRID = 96;
const CELL_M = 0.62;
const LAT = 144;
const LON = 288;
const FLOATS = 24;
const SUBSTEPS = 3;

export const GPU_DEBRIS_WGSL = /* wgsl */ `
${MIE_GRUNEISEN_WGSL_SNIPPET}
struct Particle {
  pos: vec3f, temp: f32,
  vel: vec3f, vol: f32,
  c0: vec3f, size: f32,
  c1: vec3f, life: f32,
  c2: vec3f, mat: f32,
  spare: vec4f,
};
struct Params {
  // gm, dt, live count, ambient K
  a: vec4f,
  // sea radius, sea is lava, air drag, blast count
  b: vec4f,
  blast: array<vec4f, 8>,
  // Center of the grid window.
  origin: vec4f,
};
struct Out { pos: vec4f, vel: vec4f };
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> parts: array<Particle>;
@group(0) @binding(2) var<storage, read_write> grid: array<atomic<i32>>;
@group(0) @binding(3) var<storage, read> ground: array<f32>;
@group(0) @binding(4) var<storage, read> solid: array<u32>;
@group(0) @binding(5) var<storage, read> mats: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> shown: array<Out>;

const N = ${GRID};
const DX = ${CELL_M};
const FIX = 32768.0;
const HALF = ${((GRID * CELL_M) / 2).toFixed(3)};

fn node(i: vec3i) -> i32 { return i.x + N * (i.y + N * i.z); }
fn inside(i: vec3i) -> bool { return all(i >= vec3i(0)) && all(i < vec3i(N)); }
fn heightAt(p: vec3f) -> f32 {
  let n = normalize(p);
  let v = acos(clamp(n.y, -1.0, 1.0)) / 3.14159265 * f32(${LAT - 1});
  let u = (atan2(n.z, n.x) / 6.2831853 + 0.5) * f32(${LON});
  let r = u32(min(floor(v), f32(${LAT - 2})));
  let c = u32(floor(u)) % ${LON}u;
  let d = (c + 1u) % ${LON}u;
  let f = vec2f(fract(u), v - f32(r));
  return mix(mix(ground[r * ${LON}u + c], ground[r * ${LON}u + d], f.x),
             mix(ground[(r + 1u) * ${LON}u + c], ground[(r + 1u) * ${LON}u + d], f.x), f.y);
}
fn isSolid(i: vec3i) -> bool {
  let k = u32(node(i));
  return (solid[k >> 5u] & (1u << (k & 31u))) != 0u;
}
fn weights(fx: vec3f) -> array<vec3f, 3> {
  return array<vec3f, 3>(0.5 * (1.5 - fx) * (1.5 - fx), 0.75 - (fx - 1.0) * (fx - 1.0), 0.5 * (fx - 0.5) * (fx - 0.5));
}

@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(params.a.z)) { return; }
  let p = parts[id.x];
  if (p.life <= 0.0) { return; }
  let m0 = mats[u32(p.mat) * 2u];
  let m1 = mats[u32(p.mat) * 2u + 1u];
  let mass = m0.x;
  // Mass-normalized stress. Broken rock carries no tension.
  let eta = clamp(1.0 - p.vol, 0.0, 0.35);
  let eos = eval_mie_gruneisen_shock_pressure(eta, 1.0, m0.y, m0.z, m0.w, max(0.0, p.temp - params.a.w) * 0.004, 0.0);
  let pressure = max(0.0, eos.x) * step(p.vol, 1.0);
  let C = mat3x3f(p.c0, p.c1, p.c2);
  let D = 0.5 * (C + transpose(C));
  let tr = D[0][0] + D[1][1] + D[2][2];
  let dev = D - mat3x3f(tr / 3.0, 0.0, 0.0, 0.0, tr / 3.0, 0.0, 0.0, 0.0, tr / 3.0);
  let rate = sqrt(dot(dev[0], dev[0]) + dot(dev[1], dev[1]) + dot(dev[2], dev[2])) + 1e-4;
  let molten = smoothstep(m1.x * 0.9, m1.x * 1.05, p.temp);
  let shear = min(pressure * mix(0.65, 0.02, molten) / rate, 1.2);
  let dt = params.a.y;
  let k = -dt * 4.0 / (DX * DX);
  var Q = C;
  Q[0] += k * (shear * dev[0] - vec3f(pressure, 0.0, 0.0));
  Q[1] += k * (shear * dev[1] - vec3f(0.0, pressure, 0.0));
  Q[2] += k * (shear * dev[2] - vec3f(0.0, 0.0, pressure));
  let g = (p.pos - params.origin.xyz + HALF) / DX;
  let base = vec3i(floor(g - 0.5));
  let fx = g - vec3f(base);
  if (!inside(base) || !inside(base + 2)) { return; }
  let w = weights(fx);
  for (var x = 0; x < 3; x++) { for (var y = 0; y < 3; y++) { for (var z = 0; z < 3; z++) {
    let i = base + vec3i(x, y, z);
    let wt = w[x].x * w[y].y * w[z].z * mass;
    let d = (vec3f(f32(x), f32(y), f32(z)) - fx) * DX;
    let mv = wt * (p.vel + Q * d);
    let o = node(i) * 4;
    atomicAdd(&grid[o], i32(mv.x * FIX));
    atomicAdd(&grid[o + 1], i32(mv.y * FIX));
    atomicAdd(&grid[o + 2], i32(mv.z * FIX));
    atomicAdd(&grid[o + 3], i32(wt * FIX));
  } } }
}

fn nodeVelocity(i: vec3i) -> vec3f {
  let o = node(i) * 4;
  let m = f32(atomicLoad(&grid[o + 3]));
  if (m < 1.0) { return vec3f(0.0); }
  var v = vec3f(f32(atomicLoad(&grid[o])), f32(atomicLoad(&grid[o + 1])), f32(atomicLoad(&grid[o + 2]))) / m;
  let x = vec3f(i) * DX - HALF + params.origin.xyz;
  let r = max(length(x), 1.0);
  let n = x / r;
  v -= n * params.a.x / (r * r) * params.a.y;
  if (isSolid(i)) {
    // Grains rest on roofs and slide down walls. Nothing holds them to a wall.
    let above = vec3i(round((x + n * DX * 1.2 - params.origin.xyz + HALF) / DX));
    let vn = dot(v, n);
    let roof = !(inside(above) && isSolid(above));
    return (v - vn * n) * 0.15 + n * select(min(vn, 0.0), 0.0, roof);
  }
  if (r < heightAt(x)) {
    let vn = dot(v, n);
    if (vn < 0.0) {
      let vt = v - vn * n;
      let s = length(vt);
      v = vt * max(0.0, 1.0 + 0.6 * vn / max(s, 1e-4));
    }
  }
  return v;
}

@compute @workgroup_size(64)
fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(params.a.z)) { return; }
  var p = parts[id.x];
  if (p.life <= 0.0) { shown[id.x] = Out(vec4f(0.0), vec4f(0.0)); return; }
  let dt = params.a.y;
  let g = (p.pos - params.origin.xyz + HALF) / DX;
  let base = vec3i(floor(g - 0.5));
  let fx = g - vec3f(base);
  let w = weights(fx);
  var v = vec3f(0.0);
  var B0 = vec3f(0.0); var B1 = vec3f(0.0); var B2 = vec3f(0.0);
  for (var x = 0; x < 3; x++) { for (var y = 0; y < 3; y++) { for (var z = 0; z < 3; z++) {
    let i = base + vec3i(x, y, z);
    if (!inside(i)) { continue; }
    let wt = w[x].x * w[y].y * w[z].z;
    let nv = wt * nodeVelocity(i);
    let d = (vec3f(f32(x), f32(y), f32(z)) - fx) * DX;
    v += nv; B0 += nv * d.x; B1 += nv * d.y; B2 += nv * d.z;
  } } }
  if (!inside(base) || !inside(base + 2)) {
    let away = max(length(p.pos), 1.0);
    v = p.vel - p.pos * (params.a.x / (away * away * away)) * dt;
    B0 = vec3f(0.0); B1 = vec3f(0.0); B2 = vec3f(0.0);
  }
  let s = 4.0 / (DX * DX);
  let m1 = mats[u32(p.mat) * 2u + 1u];
  for (var b = 0u; b < u32(params.b.w); b++) {
    let at = params.blast[b * 2u];
    let push = params.blast[b * 2u + 1u];
    let d = p.pos - at.xyz;
    let r = length(d);
    if (r < at.w) { v += d / max(r, 0.3) * push.x * (1.0 - r / at.w); p.temp += push.y * (1.0 - r / at.w); }
  }
  v *= exp(-params.b.z * dt);
  let speed = length(v);
  if (speed > 26.0) { v *= 26.0 / speed; }
  p.vel = v;
  p.c0 = B0 * s; p.c1 = B1 * s; p.c2 = B2 * s;
  // Rubble that spreads out just comes apart. It never pulls itself back.
  p.vol = clamp(p.vol * (1.0 + dt * (p.c0.x + p.c1.y + p.c2.z)), 0.65, 1.0);
  p.pos += v * dt;
  let r = max(length(p.pos), 1.0);
  let n = p.pos / r;
  let floorR = heightAt(p.pos) + p.size * 0.35;
  if (r < floorR) { p.pos = n * floorR; let vn = dot(p.vel, n); if (vn < 0.0) { p.vel = (p.vel - vn * n) * 0.8; } }
  if (r < params.b.x) {
    p.vel *= exp(-3.5 * dt);
    if (params.b.y > 0.5) { p.temp = mix(p.temp, 1500.0, 1.0 - exp(-2.0 * dt)); }
    else { p.temp = mix(p.temp, params.a.w, 1.0 - exp(-6.0 * dt)); }
  }
  // Stefan-Boltzmann loss over the heat this grain holds.
  let kt = p.temp / 1000.0;
  p.temp = max(params.a.w, p.temp - 5.670374e4 * (kt * kt * kt * kt) * 6.0 / (m1.y * max(p.size, 0.05)) * dt * 9.0);
  p.life -= dt;
  parts[id.x] = p;
  let fade = smoothstep(0.0, 1.2, p.life);
  shown[id.x] = Out(vec4f(p.pos, p.temp), vec4f(p.vel, p.size * fade + 4.0 * p.mat));
}
`;

/** Returns null when the device cannot run it, so callers keep the CPU cloud. */
export async function createGpuDebris(device, { planetRadiusM = PLANET_RADIUS_M } = {}) {
  if (!device) return null;
  const U = globalThis.GPUBufferUsage;
  const buffer = (size, usage) => device.createBuffer({ size, usage });
  let lost = false;
  device.lost?.then(() => { lost = true; });
  device.pushErrorScope("validation");
  const module = device.createShaderModule({ code: GPU_DEBRIS_WGSL });
  const layout = device.createBindGroupLayout({
    entries: ["uniform", "storage", "storage", "read-only-storage", "read-only-storage", "read-only-storage", "storage"]
      .map((type, binding) => ({ binding, visibility: 4, buffer: { type } })),
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const [scatter, gather] = await Promise.all(["scatter", "gather"].map((entryPoint) =>
    device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }))).catch(() => []);
  const failure = await device.popErrorScope();
  if (failure || !gather) return null;

  const params = buffer(176, U.UNIFORM | U.COPY_DST);
  const parts = buffer(GPU_DEBRIS_CAPACITY * FLOATS * 4, U.STORAGE | U.COPY_DST);
  const grid = buffer(GRID ** 3 * 16, U.STORAGE | U.COPY_DST);
  const ground = buffer(LAT * LON * 4, U.STORAGE | U.COPY_DST);
  const solid = buffer((GRID ** 3 / 32) * 4, U.STORAGE | U.COPY_DST);
  const mats = buffer(8 * 16, U.STORAGE | U.COPY_DST);
  const shown = buffer(GPU_DEBRIS_CAPACITY * 32, U.STORAGE | U.COPY_SRC);
  const all = [params, parts, grid, ground, solid, mats, shown];
  const bind = device.createBindGroup({ layout, entries: all.map((b, binding) => ({ binding, resource: { buffer: b } })) });
  const staging = Array.from({ length: 3 }, () => ({ busy: false, buffer: buffer(GPU_DEBRIS_CAPACITY * 32, U.MAP_READ | U.COPY_DST) }));

  const heights = new Float32Array(LAT * LON).fill(planetRadiusM);
  let world = null;
  let cursor = 0;
  let live = 0;
  let activeUntilS = 0;
  let clockS = 0;
  let queued = [];
  let blasts = [];
  let origin = [0, planetRadiusM, 0];
  let walls = [];
  let latest = { data: new Float32Array(0), count: 0 };
  let order = 0;
  let shownOrder = 0;

  function setWorld(next) {
    world = next;
    const rows = new Float32Array(16);
    const base = deriveMaterialHugoniot(next.materials[0]).c0;
    next.materials.slice(0, 2).forEach((row, i) => {
      const hug = deriveMaterialHugoniot(row);
      const soft = 17 * Math.max(0.7, Math.min(1.4, hug.c0 / base));
      rows.set([Math.max(0.3, Math.min(2.5, row.rho0 / 3000)), soft, hug.s, hug.gamma0, row.tMelt, (row.rho0 * row.cp) / 1, 0, 0], i * 8);
    });
    device.queue.writeBuffer(mats, 0, rows);
    clear();
    updateGround();
  }
  function clear() { live = 0; cursor = 0; queued = []; blasts = []; latest = { data: latest.data, count: 0 }; }

  /** Resample terrain, only near `dir` when given. */
  function updateGround(dir = null, radiusM = 0) {
    if (!world) return;
    const limit = dir ? Math.cos(Math.min(3, (radiusM * 1.9 + 1) / planetRadiusM)) : -2;
    for (let r = 0; r < LAT; r += 1) {
      const polar = (r / (LAT - 1)) * Math.PI;
      for (let c = 0; c < LON; c += 1) {
        const az = (c / LON - 0.5) * Math.PI * 2;
        const n = [Math.sin(polar) * Math.cos(az), Math.cos(polar), Math.sin(polar) * Math.sin(az)];
        if (dir && n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] < limit) continue;
        heights[r * LON + c] = world.sampleGround(n);
      }
    }
    device.queue.writeBuffer(ground, 0, heights);
  }

  /** Mark grid nodes covered by standing walls. `cells` are world-space boxes. */
  function updateSolids(cells) {
    walls = cells;
    markSolids();
  }

  function markSolids() {
    const bits = new Uint32Array(GRID ** 3 / 32);
    for (const { center: at, axes, half } of walls) {
      const center = at.map((v, k) => v - origin[k]);
      const reach = Math.hypot(...half);
      const lo = center.map((v) => Math.max(0, Math.ceil((v - reach) / CELL_M + GRID / 2)));
      const hi = center.map((v) => Math.min(GRID - 1, Math.floor((v + reach) / CELL_M + GRID / 2)));
      for (let z = lo[2]; z <= hi[2]; z += 1) for (let y = lo[1]; y <= hi[1]; y += 1) for (let x = lo[0]; x <= hi[0]; x += 1) {
        const d = [x, y, z].map((v, a) => (v - GRID / 2) * CELL_M - center[a]);
        if (axes.every((ax, a) => Math.abs(d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]) <= half[a])) {
          const k = x + GRID * (y + GRID * z);
          bits[k >> 5] |= 1 << (k & 31);
        }
      }
    }
    device.queue.writeBuffer(solid, 0, bits);
  }

  /** Move the window to the action. Nearby blasts share one window. */
  function focus(pos) {
    if (Math.hypot(...pos.map((v, k) => v - origin[k])) < CELL_M * GRID * 0.2) return;
    origin = pos.map((v) => Math.round(v / CELL_M) * CELL_M);
    markSolids();
  }

  function emit(p) {
    queued.push(...p.pos, p.tempK, ...p.vel, 1, 0, 0, 0, p.size, 0, 0, 0, p.life, 0, 0, 0, p.mat, 0, 0, 0, 0);
  }

  function step(dt) {
    if (lost || !world) return;
    clockS += dt;
    if (queued.length) {
      let data = new Float32Array(queued);
      queued = [];
      if (data.length > GPU_DEBRIS_CAPACITY * FLOATS) data = data.slice(0, GPU_DEBRIS_CAPACITY * FLOATS);
      const n = data.length / FLOATS;
      const first = Math.min(n, GPU_DEBRIS_CAPACITY - cursor);
      device.queue.writeBuffer(parts, cursor * FLOATS * 4, data, 0, first * FLOATS);
      if (first < n) device.queue.writeBuffer(parts, 0, data, first * FLOATS);
      live = Math.min(GPU_DEBRIS_CAPACITY, Math.max(live, cursor + n));
      cursor = (cursor + n) % GPU_DEBRIS_CAPACITY;
      activeUntilS = clockS + 16;
    }
    // Dormant until something explodes, like every other ULG lane.
    if (clockS > activeUntilS) { if (live) clear(); return; }
    const u = new Float32Array(44);
    const hits = blasts.slice(0, 4);
    blasts = [];
    u.set([world.gm, Math.min(dt, 1 / 30) / SUBSTEPS, live, world.ambientTempK, world.seaRadius ?? 0, world.isLavaSea ? 1 : 0, world.hasAtmosphere ? 0.12 : 0, hits.length]);
    hits.forEach((h, i) => u.set([...h.pos, h.radiusM, h.speedMS / SUBSTEPS, h.heatK / SUBSTEPS, 0, 0], 8 + i * 8));
    u.set(origin, 40);
    device.queue.writeBuffer(params, 0, u);
    const encoder = device.createCommandEncoder();
    const groups = Math.ceil(live / 64);
    for (let k = 0; k < SUBSTEPS; k += 1) {
      encoder.clearBuffer(grid);
      const pass = encoder.beginComputePass();
      pass.setBindGroup(0, bind);
      pass.setPipeline(scatter);
      pass.dispatchWorkgroups(groups);
      pass.setPipeline(gather);
      pass.dispatchWorkgroups(groups);
      pass.end();
    }
    const slot = staging.find((s) => !s.busy);
    if (slot) encoder.copyBufferToBuffer(shown, 0, slot.buffer, 0, live * 32);
    device.queue.submit([encoder.finish()]);
    if (slot) {
      slot.busy = true;
      const count = live;
      const mine = (order += 1);
      slot.buffer.mapAsync(1, 0, count * 32).then(() => {
        if (mine > shownOrder && live) {
          shownOrder = mine;
          latest = { data: new Float32Array(slot.buffer.getMappedRange(0, count * 32).slice(0)), count };
        }
        slot.buffer.unmap();
        slot.busy = false;
      }).catch(() => { lost = true; });
    }
  }

  return {
    setWorld, updateGround, updateSolids, emit, step, clear,
    blast(hit) {
      focus(hit.pos);
      blasts.push(hit);
    },
    /** Last finished frame: [x y z kelvin, vx vy vz size + 4 * material]. */
    getFrame: () => (lost || !live ? { data: latest.data, count: 0 } : latest),
    /** Visit moving grains within `reachM` of a point. */
    near(at, reachM, visit) {
      if (lost || !live) return;
      const { data, count } = latest, limit = reachM * reachM;
      for (let i = 0; i < count * 8; i += 8) {
        const x = data[i] - at[0], y = data[i + 1] - at[1], z = data[i + 2] - at[2];
        if (x * x + y * y + z * z > limit || data[i + 7] === 0) continue;
        const mat = Math.floor(data[i + 7] / 4);
        visit({ pos: [data[i], data[i + 1], data[i + 2]], tempK: data[i + 3], speed: Math.hypot(data[i + 4], data[i + 5], data[i + 6]), sizeM: data[i + 7] - mat * 4, mat });
      }
    },
    /** Grains that hang still well above whatever could hold them up. */
    countFloating() {
      if (lost || !live || !world) return 0;
      let n = 0;
      for (let i = 0; i < latest.count; i += 1) {
        const [x, y, z, , vx, vy, vz] = latest.data.subarray(i * 8, i * 8 + 7);
        const r = Math.hypot(x, y, z);
        if (r < 1 || Math.hypot(vx, vy, vz) > 0.25) continue;
        if (r <= world.sampleGround([x / r, y / r, z / r]) + 1.2) continue;
        // Resting on or against a building is fine.
        const held = walls.some((w) => {
          const d = [x - w.center[0], y - w.center[1], z - w.center[2]];
          return w.axes.every((a, k) => Math.abs(d[0] * a[0] + d[1] * a[1] + d[2] * a[2]) <= w.half[k] + 1.3);
        });
        if (!held) n += 1;
      }
      return n;
    },
    isAlive: () => !lost,
    dispose() { lost = true; for (const b of [...all, ...staging.map((s) => s.buffer)]) b.destroy(); },
  };
}
