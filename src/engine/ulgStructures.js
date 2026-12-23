/**
 * Buildings as bonded blocks of a real ULG material.
 *
 * Every story is a 3x3 set of cells. Cells hang together through bonds whose
 * strength is the material's own yield and spall limit. A blast breaks bonds by
 * local pressure. What remains must then carry its own weight, and the most
 * loaded bond fails first until the frame is stable or comes down. Whatever has
 * lost its path to the ground becomes a rigid body with ULG mass properties,
 * falls under ULG gravity, and can crack again or wreck a neighbor when it hits.
 *
 * ULG's own cohesive fracture stage does this on WebGPU
 * (`schroederSolidFractureGpu.js`). This is the same cleave, relabel and split
 * sequence on the CPU, because the game must also run on WebGL-only phones.
 */
import { buildParticleRigidBodiesSpec } from "@ulg-src/runtime/sph/particleRigidDynamicsGpu.js";
import { deriveMaterialHugoniot } from "./ulgMaterialCatalog.js";
import { advanceBody } from "./ulgMotion.js";

/** Depth of the stone footing under every building. */
export const FOOTING_M = 1.9;
export const GRID = 3;
export const LAYER = GRID * GRID;
export const MAX_BODIES = 72;
// Real buildings are mostly air. These shares set mass and load-bearing area.
const SOLID_SHARE = 0.16;
const COLUMN_SHARE = 0.05;
// Load that lands on a whole wall has to pass through the thin columns.
const CONCENTRATION = SOLID_SHARE / COLUMN_SHARE;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mulQuat = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
function rotate(q, v) {
  const t = cross(q, v).map((x) => 2 * x);
  const u = cross(q, t);
  return [v[0] + q[3] * t[0] + u[0], v[1] + q[3] * t[1] + u[1], v[2] + q[3] * t[2] + u[2]];
}
const invert = (q) => [-q[0], -q[1], -q[2], q[3]];
function quatFromBasis(x, y, z) {
  const trace = x[0] + y[1] + z[2];
  let q;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  } else {
    const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
  }
  return q;
}

const TAPER = { alpine: 0.045, foundry: 0, mars: 0.03, ice: 0.09, volcanic: 0.07, lunar: 0 };
export const isRound = (b) => b.style !== "city";

/** Width of story `f` compared with the ground floor. Shared with the model. */
export function floorScale(b, f) {
  if (isRound(b)) return 1 - (TAPER[b.style] ?? 0.1) * f;
  if (b.floors >= 5 && f >= b.floors - 1) return 0.62;
  return b.floors >= 4 && f >= b.floors * 0.55 ? 0.8 : 1;
}

/** Building axes in world space. Uses the seat normal, so a tilted base counts. */
export function structureFrame(b) {
  const cached = b.frame;
  if (cached && cached.normal === b.normal && cached.base === (b.baseRadius ?? b.baseY)) return cached;
  const up = unit(b.normal || b.dir || [0, 1, 0]);
  const flat = b.topology === "terrain";
  const forward = flat ? [0, 0, 1] : unit(cross(Math.abs(up[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0], up));
  const right = flat ? [1, 0, 0] : unit(cross(up, forward));
  const frame = {
    normal: b.normal, base: b.baseRadius ?? b.baseY, right, up, forward,
    origin: flat ? [b.x, b.baseY, b.z] : unit(b.dir).map((v) => v * b.baseRadius),
    quat: quatFromBasis(right, up, forward),
  };
  Object.defineProperty(b, "frame", { value: frame, writable: true, configurable: true, enumerable: false });
  return frame;
}

export function cellBox(b, index) {
  const f = Math.floor(index / LAYER);
  const s = floorScale(b, f);
  const w = (b.width * s) / GRID;
  const d = (b.depth * s) / GRID;
  return {
    center: [((index % GRID) - 1) * w, (f + 0.5) * b.floorHeight, ((Math.floor(index / GRID) % GRID) - 1) * d],
    half: [w / 2, b.floorHeight / 2, d / 2],
  };
}

function insideRound(b, s, x, z) {
  const r = Math.min(b.width, b.depth) * 0.5 * s;
  return x * x + z * z <= r * r;
}

/** Give a building its cells and bonds. */
export function erectStructure(b) {
  const n = LAYER * b.floors;
  b.wrecked = false;
  const hide = (key, value) => Object.defineProperty(b, key, { value, writable: true, configurable: true, enumerable: false });
  hide("cells", new Uint8Array(n).fill(1));
  // Bond health toward +x, down (or the foundation), and +z.
  hide("bonds", new Float32Array(n * 3).fill(1));
  const fill = new Float32Array(n).fill(1);
  if (isRound(b)) {
    for (let i = 0; i < n; i += 1) {
      const { center, half } = cellBox(b, i);
      let hits = 0;
      for (let k = 0; k < 16; k += 1) {
        const x = center[0] + (((k % 4) + 0.5) / 2 - 1) * half[0];
        const z = center[2] + ((Math.floor(k / 4) + 0.5) / 2 - 1) * half[2];
        if (insideRound(b, floorScale(b, Math.floor(i / LAYER)), x, z)) hits += 1;
      }
      fill[i] = Math.max(0.1, hits / 16);
    }
  }
  hide("fill", fill);
  b.intactFloors = b.floors;
  return b;
}

const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
function neighbor(b, i, [dx, dy, dz]) {
  const x = (i % GRID) + dx;
  const z = (Math.floor(i / GRID) % GRID) + dz;
  const y = Math.floor(i / LAYER) + dy;
  if (x < 0 || z < 0 || y < 0 || x >= GRID || z >= GRID || y >= b.floors) return -1;
  return x + GRID * (z + GRID * y);
}
/** Bond slot between a cell and the neighbor across `face`. */
const bondSlot = (i, j, face) => {
  const axis = face[0] ? 0 : face[1] ? 1 : 2;
  const owner = axis === 1 ? Math.max(i, j) : Math.min(i, j);
  return owner * 3 + axis;
};

export function toLocal(b, pos) {
  const { origin, right, up, forward } = structureFrame(b);
  const d = [pos[0] - origin[0], pos[1] - origin[1], pos[2] - origin[2]];
  return [dot(d, right), dot(d, up), dot(d, forward)];
}
export function toWorld(b, p) {
  const { origin, right, up, forward } = structureFrame(b);
  return [0, 1, 2].map((i) => origin[i] + right[i] * p[0] + up[i] * p[1] + forward[i] * p[2]);
}

function cellAt(b, [x, y, z]) {
  const f = Math.floor(y / b.floorHeight);
  if (f < 0 || f >= b.floors) return -1;
  const s = floorScale(b, f);
  const ix = Math.floor((x / (b.width * s) + 0.5) * GRID);
  const iz = Math.floor((z / (b.depth * s) + 0.5) * GRID);
  if (ix < 0 || iz < 0 || ix >= GRID || iz >= GRID) return -1;
  if (isRound(b) && !insideRound(b, s * 1.03, x, z)) return -1;
  return ix + GRID * (iz + GRID * f);
}

/** Height of the highest standing cell over a footprint point, or 0. */
export function standingHeight(b, x, z) {
  for (let f = b.intactFloors - 1; f >= 0; f -= 1) {
    const i = cellAt(b, [x, (f + 0.5) * b.floorHeight, z]);
    if (i >= 0 && b.cells[i]) return (f + 1) * b.floorHeight;
  }
  return 0;
}

export function encodeCells(b) {
  let out = "";
  for (let i = 0; i < b.cells.length; i += 4) {
    out += (b.cells[i] | ((b.cells[i + 1] || 0) << 1) | ((b.cells[i + 2] || 0) << 2) | ((b.cells[i + 3] || 0) << 3)).toString(16);
  }
  return out;
}

export function structuralStrengths(mat) {
  const hug = deriveMaterialHugoniot(mat);
  const yieldPa = Math.max(1e6, Number(mat.yieldSigma) || 1e8);
  return {
    yieldPa,
    // Fast loads are resisted by something between yield and spall.
    dynamicPa: Math.sqrt(yieldPa * Math.max(1e6, hug.spallLimitPa)),
    spallPa: hug.spallLimitPa,
    impedance: (mat.rho0 || 3000) * hug.c0,
  };
}

/** Shock pressure that reaches a point `distanceM` from a charge. */
export function blastPressureAt(explosion, distanceM) {
  const r0 = 0.135 * Math.cbrt(Math.max(0.1, (explosion.energyJ || 1e7) * 1e-6));
  return explosion.shockPressurePa * (r0 / (r0 + distanceM)) ** 3;
}

export function createStructureSolver({
  getBuildings, getMaterial, getGM, getSurfaceGravity, planetRadiusM, sampleGround,
  spawnRubble, onSecondaryDamage = null, onDebrisHit = null,
}) {
  const bodies = [];
  let events = [];
  let sequence = 0;

  const cellMass = (b, i, mat) => {
    const { half } = cellBox(b, i);
    return (mat.rho0 || 3000) * 8 * half[0] * half[1] * half[2] * SOLID_SHARE * b.fill[i];
  };
  const speedLimit = () => 0.55 * Math.sqrt(2 * getSurfaceGravity() * planetRadiusM);

  /** Speed a blast gives a cell: product velocity spread over its own mass. */
  function blastVelocity(explosion, from, to, mat) {
    const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const dist = Math.hypot(...d);
    const reach = 0.65 * Math.cbrt(Math.max(0.1, (explosion.energyJ || 1e7) * 1e-6));
    const speed = Math.min(speedLimit(), (explosion.ejectaSpeedMS || 8) * (reach / (reach + dist)) ** 1.5 * Math.sqrt(3000 / (mat.rho0 || 3000)));
    return d.map((v) => (v / Math.max(0.2, dist)) * speed);
  }

  function makeBody({ parts, pos, quat, velocityAt, material, ...rest }) {
    const spec = buildParticleRigidBodiesSpec([{
      particles: parts.map((p) => ({
        localPos: p.center, mass: p.mass,
        radius: Math.sqrt(((p.half[0] ** 2 + p.half[1] ** 2 + p.half[2] ** 2) * 2) / 3 / 1.2),
      })),
      position: pos, quaternion: quat,
    }]).bodiesBufData;
    const mass = spec[3];
    const com = [0, 1, 2].map((a) => parts.reduce((sum, p) => sum + p.center[a] * p.mass, 0) / mass);
    const body = {
      id: `body-${sequence += 1}`, com, mass, quat: [...quat], material,
      pos: [spec[0], spec[1], spec[2]],
      principal: mulQuat(invert(quat), [spec[4], spec[5], spec[6], spec[7]]),
      moments: [spec[16], spec[17], spec[18]],
      boundM: 0, points: [], ageS: 0, restS: 0, asleep: false, hitAtS: -1, parts,
      ...rest,
    };
    // Contact points: the outermost corners in a spread of directions.
    const corners = [];
    let volume = 0;
    for (const { center, half } of parts) {
      volume += 8 * half[0] * half[1] * half[2];
      for (let k = 0; k < 8; k += 1) {
        corners.push([0, 1, 2].map((a) => center[a] - com[a] + half[a] * 0.94 * ((k >> a) & 1 ? 1 : -1)));
      }
    }
    const picked = new Set();
    for (const [x, y, z] of [[1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1]]) {
      let best = 0;
      corners.forEach((c, i) => { if (c[0] * x + c[1] * y + c[2] * z > corners[best][0] * x + corners[best][1] * y + corners[best][2] * z) best = i; });
      picked.add(best);
    }
    body.points = [...picked].map((i) => corners[i]);
    body.boundM = Math.max(...body.points.map((p) => Math.hypot(...p)));
    body.sizeM = Math.cbrt(volume) * 0.55;
    // Momentum and spin follow from the speed of every part.
    const vel = [0, 0, 0];
    const spin = [0, 0, 0];
    const samples = parts.map((p) => {
      const r = rotate(quat, p.center.map((c, a) => c - com[a]));
      return { r, m: p.mass, v: velocityAt(r.map((x, a) => x + body.pos[a]), p) };
    });
    for (const s of samples) for (let a = 0; a < 3; a += 1) vel[a] += (s.v[a] * s.m) / mass;
    for (const s of samples) {
      const l = cross(s.r, s.v.map((v, a) => (v - vel[a]) * s.m));
      for (let a = 0; a < 3; a += 1) spin[a] += l[a];
    }
    body.vel = vel;
    body.omega = applyInverseInertia(body, spin);
    capSpin(body);
    bodies.push(body);
    if (bodies.length > MAX_BODIES) {
      const drop = bodies.findIndex((x) => x.asleep);
      bodies.splice(Math.max(0, drop), 1);
    }
    return body;
  }

  function applyInverseInertia(body, l) {
    const q = mulQuat(body.quat, body.principal);
    const p = rotate(invert(q), l);
    return rotate(q, p.map((v, a) => v / Math.max(1e-3, body.moments[a])));
  }
  function capSpin(body) {
    const w = Math.hypot(...body.omega);
    if (w > 9) body.omega = body.omega.map((v) => (v * 9) / w);
  }

  /** Split cells into groups still joined by bonds. */
  function components(b, list) {
    const left = new Set(list);
    const groups = [];
    while (left.size) {
      const [first] = left;
      left.delete(first);
      const group = [first];
      for (let k = 0; k < group.length; k += 1) {
        for (const face of FACES) {
          const j = neighbor(b, group[k], face);
          if (j >= 0 && left.has(j) && b.bonds[bondSlot(group[k], j, face)] > 0) { left.delete(j); group.push(j); }
        }
      }
      groups.push(group.sort((x, y) => x - y));
    }
    return groups;
  }

  function crush(b, i, pos, vel, mat, tempK) {
    const mass = cellMass(b, i, mat);
    spawnRubble({ pos, vel, massKg: mass, spreadM: cellBox(b, i).half[1], material: mat, tempK });
    events.push({ kind: "crush", pos, sizeM: 0.7 + b.fill[i] * 0.7 });
  }

  /** Turn loose cells into bodies. `velocityAt` gives each cell its speed. */
  function release(b, cells, { velocityAt, crushed = null, shooterId, tempK }) {
    const mat = getMaterial();
    const { origin, quat } = structureFrame(b);
    const solid = [];
    for (const i of cells) {
      if (crushed?.has(i)) {
        const pos = toWorld(b, cellBox(b, i).center);
        crush(b, i, pos, velocityAt(pos), mat, tempK);
      } else solid.push(i);
    }
    for (const group of components(b, solid)) {
      makeBody({
        parts: group.map((i) => ({ ...cellBox(b, i), mass: cellMass(b, i, mat), index: i })),
        pos: origin, quat, velocityAt, material: mat, buildingId: b.id, shooterId,
      });
    }
  }

  /** Cells with no bonded path to the foundation. */
  function unsupported(b) {
    const held = new Uint8Array(b.cells.length);
    const queue = [];
    for (let i = 0; i < LAYER; i += 1) if (b.cells[i] && b.bonds[i * 3 + 1] > 0) { held[i] = 1; queue.push(i); }
    for (let k = 0; k < queue.length; k += 1) {
      for (const face of FACES) {
        const j = neighbor(b, queue[k], face);
        if (j >= 0 && b.cells[j] && !held[j] && b.bonds[bondSlot(queue[k], j, face)] > 0) { held[j] = 1; queue.push(j); }
      }
    }
    const out = [];
    for (let i = 0; i < b.cells.length; i += 1) if (b.cells[i] && !held[i]) out.push(i);
    return out;
  }

  /**
   * Beam check of each story joint: weight plus bending from off-center load and
   * the blast's push. Breaks the most stressed bond and repeats, so one lost
   * corner can bring down everything above it.
   */
  function overload(b, mat, push) {
    const { yieldPa } = structuralStrengths(mat);
    const g = getSurfaceGravity();
    for (let guard = 0; guard < LAYER * b.floors; guard += 1) {
      let worst = null;
      for (let f = 0; f < b.floors; f += 1) {
        const load = { n: 0, mx: 0, mz: 0 };
        const y = f * b.floorHeight;
        for (let i = f * LAYER; i < b.cells.length; i += 1) {
          if (!b.cells[i]) continue;
          const { center } = cellBox(b, i);
          const m = cellMass(b, i, mat);
          const v = push ? push(i) : [0, 0, 0];
          const tau = 0.05 * b.floors;
          load.n += m * g;
          load.mx += m * g * center[0] + (m * v[0] * (center[1] - y)) / tau;
          load.mz += m * g * center[2] + (m * v[2] * (center[1] - y)) / tau;
        }
        if (!load.n) continue;
        const joints = [];
        let area = 0;
        let cx = 0;
        let cz = 0;
        for (let k = 0; k < LAYER; k += 1) {
          const i = f * LAYER + k;
          const h = b.cells[i] && (f === 0 || b.cells[i - LAYER]) ? b.bonds[i * 3 + 1] : 0;
          if (h <= 0) continue;
          const { center, half } = cellBox(b, i);
          const a = 4 * half[0] * half[2] * COLUMN_SHARE * b.fill[i] * h;
          joints.push({ i, a, x: center[0], z: center[2], half });
          area += a; cx += a * center[0]; cz += a * center[2];
        }
        if (!area) continue;
        cx /= area; cz /= area;
        let ix = 0;
        let iz = 0;
        for (const j of joints) {
          ix += j.a * ((j.x - cx) ** 2 + j.half[0] ** 2 / 3);
          iz += j.a * ((j.z - cz) ** 2 + j.half[2] ** 2 / 3);
        }
        const mx = load.mx - load.n * cx;
        const mz = load.mz - load.n * cz;
        for (const j of joints) {
          const s = load.n / area
            + (Math.abs(mx) * (Math.abs(j.x - cx) + j.half[0])) / ix
            + (Math.abs(mz) * (Math.abs(j.z - cz) + j.half[2])) / iz;
          if (s > yieldPa && (!worst || s > worst.s)) worst = { s, i: j.i };
        }
      }
      if (!worst) return;
      b.bonds[worst.i * 3 + 1] = 0;
      // A failed column also tears its story apart sideways.
      for (const face of FACES) {
        const j = face[1] ? -1 : neighbor(b, worst.i, face);
        if (j >= 0) b.bonds[bondSlot(worst.i, j, face)] *= 0.45;
      }
      for (const i of unsupported(b)) b.cells[i] = 2;
      let fell = false;
      for (let i = 0; i < b.cells.length; i += 1) if (b.cells[i] === 2) { b.cells[i] = 0; pending.push(i); fell = true; }
      if (fell) push = null;
    }
  }
  let pending = [];

  /** Recheck support after bonds changed, then drop what is loose. */
  function settle(b, { velocityAt, crushed = null, push = null, shooterId, tempK }) {
    const mat = getMaterial();
    pending = [];
    for (const i of unsupported(b)) { b.cells[i] = 0; pending.push(i); }
    overload(b, mat, push);
    const loose = pending;
    pending = [];
    if (!loose.length) return 0;
    release(b, loose, { velocityAt, crushed, shooterId, tempK });
    refreshFloors(b);
    return loose.length;
  }

  function refreshFloors(b) {
    let top = 0;
    for (let i = 0; i < b.cells.length; i += 1) if (b.cells[i]) top = Math.floor(i / LAYER) + 1;
    b.intactFloors = top;
  }

  /** Break bonds near `local` by pressure `at(distance)`. */
  function cleave(b, cells, local, at, mat) {
    const { dynamicPa } = structuralStrengths(mat);
    for (const i of cells) {
      const { center } = cellBox(b, i);
      for (const face of FACES) {
        const j = neighbor(b, i, face);
        const base = j < 0 && face[1] === -1 && i < LAYER;
        if (j < 0 && !base) continue;
        if (j >= 0 && j < i && cells.includes(j)) continue;
        const slot = base ? i * 3 + 1 : bondSlot(i, j, face);
        if (b.bonds[slot] <= 0) continue;
        const { half } = cellBox(b, i);
        const mid = [0, 1, 2].map((a) => center[a] + face[a] * half[a] - local[a]);
        const stress = at(Math.hypot(...mid)) / dynamicPa;
        // Loads under the limit still leave cracks, so repeated hits add up.
        b.bonds[slot] = stress >= b.bonds[slot] ? 0 : Math.max(0, b.bonds[slot] - 0.5 * stress * stress);
      }
    }
  }

  function standing(b) {
    const out = [];
    for (let i = 0; i < b.cells.length; i += 1) if (b.cells[i]) out.push(i);
    return out;
  }

  /** Blast one building. Returns null when nothing came loose. */
  function blastBuilding(b, pos, explosion, shooterId) {
    const mat = getMaterial();
    const local = toLocal(b, pos);
    const cells = standing(b);
    const { spallPa, dynamicPa } = structuralStrengths(mat);
    cleave(b, cells, local, (r) => CONCENTRATION * blastPressureAt(explosion, r), mat);
    const crushed = new Set();
    for (const i of cells) {
      const { center } = cellBox(b, i);
      const p = blastPressureAt(explosion, Math.hypot(...center.map((c, a) => c - local[a])));
      if (p > 2.2 * Math.max(spallPa, dynamicPa)) {
        crushed.add(i);
        for (const face of FACES) {
          const j = neighbor(b, i, face);
          if (j >= 0) b.bonds[bondSlot(i, j, face)] = 0;
        }
        if (i < LAYER) b.bonds[i * 3 + 1] = 0;
      }
    }
    const { right, forward } = structureFrame(b);
    const push = (i) => {
      const v = blastVelocity(explosion, pos, toWorld(b, cellBox(b, i).center), mat);
      return [dot(v, right), 0, dot(v, forward)];
    };
    const lost = settle(b, {
      crushed, push, shooterId, tempK: Math.min(2600, (explosion.peakTempK || 900) * 0.6),
      velocityAt: (p) => blastVelocity(explosion, pos, p, mat),
    });
    return lost ? { lost, pressurePa: blastPressureAt(explosion, Math.max(0, Math.hypot(...local) - b.width)) } : null;
  }

  /**
   * Cut the footings that hang over open air. `groundRadiusAt` gives the crust
   * height below a world point. Whatever that leaves unsupported comes down.
   */
  function undermine(b, groundRadiusAt, shooterId) {
    let cut = false;
    for (let i = 0; i < LAYER; i += 1) {
      if (!b.cells[i] || b.bonds[i * 3 + 1] <= 0) continue;
      const { center, half } = cellBox(b, i);
      const foot = toWorld(b, [center[0], center[1] - half[1] - FOOTING_M, center[2]]);
      if (groundRadiusAt(foot) >= Math.hypot(...foot)) continue;
      b.bonds[i * 3 + 1] = 0;
      cut = true;
    }
    return cut ? settle(b, { shooterId, velocityAt: () => [0, 0, 0] }) : 0;
  }

  /** Remove cells another peer already lost. Damage only ever adds up. */
  function applyCells(b, code) {
    const lost = [];
    for (let i = 0; i < b.cells.length; i += 1) {
      const bit = (parseInt(code[i >> 2] || "0", 16) >> (i & 3)) & 1;
      if (b.cells[i] && !bit) { b.cells[i] = 0; lost.push(i); }
    }
    if (lost.length) {
      for (const i of lost) for (const face of FACES) {
        const j = neighbor(b, i, face);
        if (j >= 0 && b.cells[j]) b.bonds[bondSlot(i, j, face)] = 0;
      }
      refreshFloors(b);
    }
    return lost;
  }

  function splitBody(body, point, stressPa) {
    const b = getBuildings().find((x) => x.id === body.buildingId);
    if (!b || body.parts.length < 1) return false;
    const { dynamicPa } = structuralStrengths(body.material);
    const cells = body.parts.map((p) => p.index);
    const local = rotate(invert(body.quat), point.map((v, a) => v - body.pos[a])).map((v, a) => v + body.com[a]);
    const velocityAt = (p) => {
      const r = p.map((v, a) => v - body.pos[a]);
      return cross(body.omega, r).map((v, a) => v + body.vel[a]);
    };
    const anchor = rotate(body.quat, body.com).map((v, a) => body.pos[a] - v);
    if (cells.length === 1) {
      if (stressPa < dynamicPa * 1.7) return false;
      crush(b, cells[0], [...body.pos], body.vel.map((v) => v * 0.35), body.material, 0);
      bodies.splice(bodies.indexOf(body), 1);
      return true;
    }
    cleave(b, cells, local, (r) => stressPa * Math.exp(-r / 1.3), body.material);
    const groups = components(b, cells);
    if (groups.length < 2) return false;
    bodies.splice(bodies.indexOf(body), 1);
    for (const group of groups) {
      const made = makeBody({
        parts: body.parts.filter((p) => group.includes(p.index)), pos: anchor, quat: body.quat, velocityAt,
        material: body.material, buildingId: body.buildingId, shooterId: body.shooterId,
      });
      made.ageS = body.ageS;
      made.hitAtS = body.ageS;
    }
    events.push({ kind: "crack", pos: point, sizeM: 0.6 });
    return true;
  }

  function buildingContact(b, x) {
    const p = toLocal(b, x);
    const i = cellAt(b, p);
    if (i < 0 || !b.cells[i]) return null;
    const { center, half } = cellBox(b, i);
    let best = null;
    for (const face of FACES) {
      const j = neighbor(b, i, face);
      if ((j >= 0 && b.cells[j]) || (j < 0 && face[1] === -1)) continue;
      const depth = half[0] * Math.abs(face[0]) + half[1] * Math.abs(face[1]) + half[2] * Math.abs(face[2])
        - (p[0] - center[0]) * face[0] - (p[1] - center[1]) * face[1] - (p[2] - center[2]) * face[2];
      if (!best || depth < best.depth) best = { depth, face };
    }
    if (!best || best.depth < 0.04) return null;
    const { right, up, forward } = structureFrame(b);
    const n = [0, 1, 2].map((a) => right[a] * best.face[0] + up[a] * best.face[1] + forward[a] * best.face[2]);
    return { depth: best.depth, normal: n, building: b, local: p };
  }

  function collide(body, r, contact) {
    const { normal: n } = contact;
    const v = cross(body.omega, r).map((w, a) => w + body.vel[a]);
    const vn = dot(v, n);
    if (vn >= 0) return 0;
    const effective = (dir) => 1 / body.mass + dot(cross(applyInverseInertia(body, cross(r, dir)), r), dir);
    const jn = (-(vn < -2 ? 1.12 : 1) * vn) / effective(n);
    const slip = v.map((x, a) => x - vn * n[a]);
    const speed = Math.hypot(...slip);
    const impulse = n.map((x) => x * jn);
    if (speed > 1e-3) {
      const t = slip.map((x) => -x / speed);
      const jt = Math.min(0.65 * jn, speed / effective(t));
      for (let a = 0; a < 3; a += 1) impulse[a] += t[a] * jt;
    }
    for (let a = 0; a < 3; a += 1) body.vel[a] += impulse[a] / body.mass;
    const dw = applyInverseInertia(body, cross(r, impulse));
    for (let a = 0; a < 3; a += 1) body.omega[a] += dw[a];
    return -vn;
  }

  function stepBody(body, dt, players) {
    body.ageS += dt;
    advanceBody(body.pos, body.vel, dt, getGM());
    const w = body.omega;
    const spin = mulQuat([w[0], w[1], w[2], 0], body.quat);
    body.quat = body.quat.map((q, a) => q + 0.5 * dt * spin[a]);
    const ql = Math.hypot(...body.quat);
    body.quat = body.quat.map((q) => q / ql);

    const near = getBuildings().filter((b) => {
      if (!b.intactFloors) return false;
      const { origin } = structureFrame(b);
      return Math.hypot(...origin.map((o, a) => o - body.pos[a])) < body.boundM + b.floors * b.floorHeight + b.width;
    });
    let push = null;
    let hardest = null;
    let touching = 0;
    if (body.leaning) { touching = 1; body.leaning = false; }
    const low = Math.hypot(...body.pos) - body.boundM < sampleGround(body.pos) + 2;
    for (const point of body.points) {
      const r = rotate(body.quat, point);
      const x = r.map((v, a) => v + body.pos[a]);
      const found = [];
      if (low) {
        const h = Math.hypot(...x);
        const depth = sampleGround(x) - h;
        if (depth > 0) found.push({ depth, normal: x.map((v) => v / h) });
      }
      for (const b of near) {
        const c = buildingContact(b, x);
        if (c) found.push(c);
      }
      for (const c of found) {
        touching += 1;
        const speed = collide(body, r, c);
        if (!push || c.depth > push.depth) push = c;
        if (speed > 1.5 && (!hardest || speed > hardest.speed)) hardest = { speed, x, c };
      }
    }
    if (push) {
      const fix = Math.min(0.25, push.depth * 0.45);
      for (let a = 0; a < 3; a += 1) body.pos[a] += push.normal[a] * fix;
      const grip = Math.exp(-1.8 * dt);
      for (let a = 0; a < 3; a += 1) { body.vel[a] *= grip; body.omega[a] *= Math.exp(-3.2 * dt); }
    }
    capSpin(body);

    for (const player of players) {
      if (!player?.position || player.alive === false || body.ageS - body.hitAtS < 0.6) continue;
      const d = player.position.map((v, a) => v - body.pos[a]);
      const speed = Math.hypot(...body.vel);
      if (speed > 3 && Math.hypot(...d) < body.sizeM + 1.35) {
        body.hitAtS = body.ageS;
        const momentum = body.mass * speed;
        body.vel = body.vel.map((v) => v * 0.45);
        onDebrisHit?.({ id: player.id, shooterId: body.shooterId, momentum, dir: unit(d), speed });
      }
    }

    if (hardest && body.buildingId) {
      const { impedance, dynamicPa } = structuralStrengths(body.material);
      // Acoustic impact stress: density x sound speed x closing speed.
      const stress = CONCENTRATION * impedance * hardest.speed;
      const other = hardest.c.building;
      if (other && stress * 0.5 > dynamicPa && body.mass > 200) {
        const mat = getMaterial();
        const speed = body.vel.map((v) => v * 0.6);
        cleave(other, standing(other), hardest.c.local, (d) => stress * 0.5 * Math.exp(-d / 1.1), mat);
        if (settle(other, { velocityAt: () => speed, shooterId: body.shooterId })) onSecondaryDamage?.(other, body.shooterId);
      }
      if (stress > dynamicPa * 0.8 && splitBody(body, hardest.x, stress)) return;
      if (stress > dynamicPa * 0.4) events.push({ kind: "thud", pos: hardest.x, sizeM: body.sizeM });
    }
    // Old piles are allowed to come to rest a little sooner.
    const still = body.ageS > 5 ? 1.6 : 0.5;
    if (touching && Math.hypot(...body.vel) < still && Math.hypot(...body.omega) < still) {
      body.restS += dt;
      if (body.restS > 0.45) { body.asleep = true; body.vel = [0, 0, 0]; body.omega = [0, 0, 0]; }
    } else body.restS = 0;
  }

  function separate(a, b) {
    if (a.asleep && b.asleep) return;
    const d = b.pos.map((v, k) => v - a.pos[k]);
    const dist = Math.hypot(...d);
    const gap = dist - a.sizeM - b.sizeM;
    // Pieces of one collapse start side by side, so let them part first.
    if (gap >= 0 || dist < 1e-3 || a.ageS < 0.35 || b.ageS < 0.35) return;
    a.leaning = true;
    b.leaning = true;
    const n = d.map((v) => v / dist);
    const vn = dot(b.vel.map((v, k) => v - a.vel[k]), n);
    const total = a.mass + b.mass;
    const j = vn < 0 ? (-vn * a.mass * b.mass) / total : 0;
    const fix = Math.min(0.08, -gap * 0.2);
    for (let k = 0; k < 3; k += 1) {
      a.vel[k] -= (n[k] * j) / a.mass; b.vel[k] += (n[k] * j) / b.mass;
      if (!a.asleep) a.pos[k] -= (n[k] * fix * b.mass) / total;
      if (!b.asleep) b.pos[k] += (n[k] * fix * a.mass) / total;
    }
    if (vn < -1.5) for (const x of [a, b]) { x.asleep = false; x.restS = 0; }
    else for (const x of [a, b]) if (x.asleep) x.vel = [0, 0, 0];
  }

  return {
    getBodies: () => bodies,
    /** Impact dust and cracks since the last call. */
    takeEvents() { const out = events; events = []; return out; },
    blastBuilding,
    applyCells,
    undermine,
    release,
    refreshFloors,
    addWreck: (spec) => makeBody({ ...spec, material: spec.material || getMaterial() }),
    /** Push, wake and crack loose pieces near a blast. */
    blastBodies(pos, explosion, radiusM) {
      for (const body of [...bodies]) {
        const dist = Math.hypot(...body.pos.map((v, a) => v - pos[a]));
        if (dist > radiusM + body.boundM) continue;
        body.asleep = false;
        body.restS = 0;
        const kick = blastVelocity(explosion, pos, body.pos, body.material);
        const limit = speedLimit();
        for (let a = 0; a < 3; a += 1) body.vel[a] += kick[a];
        const v = Math.hypot(...body.vel);
        if (v > limit) body.vel = body.vel.map((x) => (x * limit) / v);
        const torque = cross(kick, unit(body.pos)).map((x) => -x * 0.25);
        for (let a = 0; a < 3; a += 1) body.omega[a] += torque[a];
        if (body.buildingId) splitBody(body, pos, blastPressureAt(explosion, Math.max(0, dist - body.sizeM)));
      }
    },
    wakeNear(pos, radiusM) {
      for (const body of bodies) if (body.asleep && Math.hypot(...body.pos.map((v, a) => v - pos[a])) < radiusM) { body.asleep = false; body.restS = 0; }
    },
    step(dt, players = []) {
      for (const body of [...bodies]) if (!body.asleep && bodies.includes(body)) stepBody(body, dt, players);
      for (let i = 0; i < bodies.length; i += 1) for (let j = i + 1; j < bodies.length; j += 1) separate(bodies[i], bodies[j]);
      for (let i = bodies.length - 1; i >= 0; i -= 1) {
        const r = Math.hypot(...bodies[i].pos);
        if (r > planetRadiusM * 4 || !Number.isFinite(r)) bodies.splice(i, 1);
      }
    },
    /** True while a collapse is still worth waiting for. */
    isMoving: () => bodies.some((x) => !x.asleep && x.ageS < 5 && Math.hypot(...x.vel) > 1),
    hitTest(pos) {
      for (const b of getBuildings()) {
        if (!b.intactFloors) continue;
        const i = cellAt(b, toLocal(b, pos));
        if (i >= 0 && b.cells[i]) return b;
      }
      return null;
    },
    clear() { bodies.length = 0; events = []; },
    blastVelocity,
  };
}
