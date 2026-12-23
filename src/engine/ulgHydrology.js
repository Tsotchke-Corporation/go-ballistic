/**
 * Rivers and lakes.
 *
 * `getHydrology` plans the drainage of a world once: springs in the hills, the
 * way down to the sea found by a priority flood, valleys cut along that way and
 * a few lake basins on it. It is a pure function of world and seed, and the
 * valleys are part of the ground every peer drives on.
 *
 * `createWaterSim` then moves the water itself with a shallow-water pipe model
 * over the live ground. Nothing about its path is scripted: a crater across a
 * river fills, spills over its lowest rim and finds a new way down, and a dirt
 * mound becomes a dam. Water is for the eye. It never decides a hit.
 */
import { buildCubeSphere, cubeSphereNeighbors, sampleCubeSphere } from "./cubeSphere.js";
import { PLANET_RADIUS_M, getTectonics } from "./ulgTectonics.js";

export const WATER_SEGMENTS = 96;
const CELL_M = (PLANET_RADIUS_M * Math.PI) / 2 / WATER_SEGMENTS;
const CELL_M2 = (4 * Math.PI * PLANET_RADIUS_M ** 2) / (6 * WATER_SEGMENTS ** 2);

// springs: number of rivers. flow: m3/s at each spring. thick: how slowly it runs.
const FLUIDS = {
  city: { kind: "water", springs: 7, lakes: 5, flow: 2, thick: 0.35 },
  alpine: { kind: "water", springs: 9, lakes: 5, flow: 2, thick: 0.3 },
  mars: { kind: "dry", springs: 6, lakes: 2, flow: 0, thick: 0.4 },
  ice: { kind: "brine", springs: 5, lakes: 4, flow: 1.4, thick: 0.6 },
  volcanic: { kind: "lava", springs: 6, lakes: 3, flow: 1.3, thick: 3 },
  foundry: { kind: "lava", springs: 4, lakes: 2, flow: 1.1, thick: 3 },
};

let shared = null;
export function waterSphere() {
  if (!shared) {
    const sphere = buildCubeSphere(WATER_SEGMENTS);
    shared = { ...sphere, neighbors: cubeSphereNeighbors(sphere), count: sphere.directions.length / 3 };
  }
  return shared;
}

/** Binary heap over cells, lowest level first. */
function createQueue(levels) {
  const heap = [];
  const less = (a, b) => levels[a] < levels[b] || (levels[a] === levels[b] && a < b);
  return {
    get size() { return heap.length; },
    push(v) {
      let i = heap.push(v) - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!less(heap[i], heap[p])) break;
        [heap[i], heap[p]] = [heap[p], heap[i]];
        i = p;
      }
    },
    pop() {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let m = i;
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && less(heap[c], heap[m])) m = c;
          if (m === i) break;
          [heap[i], heap[m]] = [heap[m], heap[i]];
          i = m;
        }
      }
      return top;
    },
  };
}

/** Flood upward from the outlets: each cell's spill level and the way down. */
function drain(ground, neighbors, isOutlet) {
  const count = ground.length;
  const level = new Float32Array(count);
  const down = new Int32Array(count).fill(-1);
  const done = new Uint8Array(count);
  const queue = createQueue(level);
  for (let i = 0; i < count; i += 1) {
    if (!isOutlet(i)) continue;
    level[i] = ground[i];
    done[i] = 1;
    queue.push(i);
  }
  while (queue.size) {
    const i = queue.pop();
    for (let k = i * 4; k < i * 4 + 4; k += 1) {
      const j = neighbors[k];
      if (j < 0 || done[j]) continue;
      done[j] = 1;
      down[j] = i;
      level[j] = Math.max(ground[j], level[i] + 1e-4);
      queue.push(j);
    }
  }
  return { level, down };
}

function plan(biome, seed, seaHeight) {
  const fluid = FLUIDS[biome];
  if (!fluid) return null;
  const world = getTectonics(biome, seed);
  const sphere = waterSphere();
  const { count, directions, neighbors } = sphere;
  const dirOf = (i) => [directions[i * 3], directions[i * 3 + 1], directions[i * 3 + 2]];
  const arc = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * PLANET_RADIUS_M;
  const ground = new Float32Array(count);
  const vent = new Uint8Array(count);
  let low = 0;
  for (let i = 0; i < count; i += 1) {
    const g = world.sample(dirOf(i));
    ground[i] = g.height;
    vent[i] = g.lava > 0.02 ? 1 : 0;
    if (ground[i] < ground[low]) low = i;
  }
  const hasSea = Number.isFinite(seaHeight);
  const isSea = (i) => (hasSea ? ground[i] < seaHeight : i === low);
  const { level, down } = drain(ground, neighbors, isSea);

  const noise = (i) => { const x = Math.sin((i + 1) * 12.9898 + (seed % 9973) * 0.137) * 43758.5453; return x - Math.floor(x); };
  const pathFrom = (i) => { const out = []; for (let at = i; at >= 0 && !isSea(at); at = down[at]) out.push(at); return out; };
  const candidates = [];
  for (let i = 0; i < count; i += 37) {
    if (vent[i] || isSea(i) || ground[i] < (hasSea ? seaHeight : ground[low]) + 1.2) continue;
    candidates.push([ground[i] * 0.6 + noise(i) * 2.5, i]);
  }
  candidates.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const springs = [];
  const flow = new Float32Array(count);
  for (const [, i] of candidates) {
    if (springs.length >= fluid.springs) break;
    if (springs.some((s) => arc(s.dir, dirOf(i)) < 17)) continue;
    const path = pathFrom(i);
    if (path.length < 16 || path.some((at) => vent[at])) continue;
    springs.push({ cell: i, dir: dirOf(i), path });
    for (const at of path) flow[at] += 1;
  }

  // Lakes sit part of the way down, never two in the same spot.
  const lakes = [];
  for (const s of [...springs].sort((a, b) => b.path.length - a.path.length)) {
    if (lakes.length >= fluid.lakes) break;
    const cell = s.path[Math.floor(s.path.length * (0.3 + noise(s.cell + 7) * 0.35))];
    const dir = dirOf(cell);
    if (lakes.some((l) => arc(l.dir, dir) < 16)) continue;
    lakes.push({ dir, cell, radiusM: 3.6 + noise(cell + 3) * 3.2, level: level[cell] - 0.25 });
  }

  // Cut the valley. The bed never rises downstream except across a real basin.
  const carve = new Float32Array(count);
  const bed = new Map();
  for (const s of springs) {
    let last = Infinity;
    for (const at of s.path) {
      const deep = 0.55 + 0.2 * Math.min(3, flow[at]);
      const want = Math.max(ground[at] - deep - 1.1, Math.min(ground[at] - deep, last - 0.004));
      bed.set(at, Math.min(bed.get(at) ?? Infinity, want));
      last = want;
    }
  }
  const reachCells = (start, reachM, visit) => {
    const origin = dirOf(start), seen = new Set([start]), open = [start];
    while (open.length) {
      const i = open.pop(), d = arc(origin, dirOf(i));
      if (d > reachM) continue;
      visit(i, d);
      for (let k = i * 4; k < i * 4 + 4; k += 1) { const j = neighbors[k]; if (j >= 0 && !seen.has(j)) { seen.add(j); open.push(j); } }
    }
  };
  for (const [at, floor] of bed) {
    const wide = 0.75 + 0.35 * Math.min(4, flow[at]);
    reachCells(at, wide + 1.9, (i, d) => {
      if (vent[i]) return;
      const t = Math.max(0, Math.min(1, (d - wide * 0.5) / (wide * 0.5 + 1.9)));
      const target = floor + (ground[i] - floor) * t * t * (3 - 2 * t);
      carve[i] = Math.max(carve[i], Math.min(3, ground[i] - target));
    });
  }
  for (const lake of lakes) {
    reachCells(lake.cell, lake.radiusM * 1.4, (i, d) => {
      if (vent[i]) return;
      const wobble = 1 + (noise(Math.floor(Math.atan2(directions[i * 3], directions[i * 3 + 2]) * 9)) - 0.5) * 0.16;
      const q = (d / lake.radiusM) * wobble;
      const t = Math.max(0, Math.min(1, (q - 0.35) / 0.95));
      const floor = lake.level - 1.5;
      const target = floor + (ground[i] - floor) * t * t * (3 - 2 * t);
      carve[i] = Math.max(carve[i], Math.max(0, Math.min(3.4, ground[i] - target)));
    });
  }
  for (let i = 0; i < count; i += 1) ground[i] -= carve[i];

  // What fills on its own once the valleys exist.
  const filled = drain(ground, neighbors, isSea).level;
  const depth = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    if (isSea(i) || (carve[i] < 0.12 && filled[i] - ground[i] < 0.5)) continue;
    depth[i] = Math.max(0, filled[i] - ground[i] > 0.03 ? filled[i] - ground[i] : 0);
  }
  for (const [at] of bed) if (!isSea(at)) depth[at] = Math.max(depth[at], 0.25);

  // Distance to fresh water, for buildings, trees and green banks.
  const wet = new Float32Array(count).fill(99);
  const queue = createQueue(wet);
  for (let i = 0; i < count; i += 1) if (depth[i] > 0.08) { wet[i] = 0; queue.push(i); }
  while (queue.size) {
    const i = queue.pop();
    if (wet[i] > 9) break;
    for (let k = i * 4; k < i * 4 + 4; k += 1) {
      const j = neighbors[k];
      if (j >= 0 && wet[i] + CELL_M < wet[j] - 1e-6) { wet[j] = wet[i] + CELL_M; queue.push(j); }
    }
  }
  return {
    fluid, springs, lakes, ground, carve, depth, wet, seaHeight,
    carveAt: (n) => sampleCubeSphere(sphere, carve, n),
    wetDistance: (n) => sampleCubeSphere(sphere, wet, n),
  };
}

const plans = new Map();
export function getHydrology(biome, seed, seaHeight = NaN) {
  const key = `${biome}:${seed}:${seaHeight}`;
  if (!plans.has(key)) {
    if (plans.size > 5) plans.delete(plans.keys().next().value);
    plans.set(key, plan(biome, seed, seaHeight));
  }
  return plans.get(key);
}

/**
 * Shallow water over the live ground. Work is spent only on wet cells.
 * `sampleGround` returns meters from the planet's center.
 */
export function createWaterSim({ hydrology, sampleGround, seaRadius = null, gravityMS2 = 9.8 }) {
  const { count, directions, neighbors } = waterSphere();
  const { fluid } = hydrology;
  const ground = new Float32Array(count);
  const depth = new Float32Array(count);
  const gain = new Float32Array(count);
  const pipes = new Float32Array(count * 4);
  const listed = new Uint8Array(count);
  let wet = [];
  const g = Math.max(2, Math.min(12, gravityMS2));
  const DT = 1 / 30;
  const PUSH = DT * g * CELL_M;
  let due = 0;

  const dirOf = (i) => [directions[i * 3], directions[i * 3 + 1], directions[i * 3 + 2]];
  const join = (i) => { if (!listed[i]) { listed[i] = 1; wet.push(i); } };

  /** Read the ground again around a crater or mound. */
  function refreshGround(dir, radiusM) {
    const limit = Math.cos(Math.min(3, (radiusM * 1.15) / PLANET_RADIUS_M));
    for (let i = 0; i < count; i += 1) {
      if (directions[i * 3] * dir[0] + directions[i * 3 + 1] * dir[1] + directions[i * 3 + 2] * dir[2] < limit) continue;
      ground[i] = sampleGround(dirOf(i)) - PLANET_RADIUS_M;
    }
  }
  // Only the open sea swallows water. A crater dug below sea level fills up.
  const isSea = new Uint8Array(count);
  if (seaRadius !== null) for (let i = 0; i < count; i += 1) isSea[i] = hydrology.ground[i] + hydrology.carve[i] < seaRadius - PLANET_RADIUS_M - 0.12 ? 1 : 0;

  function tick() {
    const slow = fluid.thick * DT;
    for (const s of hydrology.springs) {
      depth[s.cell] += (fluid.flow * DT) / CELL_M2;
      join(s.cell);
    }
    for (let w = 0; w < wet.length; w += 1) {
      const i = wet[w], at = i * 4, d = depth[i], top = ground[i] + d;
      let out = 0;
      for (let k = at; k < at + 4; k += 1) {
        const j = neighbors[k];
        if (j < 0) continue;
        // A pipe carries more the deeper the water over the higher bed.
        const deep = Math.max(0, top - Math.max(ground[i], ground[j]));
        const f = Math.max(0, pipes[k] / (1 + slow / (deep * deep + 0.05)) + PUSH * Math.min(deep, 1.5) * (top - ground[j] - depth[j]) / CELL_M);
        pipes[k] = deep > 0 ? Math.min(f, deep * CELL_M * 6) : 0;
        out += pipes[k];
      }
      const have = d * CELL_M2, need = out * DT;
      if (need > have) { const s = have / need; for (let k = at; k < at + 4; k += 1) pipes[k] *= s; }
    }
    for (let w = wet.length - 1; w >= 0; w -= 1) {
      const i = wet[w];
      for (let k = i * 4; k < i * 4 + 4; k += 1) {
        if (pipes[k] <= 0) continue;
        const v = (pipes[k] * DT) / CELL_M2, j = neighbors[k];
        gain[i] -= v;
        gain[j] += v;
        join(j);
      }
    }
    let keep = 0;
    for (let w = 0; w < wet.length; w += 1) {
      const i = wet[w];
      // Thin films soak away.
      depth[i] = Math.max(0, depth[i] + gain[i] - (depth[i] < 0.03 ? 0.004 : 0.0004) * DT);
      gain[i] = 0;
      if (isSea[i]) depth[i] = 0;
      if (depth[i] > 1e-4) { wet[keep] = i; keep += 1; } else {
        depth[i] = 0;
        listed[i] = 0;
        pipes.fill(0, i * 4, i * 4 + 4);
      }
    }
    wet.length = keep;
  }

  /** Start over with the planned lakes, on ground that may already be cratered. */
  function reset(craters = []) {
    ground.set(hydrology.ground);
    for (const c of craters) refreshGround(c.dir, c.radiusM);
    pipes.fill(0); gain.fill(0); listed.fill(0);
    wet = [];
    depth.set(hydrology.depth);
    for (let i = 0; i < count; i += 1) if (depth[i] > 0) join(i);
    if (fluid.flow) for (let i = 0; i < 240; i += 1) tick();
    else { depth.fill(0); wet = []; listed.fill(0); }
  }

  return {
    reset,
    tick,
    /** Advance by real time. A slow frame drops water time, not smoothness. */
    step(dt) {
      if (!fluid.flow) return 0;
      due = Math.min(due + dt, DT * 3);
      let n = 0;
      while (due >= DT) { tick(); due -= DT; n += 1; }
      return n;
    },
    refreshGround,
    /** A fireball boils off the water it touches. */
    boil(dir, radiusM) {
      const limit = Math.cos(radiusM / PLANET_RADIUS_M);
      let lost = 0;
      for (const i of wet) {
        if (directions[i * 3] * dir[0] + directions[i * 3 + 1] * dir[1] + directions[i * 3 + 2] * dir[2] < limit) continue;
        lost += depth[i] * CELL_M2;
        depth[i] = 0;
        pipes.fill(0, i * 4, i * 4 + 4);
      }
      return lost;
    },
    getWet: () => wet,
    ground, depth, pipes,
    volume: () => wet.reduce((sum, i) => sum + depth[i] * CELL_M2, 0),
    depthAt: (n) => sampleCubeSphere(waterSphere(), depth, n),
    cellM: CELL_M,
    kind: fluid.kind,
  };
}
