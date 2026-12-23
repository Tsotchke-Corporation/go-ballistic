/**
 * ULG 2.0 Dual-Topology Multi-World Artillery Physics Engine
 *
 * Supports BOTH:
 *  - `topology: "sphere"` — 360° Orbital Spherical Planets (R = 20 m)
 *  - `topology: "terrain"` — Worms-3D Style Destructible Cities, Alpine Islands & Orbital Foundries (92m x 92m)
 *
 * Built directly on pinned `ulg2` branch modules:
 *  - `@ulg-core/pkg/operators.js` (`createContinuumOperator`, `eshkolIsoPressure`,
 *    `stefanTemperature`, `stefanMeltFraction`, `ULG_ABI_VERSION`, `ULG_ABI_FINGERPRINT`)
 *  - `@ulg-core/runtime/dbspLawDag.js` (incremental Z-set active sector tracking)
 *  - `@ulg-core/operators/mpmFullSf64Gpu.js` (`splitF64ToDs` double-single coordinates)
 *  - `@ulg-src/runtime/astrophysics/surfaceCraterTileStore.js` (`normalizeCraterStamp`, `buildCraterTileKey`)
 *  - `@ulg-view/renderContract.js` (`createViewFrameDescriptor`, `validateViewFrameDescriptor`, `ULG_PHASE_CODES`)
 *
 * Implements full classic Scorched Earth v1.50 weapon & accessory mechanics:
 *  - 16 weapons (Baby Missile, Missile, Baby Nuke, Nuke, MIRV, Death's Head,
 *    Funky Bomb, Leapfrog, Roller, Heavy Roller, Napalm, Hot Napalm, Laser,
 *    Digger, Dirt Ball, Riot Blast)
 *  - 3D dynamic Wind, Destructible multi-story 3D buildings, Mag Deflector shell
 *    repulsion, Heat Guidance homing, Shield absorption, Falling Tanks & Parachutes!
 */

import { createStructureSolver, encodeCells, erectStructure, standingHeight, toWorld } from "./ulgStructures.js";
import {
  DEFAULT_IRON_ROW,
  ULG_ABI_FINGERPRINT,
  ULG_ABI_VERSION,
  createContinuumOperator,
} from "@ulg-core/pkg/operators.js";
import {
  zsetAdd,
  zsetDiff,
  zsetEmpty,
  zsetEntries,
  zsetFromWeighted,
  zsetSize,
} from "@ulg-core/runtime/dbspLawDag.js";
import { advanceBody, PHYSICS_DT } from "./ulgMotion.js";
import {
  deriveUlgCraterDynamics,
  evaluateCraterProfile,
  evaluateUlgCraterFormation,
} from "./ulgCraterDynamics.js";
import { splitF64ToDs } from "@ulg-core/operators/mpmFullSf64Gpu.js";
import {
  buildCraterTileKey,
  normalizeCraterStamp,
} from "@ulg-src/runtime/astrophysics/surfaceCraterTileStore.js";
import {
  ULG_PHASE_CODES,
  createStandardOpticalDescriptors,
  createViewFrameDescriptor,
  validateViewFrameDescriptor,
} from "@ulg-view/renderContract.js";
import {
  PLANET_PRESETS,
  deriveMaterialHugoniot,
  getFallbackMaterialRow,
  getPlanetPreset,
  getWeaponSpec,
  getWeaponWarheadSymbol,
} from "./ulgMaterialCatalog.js";
import {
  MAX_MPM_PARTICLES,
  computeUlgThermalColorHex,
  createUlgMpmBlastEngine,
  evaluateUlgTankShockImpulse,
  solveUlgExplosionMechanics,
  solveUlgLaserAblation,
} from "./ulgMpmBlastEngine.js";

export const PLANET_RADIUS_M = 20.0;
export const TERRAIN_HALF_SPAN_M = 46.0;
export const TANK_RADIUS_M = 1.15;
export const TARGET_RADIUS_M = 1.25;
export const FUEL_POD_RADIUS_M = 0.85;
export const BASE_SURFACE_GRAVITY = 12.0;
export const MAX_ACTIVE_CRATERS = 220;
export const MAX_EJECTA_PARTICLES = MAX_MPM_PARTICLES;
export const MAX_PROJECTILES = 96;
export const MAX_NAPALM_POOLS = 80;

export const ULG_OBLITERATE_SCHEMA = "ulg2.go-ballistic.multiworld-physics.v2";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function len3(x, y, z) {
  return Math.hypot(x, y, z);
}

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Deterministic Mulberry32 PRNG */
export function createSeededRng(seed = 20261222) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth deterministic 2D value noise for Worms-3D terrain heightfields */
function hash2i(ix, iz, seed) {
  let n = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise2D(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2i(ix, iz, seed);
  const b = hash2i(ix + 1, iz, seed);
  const c = hash2i(ix, iz + 1, seed);
  const d = hash2i(ix + 1, iz + 1, seed);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm2D(x, z, seed, octaves = 4) {
  let total = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    total += smoothNoise2D(x * freq, z * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return total / Math.max(1e-6, norm);
}

/** Smooth deterministic 3D value noise for seamless 360° spherical planet relief */
function hash3i(ix, iy, iz, seed) {
  let n =
    (Math.imul(ix, 374761393) +
      Math.imul(iy, 668265263) +
      Math.imul(iz, 2147483647) +
      Math.imul(seed, 1442695041)) |
    0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise3D(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3i(ix, iy, iz, seed);
  const n100 = hash3i(ix + 1, iy, iz, seed);
  const n010 = hash3i(ix, iy + 1, iz, seed);
  const n110 = hash3i(ix + 1, iy + 1, iz, seed);
  const n001 = hash3i(ix, iy, iz + 1, seed);
  const n101 = hash3i(ix + 1, iy, iz + 1, seed);
  const n011 = hash3i(ix, iy + 1, iz + 1, seed);
  const n111 = hash3i(ix + 1, iy + 1, iz + 1, seed);

  const x00 = n000 * (1 - ux) + n100 * ux;
  const x10 = n010 * (1 - ux) + n110 * ux;
  const x01 = n001 * (1 - ux) + n101 * ux;
  const x11 = n011 * (1 - ux) + n111 * ux;

  const y0 = x00 * (1 - uy) + x10 * uy;
  const y1 = x01 * (1 - uy) + x11 * uy;
  return y0 * (1 - uz) + y1 * uz;
}

function fbm3D(x, y, z, seed, octaves = 3) {
  let total = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    total += smoothNoise3D(x * freq, y * freq, z * freq, seed + i * 131) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return total / Math.max(1e-6, norm);
}

/**
 * Compute seamless 360° miniature-globe base crust radius at unit direction `dir`.
 * Gives each of the 8 tiny planets distinct continents, mountain ridges, stepped
 * steel decks, canyons, or ocean/slag basins around `PLANET_RADIUS_M = 20.0`.
 */
export function sampleBaseSphereRadius(dir, biome = "city", seed = 20261222) {
  const n = normalize3(dir);
  const nx = n[0];
  const ny = n[1];
  const nz = n[2];

  if (biome === "city") {
    // Urban cyber-continents separated by twilight harbor bays (~72% dry land)
    const cont = fbm3D(nx * 1.9 + 3.1, ny * 1.9 - 1.7, nz * 1.9 + 2.4, seed, 3);
    if (cont < 0.42) {
      const depth = (0.42 - cont) / 0.42;
      return PLANET_RADIUS_M - 0.72 - depth * 1.05;
    }
    const land = (cont - 0.42) / 0.58;
    const terraced = Math.round(land * 4) / 4;
    return PLANET_RADIUS_M + 0.08 + terraced * 0.95 + land * 0.35;
  }

  if (biome === "alpine") {
    // Dramatic 360° snow-capped alpine peaks, rolling highland ridges & fjord seas
    const cont = fbm3D(nx * 1.75 - 2.3, ny * 1.75 + 4.1, nz * 1.75 - 1.2, seed, 3);
    if (cont < 0.4) {
      const depth = (0.4 - cont) / 0.4;
      return PLANET_RADIUS_M - 0.65 - depth * 1.15;
    }
    const ridgeRaw = 1.0 - Math.abs(fbm3D(nx * 3.1 + 5.2, ny * 3.1 - 3.8, nz * 3.1 + 1.9, seed + 55, 3) * 2 - 1);
    const peaks = Math.pow(clamp(ridgeRaw, 0, 1), 1.65) * 2.45;
    const land = (cont - 0.4) / 0.6;
    return PLANET_RADIUS_M - 0.1 + land * 0.85 + peaks;
  }

  if (biome === "foundry") {
    // Stepped armored steel foundry plates suspended over glowing molten-slag trenches
    const plate = fbm3D(nx * 2.1 + 1.4, ny * 2.1 + 2.8, nz * 2.1 - 3.3, seed, 3);
    if (plate < 0.41) {
      const depth = (0.41 - plate) / 0.41;
      return PLANET_RADIUS_M - 0.68 - depth * 0.95;
    }
    const tier = Math.round(((plate - 0.41) / 0.59) * 4) / 4;
    return PLANET_RADIUS_M + 0.05 + tier * 1.35;
  }

  if (biome === "mars") {
    // Martian mesas & deep Valles canyon rifts
    const mesa = fbm3D(nx * 2.2 - 4.0, ny * 2.2 + 1.5, nz * 2.2 + 3.7, seed, 3);
    const canyon = Math.abs(fbm3D(nx * 2.8 + 2.0, ny * 2.8 - 2.0, nz * 2.8, seed + 71, 2) * 2 - 1);
    const rift = canyon < 0.18 ? -((0.18 - canyon) / 0.18) * 1.25 : 0;
    return PLANET_RADIUS_M - 0.45 + mesa * 1.65 + rift;
  }

  if (biome === "ice") {
    // Fractured Europa ice plates with pressure ridges above subsurface cryo-sea
    const plate = fbm3D(nx * 2.3 + 6.1, ny * 2.3 - 4.4, nz * 2.3 + 1.3, seed, 3);
    const ridge = 1.0 - Math.abs(fbm3D(nx * 3.6 - 1.1, ny * 3.6 + 2.2, nz * 3.6 - 2.9, seed + 89, 2) * 2 - 1);
    return PLANET_RADIUS_M - 0.55 + plate * 1.15 + Math.pow(ridge, 2.2) * 0.65;
  }

  if (biome === "volcanic") {
    // Basalt volcanic calderas with glowing magma basins
    const raw = fbm3D(nx * 2.25 + 2.7, ny * 2.25 - 3.1, nz * 2.25 + 5.0, seed, 3);
    if (raw < 0.39) {
      const depth = (0.39 - raw) / 0.39;
      return PLANET_RADIUS_M - 0.72 - depth * 0.9;
    }
    const peak = Math.pow((raw - 0.39) / 0.61, 1.2) * 1.85;
    return PLANET_RADIUS_M - 0.08 + peak;
  }

  if (biome === "lunar") {
    // Rolling ancient lunar highlands & soft mare basins
    const mare = fbm3D(nx * 1.85 - 1.5, ny * 1.85 + 3.2, nz * 1.85 - 2.6, seed, 3);
    return PLANET_RADIUS_M - 0.6 + mare * 1.4;
  }

  // Default / Obsidian Iron: faceted dark gunmetal tectonic ridges
  const tech = fbm3D(nx * 2.3 + 1.1, ny * 2.3 - 2.2, nz * 2.3 + 3.3, seed, 3);
  return PLANET_RADIUS_M - 0.55 + tech * 1.45;
}

/** Map a 3D point or unit direction to one of 8 canonical sector IDs (`sector:0..7`) */
export function directionToSectorId(vec) {
  const bx = (vec[0] || 0) >= 0 ? 1 : 0;
  const by = (vec[1] || 0) >= 0 ? 2 : 0;
  const bz = (vec[2] || 0) >= 0 ? 4 : 0;
  return `sector:${bx | by | bz}`;
}

/** Well-spaced Fibonacci sphere spawn unit vectors for up to 16 peers */
export function getFibonacciSpawnDirection(slotIndex = 0, totalSlots = 8) {
  const n = Math.max(2, Math.trunc(totalSlots));
  const i = ((Math.trunc(slotIndex) % n) + n) % n;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const y = 1 - ((i + 0.5) / n) * 2;
  const r = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = goldenAngle * i;
  return normalize3([Math.cos(theta) * r, y, Math.sin(theta) * r]);
}

/** Well-spaced ring + hilltop spawn coordinates for terrain/city worlds */
export function getTerrainSpawnXZ(slotIndex = 0, totalSlots = 8, seed = 20261222) {
  const n = Math.max(2, Math.trunc(totalSlots));
  const i = ((Math.trunc(slotIndex) % n) + n) % n;
  const phase = ((seed >>> 0) % 360) * (Math.PI / 180);
  const angle = phase + (i / n) * Math.PI * 2;
  const radius = 16 + (i % 2) * 11;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

/**
 * Compute launch unit direction vector for BOTH `sphere` and `terrain` worlds.
 */
export function computeLaunchDirection(
  position,
  angleDeg,
  headingDeg,
  basis = null,
  topology = "sphere",
) {
  const angleRad = (clamp(angleDeg, 0, 90) * Math.PI) / 180;
  const headingRad = (((headingDeg % 360) + 360) % 360) * (Math.PI / 180);

  const normal = topology === "terrain" ? [0, 1, 0] : normalize3(position);
  let north;
  let east;
  if (basis && Array.isArray(basis.up) && Array.isArray(basis.right)) {
    north = normalize3(basis.up);
    east = normalize3(basis.right);
  } else if (topology === "terrain") {
    north = [0, 0, -1];
    east = [1, 0, 0];
  } else {
    const ref = Math.abs(normal[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
    const proj = [
      ref[0] - normal[0] * dot3(ref, normal),
      ref[1] - normal[1] * dot3(ref, normal),
      ref[2] - normal[2] * dot3(ref, normal),
    ];
    north = normalize3(proj);
    east = normalize3(cross3(north, normal));
  }

  const sinA = Math.sin(angleRad);
  const cosA = Math.cos(angleRad);
  const cosH = Math.cos(headingRad);
  const sinH = Math.sin(headingRad);

  return normalize3([
    normal[0] * sinA + north[0] * (cosA * cosH) + east[0] * (cosA * sinH),
    normal[1] * sinA + north[1] * (cosA * cosH) + east[1] * (cosA * sinH),
    normal[2] * sinA + north[2] * (cosA * cosH) + east[2] * (cosA * sinH),
  ]);
}

/**
 * Muzzle speed calibrated to both sphere orbital velocity and 92m terrain span.
 */
export function computeMuzzleSpeedMS(
  velocityPct = 50,
  surfaceGravity = BASE_SURFACE_GRAVITY,
  topology = "sphere",
) {
  const g = Math.max(1.0, Number(surfaceGravity) || BASE_SURFACE_GRAVITY);
  const frac = clamp(Number(velocityPct) || 50, 5, 100) / 100;
  if (topology === "terrain") {
    // At g=12, v=34 m/s reaches ~96 m range (across the full 92m city/island)
    const vSpan = Math.sqrt(g * 92);
    return vSpan * (0.22 + frac * 0.92);
  }
  const vCirc = Math.sqrt(g * PLANET_RADIUS_M);
  return vCirc * (0.28 + frac * 0.96);
}

/**
 * Compute first-principles physical crater, Rankine-Hugoniot shock, Helmholtz EOS,
 * Eshkol Kirchhoff pressure, and Stefan thermal/melt state from ULG 2.0 material rows.
 * Preserves signed `depthM < 0` for Dirt Ball terrain-adding mounds!
 */
export function computeUlgCraterMechanics(
  weaponSpec,
  materialRow,
  ambientTempK = 295,
  extraOpts = {},
) {
  return solveUlgExplosionMechanics({
    weaponSpec,
    crustMaterial: materialRow || DEFAULT_IRON_ROW,
    ambientTempK,
    ...extraOpts,
  });
}

/**
 * Compute base procedural elevation for Worms-3D terrain/city worlds at `(x, z)`.
 */
export function sampleBaseTerrainHeight(x, z, biome = "city", seed = 20261222) {
  const r = Math.hypot(x, z);
  const edgeFade = clamp(1.0 - Math.pow(r / (TERRAIN_HALF_SPAN_M * 0.94), 3.6), 0, 1);
  const seaFloor = -6.5;

  if (biome === "city") {
    // Urban harbor island with elevated terraces, central civic hill & clean seawall drop-off
    const plateau = edgeFade > 0.12 ? 2.4 + Math.min(1, (edgeFade - 0.12) * 3.0) * 1.4 : 0;
    const hill = fbm2D(x * 0.032 + 10, z * 0.032 - 5, seed, 3) * 5.2 * edgeFade;
    const roadX = Math.abs(((x % 14) + 21) % 14 - 7) < 1.8;
    const roadZ = Math.abs(((z % 14) + 21) % 14 - 7) < 1.8;
    const roadFlatten = roadX || roadZ ? 0.52 : 1.0;
    return seaFloor + (plateau + hill * roadFlatten + 4.5) * clamp(edgeFade * 1.4, 0, 1);
  }

  if (biome === "foundry") {
    // Stepped metallic industrial terraces over molten slag sea
    const n = fbm2D(x * 0.045 + 3, z * 0.045 + 7, seed, 3);
    const stepped = Math.round(n * 5) / 5;
    const centerDeck = r < 14 ? 4.2 : 0;
    return seaFloor + (4.8 + stepped * 9.5 + centerDeck * 0.4) * clamp(edgeFade * 1.35, 0, 1);
  }

  // Alpine Citadel (Worms-3D dramatic peaks, valleys, cliffs & fjord island)
  const ridges = 1.0 - Math.abs(fbm2D(x * 0.04 + 4, z * 0.04 - 8, seed, 4) * 2 - 1);
  const peaks = Math.pow(ridges, 1.5) * 18.5;
  const rolling = fbm2D(x * 0.022 - 12, z * 0.022 + 15, seed + 55, 3) * 7.0;
  return seaFloor + (3.8 + peaks + rolling) * clamp(edgeFade * 1.32, 0, 1);
}

/**
 * Apply blast damage through an active Scorched Earth Shield before hull HP.
 */
export function applyDamageWithShield(target, rawDamage) {
  const dmg = Math.max(0, Math.round(Number(rawDamage) || 0));
  const curShield = Math.max(0, Number(target?.shieldHp) || 0);
  if (curShield > 0 && dmg > 0) {
    const absorbed = Math.min(curShield, dmg);
    const remainingShield = curShield - absorbed;
    const hullDamage = dmg - absorbed;
    return {
      absorbed,
      hullDamage,
      remainingShield,
      shieldBroken: remainingShield <= 0,
    };
  }
  return {
    absorbed: 0,
    hullDamage: dmg,
    remainingShield: 0,
    shieldBroken: false,
  };
}

/**
 * Create a ULG 2.0 Dual-Topology Multi-World Artillery Simulation Engine.
 */
export function createUlgPlanetaryEngine({
  planetId = "metro-city",
  materialProfile = null,
  seed = 20261222,
  mode = "pvp",
  targetCount = 6,
  roomId = "local",
  onImpact = null,
  onTargetDestroyed = null,
  onFuelPodCollected = null,
  onBuildingDamaged = null,
  onBuildingBroken = null,
  onDebrisHit = null,
  onNapalmTick = null,
} = {}) {
  let activePlanetId = PLANET_PRESETS[planetId] ? planetId : "obsidian-iron";
  let preset = getPlanetPreset(activePlanetId);
  let topology = preset.topology || "sphere";
  let opticalDescriptors = createStandardOpticalDescriptors();
  let material = materialProfile?.material || getFallbackMaterialRow(preset.materialSymbol);
  let buildingMaterial =
    materialProfile?.buildingMaterial ||
    getFallbackMaterialRow(preset.buildingMaterialSymbol || preset.materialSymbol);
  let seaMaterial =
    materialProfile?.seaMaterial || getFallbackMaterialRow(preset.seaMaterialSymbol || "H2O");
  let tankArmorMaterial =
    materialProfile?.tankArmorMaterial || getFallbackMaterialRow("B4C");
  let shieldCoilMaterial =
    materialProfile?.shieldCoilMaterial || getFallbackMaterialRow("REBCO");
  let warheadMaterials = materialProfile?.warheadMaterials || {};
  let activeOpticalDescriptor = materialProfile?.opticalDescriptor || opticalDescriptors[0];
  let hugoniot = materialProfile?.hugoniot || deriveMaterialHugoniot(material);
  let matchSeed = (Number(seed) >>> 0) || 20261222;
  let gameMode = mode;
  let currentRoomId = String(roomId || "local");

  function syncMaterialBundle(nextProfile) {
    material = nextProfile?.material || getFallbackMaterialRow(preset.materialSymbol);
    buildingMaterial =
      nextProfile?.buildingMaterial ||
      getFallbackMaterialRow(preset.buildingMaterialSymbol || preset.materialSymbol);
    seaMaterial =
      nextProfile?.seaMaterial || getFallbackMaterialRow(preset.seaMaterialSymbol || "H2O");
    tankArmorMaterial =
      nextProfile?.tankArmorMaterial || getFallbackMaterialRow("B4C");
    shieldCoilMaterial =
      nextProfile?.shieldCoilMaterial || getFallbackMaterialRow("REBCO");
    warheadMaterials = nextProfile?.warheadMaterials || {};
    activeOpticalDescriptor = nextProfile?.opticalDescriptor || opticalDescriptors[0];
    hugoniot = nextProfile?.hugoniot || deriveMaterialHugoniot(material);
  }

  function getWarheadMaterial(weaponId) {
    const sym = getWeaponWarheadSymbol(weaponId);
    return warheadMaterials[sym] || getFallbackMaterialRow(sym);
  }

  // Dynamic 3D Wind Vector (m/s)
  let windVec = [0, 0, 0];

  // ULG 2.0 Canonical Conservative Continuum Operator
  let continuumOp = createContinuumOperator({
    scenario: `go-ballistic:${activePlanetId}`,
    engine: "eshkol-sse1",
    particles: 32,
    material,
    conservationTol: 1e-3,
  });

  // ULG 2.0 Active-Zone 3D MLS-MPM Blast, Fracture, Shockwave & Planck Radiation Engine
  const mpmBlast = createUlgMpmBlastEngine({
    ambientTempK: preset.ambientTempK,
    planetRadiusM: PLANET_RADIUS_M,
  });

  // ULG 2.0 DBSP Incremental Z-Set tracking hot/cratered sectors
  let activeSectorZSet = zsetEmpty();
  let lastSectorDelta = zsetEmpty();
  let dbspEpoch = 0;

  let simTimeS = 0;
  let tickCount = 0;
  let projectileSeq = 1;
  let craterSeq = 1;
  let lastReceipt = continuumOp.getReceipt();

  const craters = [];
  const craterIds = new Set();
  const projectiles = [];
  const napalmPools = [];
  const laserBeams = [];
  const buildings = [];
  const targets = [];
  const fuelPods = [];
  let terrainVersion = 0;
  let buildingVersion = 0;

  const structures = createStructureSolver({
    getBuildings: () => buildings,
    getMaterial: () => buildingMaterial,
    getGM: () => getGravitationalParameterGM(),
    getSurfaceGravity: () => getSurfaceGravity(),
    planetRadiusM: PLANET_RADIUS_M,
    sampleGround: (p) => sampleSurfaceAtDirection(p).groundRadius,
    spawnRubble: (grain) => mpmBlast.spawnRubble(grain),
    onSecondaryDamage: (b, shooterId) => onBuildingBroken?.({ row: reportBuilding(b, b.intactFloors), shooterId }),
    onDebrisHit: (hit) => onDebrisHit?.(hit),
  });

  function getSurfaceGravity() {
    return BASE_SURFACE_GRAVITY * (preset.gravityMultiplier || 1.0);
  }

  function getGravitationalParameterGM() {
    return getSurfaceGravity() * PLANET_RADIUS_M * PLANET_RADIUS_M;
  }

  function rollWind(windSeed = null) {
    const maxW = Number(preset.maxWindMS) || 0;
    if (maxW <= 0) {
      windVec = [0, 0, 0];
      return [...windVec];
    }
    const rng = createSeededRng((windSeed ?? (matchSeed ^ (tickCount * 31 + 17))) >>> 0);
    const angle = rng() * Math.PI * 2;
    const mag = (0.18 + rng() * 0.82) * maxW;
    windVec = [Math.cos(angle) * mag, 0, Math.sin(angle) * mag];
    return [...windVec];
  }

  function setWind(nextVec) {
    if (Array.isArray(nextVec) && nextVec.length === 3) {
      windVec = [
        Number(nextVec[0]) || 0,
        Number(nextVec[1]) || 0,
        Number(nextVec[2]) || 0,
      ];
    }
  }

  const craterReaches = new WeakMap();
  function craterReach(c) {
    let reach = craterReaches.get(c);
    if (!reach || reach.radiusM !== c.radiusM) {
      reach = { radiusM: c.radiusM, cos: Math.cos(Math.min(Math.PI, c.radiusM / PLANET_RADIUS_M)) - 1e-9, atS: NaN, formation: null };
      craterReaches.set(c, reach);
    }
    return reach;
  }

  /**
   * Sample deformed spherical planet surface at unit direction `dir`.
   * Combines seamless 360° miniature-globe relief, ULG 2.0 craters/Dirt Ball mounds,
   * and optional radial building rooftop height when `includeBuildings` is true.
   */
  function sampleSurfaceAtDirection(dir, { includeBuildings = false, baseRadius: knownBase = null, forming = false } = {}) {
    const n = normalize3(dir);
    const baseRadius = knownBase ?? sampleBaseSphereRadius(n, preset.biome, matchSeed);
    let heightDelta = 0;
    let tempK = preset.ambientTempK;
    let meltFrac = 0;
    let charFrac = 0;

    for (let i = 0; i < craters.length; i += 1) {
      const c = craters[i];
      if (!c.dir) continue;
      const reach = craterReach(c);
      if (n[0] * c.dir[0] + n[1] * c.dir[1] + n[2] * c.dir[2] < reach.cos) continue;
      // The opening curve depends only on time, so work it out once per step.
      if (forming && reach.atS !== simTimeS) {
        reach.atS = simTimeS;
        reach.formation = evaluateUlgCraterFormation(c.dynamics, simTimeS - c.formedAtS);
      }
      const hit = evaluateCraterProfile(c, n, PLANET_RADIUS_M, forming ? reach.formation : null);
      if (!hit) continue;
      heightDelta += hit.delta;
      const heatWeight = hit.heat * c.thermalDecay;
      tempK = Math.max(tempK, preset.ambientTempK + (c.tempK - preset.ambientTempK) * heatWeight);
      meltFrac = Math.max(meltFrac, c.melt * heatWeight);
      charFrac = Math.max(charFrac, c.char * hit.char);
    }

    const groundRadius = clamp(
      baseRadius + heightDelta,
      PLANET_RADIUS_M * 0.56,
      PLANET_RADIUS_M + 8.5,
    );
    let surfaceRadius = groundRadius;
    let buildingId = null;

    if (includeBuildings) {
      for (let i = 0; i < buildings.length; i += 1) {
        const b = buildings[i];
        if (b.topology !== "sphere" || b.intactFloors <= 0 || !Array.isArray(b.dir)) continue;
        if (dot3(n, b.dir) < 0.86) continue;
        const rVec = b.right;
        const fVec = b.forward;
        if (!rVec || !fVec) continue;
        const arcU = dot3(n, rVec) * PLANET_RADIUS_M;
        const arcV = dot3(n, fVec) * PLANET_RADIUS_M;
        if (Math.abs(arcU) <= b.width * 0.52 && Math.abs(arcV) <= b.depth * 0.52) {
          const roofR = b.baseRadius + standingHeight(b, arcU, arcV);
          if (roofR > b.baseRadius && roofR > surfaceRadius) {
            surfaceRadius = roofR;
            buildingId = b.id;
          }
        }
      }
    }

    return {
      radius: surfaceRadius,
      groundRadius,
      surfaceRadius,
      baseRadius,
      heightDelta,
      tempK,
      meltFrac: clamp(meltFrac, 0, 1),
      charFrac: clamp(charFrac, 0, 1),
      buildingId,
      sectorId: directionToSectorId(n),
    };
  }

  /**
   * Sample the outward unit normal for seating a building perpendicular to the planet.
   * Intact buildings stand strictly radially perpendicular to the planet (`normalize3(dir)`,
   * plumb to planetary gravity) even on hills/terraces; blast craters tilt the local normal
   * realistically into the excavated crater wall.
   */
  function sampleSurfaceNormalAtDirection(dir, sampleArcM = 1.2) {
    const n = normalize3(dir);
    if (craters.length === 0) return n;

    const ref = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t1 = normalize3(cross3(n, ref));
    const t2 = normalize3(cross3(n, t1));
    const eps = clamp(sampleArcM / PLANET_RADIUS_M, 0.015, 0.14);

    const pointAt = (a1, a2) => {
      const d = normalize3([
        n[0] + t1[0] * a1 + t2[0] * a2,
        n[1] + t1[1] * a1 + t2[1] * a2,
        n[2] + t1[2] * a1 + t2[2] * a2,
      ]);
      const r = PLANET_RADIUS_M + sampleSurfaceAtDirection(d).heightDelta;
      return [d[0] * r, d[1] * r, d[2] * r];
    };

    const p1Plus = pointAt(eps, 0);
    const p1Minus = pointAt(-eps, 0);
    const p2Plus = pointAt(0, eps);
    const p2Minus = pointAt(0, -eps);

    const d1 = [p1Plus[0] - p1Minus[0], p1Plus[1] - p1Minus[1], p1Plus[2] - p1Minus[2]];
    const d2 = [p2Plus[0] - p2Minus[0], p2Plus[1] - p2Minus[1], p2Plus[2] - p2Minus[2]];
    let normal = normalize3(cross3(d1, d2));
    if (dot3(normal, n) < 0) {
      normal = [-normal[0], -normal[1], -normal[2]];
    }
    return normal;
  }

  /**
   * Compute flush seating radius & outward surface normal for a building footprint
   * on a spherical planet, compensating for sphere sagitta and crater curvature so
   * corners remain anchored cleanly into the crust.
   */
  function computeSphereBuildingSeat(dir, width, depth) {
    const n = normalize3(dir);
    const ref = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t1 = normalize3(cross3(n, ref));
    const t2 = normalize3(cross3(n, t1));
    const halfW = (width * 0.5) / PLANET_RADIUS_M;
    const halfD = (depth * 0.5) / PLANET_RADIUS_M;

    let minR = sampleSurfaceAtDirection(n).radius;
    const offsets = [
      [halfW, halfD],
      [halfW, -halfD],
      [-halfW, halfD],
      [-halfW, -halfD],
    ];
    for (let i = 0; i < offsets.length; i += 1) {
      const [ox, oz] = offsets[i];
      const cDir = normalize3([
        n[0] + t1[0] * ox + t2[0] * oz,
        n[1] + t1[1] * ox + t2[1] * oz,
        n[2] + t1[2] * ox + t2[2] * oz,
      ]);
      minR = Math.min(minR, sampleSurfaceAtDirection(cDir).radius);
    }

    const halfDiag = Math.hypot(width * 0.5, depth * 0.5);
    const sagitta = minR - Math.sqrt(Math.max(1.0, minR * minR - halfDiag * halfDiag));
    const baseRadius = clamp(minR - sagitta - 0.38, PLANET_RADIUS_M * 0.45, PLANET_RADIUS_M + 7.5);
    const normal = sampleSurfaceNormalAtDirection(n, Math.max(0.9, Math.min(width, depth) * 0.5));
    return { baseRadius, normal };
  }

  const undercut = new Map();
  /** Drop buildings whose footings now hang over a crater. */
  function checkFootings() {
    if (!undercut.size) return;
    for (const [b, { baseRadius, normal, shooterId }] of undercut) {
      if (b.intactFloors <= 0) continue;
      const seat = { baseRadius: b.baseRadius, normal: b.normal };
      const prev = b.intactFloors;
      Object.assign(b, { baseRadius, normal });
      const fell = structures.undermine(b, (p) => sampleSurfaceAtDirection(p).groundRadius, shooterId);
      Object.assign(b, seat);
      if (fell) onBuildingBroken?.({ row: reportBuilding(b, prev), shooterId });
    }
    undercut.clear();
  }

  /** Re-seat & re-align spherical buildings onto the current (possibly cratered) surface */
  function refreshSphereBuildingSeats() {
    if (topology !== "sphere") return false;
    let changed = false;
    for (let i = 0; i < buildings.length; i += 1) {
      const b = buildings[i];
      if (b.topology !== "sphere" || !Array.isArray(b.dir)) continue;
      const seat = computeSphereBuildingSeat(b.dir, b.width, b.depth);
      const prevNorm = Array.isArray(b.normal) ? b.normal : b.dir;
      const radiusDelta = Math.abs((b.baseRadius ?? 0) - seat.baseRadius);
      const normalDelta =
        Math.abs(prevNorm[0] - seat.normal[0]) +
        Math.abs(prevNorm[1] - seat.normal[1]) +
        Math.abs(prevNorm[2] - seat.normal[2]);
      if (radiusDelta > 1e-4 || normalDelta > 1e-4) {
        b.baseRadius = seat.baseRadius;
        b.normal = seat.normal;
        changed = true;
      }
    }
    if (changed) buildingVersion += 1;
    return changed;
  }

  /**
   * Sample deformed Worms-3D terrain elevation + thermal/melt field at `(x, z)`.
   */
  function sampleTerrainAtXZ(x, z, { includeBuildings = true } = {}) {
    const baseY = sampleBaseTerrainHeight(x, z, preset.biome, matchSeed);
    let heightDelta = 0;
    let tempK = preset.ambientTempK;
    let meltFrac = 0;
    let charFrac = 0;

    for (let i = 0; i < craters.length; i += 1) {
      const c = craters[i];
      if (!c.worldPos) continue;
      const dist = Math.hypot(x - c.worldPos[0], z - c.worldPos[2]);
      if (dist >= c.radiusM) continue;

      if (c.isDirtAdd || c.depthM < 0) {
        const u = 1 - dist / c.radiusM;
        heightDelta += Math.abs(c.depthM) * u * u;
      } else {
        const rimStart = c.radiusM * 0.64;
        if (dist < rimStart) {
          const u = 1 - dist / rimStart;
          heightDelta -= c.depthM * u * u;
          const heatWeight = u * u * c.thermalDecay;
          tempK = Math.max(tempK, preset.ambientTempK + (c.tempK - preset.ambientTempK) * heatWeight);
          meltFrac = Math.max(meltFrac, c.melt * heatWeight);
          charFrac = Math.max(charFrac, c.char * (0.45 + 0.55 * u));
        } else {
          const u = (dist - rimStart) / (c.radiusM - rimStart);
          heightDelta += c.rimM * Math.sin(u * Math.PI);
          charFrac = Math.max(charFrac, c.char * 0.45 * (1 - u));
        }
      }
    }

    const groundY = clamp(baseY + heightDelta, -12, 36);
    let surfaceY = groundY;
    let buildingId = null;

    if (includeBuildings) {
      for (let i = 0; i < buildings.length; i += 1) {
        const b = buildings[i];
        if (b.intactFloors <= 0) continue;
        if (
          Math.abs(x - b.x) <= b.width * 0.5 &&
          Math.abs(z - b.z) <= b.depth * 0.5
        ) {
          const roofY = b.baseY + b.intactFloors * b.floorHeight;
          if (roofY > surfaceY) {
            surfaceY = roofY;
            buildingId = b.id;
          }
        }
      }
    }

    return {
      groundY,
      surfaceY,
      heightDelta,
      tempK,
      meltFrac: clamp(meltFrac, 0, 1),
      charFrac: clamp(charFrac, 0, 1),
      buildingId,
      sectorId: directionToSectorId([x, groundY, z]),
    };
  }

  /**
   * Project any world position onto the active world surface (sphere OR terrain+buildings).
   */
  function projectToSurface(pos, clearance = TANK_RADIUS_M, { includeBuildings = true } = {}) {
    if (topology === "terrain") {
      const cx = clamp(pos[0] || 0, -TERRAIN_HALF_SPAN_M * 0.88, TERRAIN_HALF_SPAN_M * 0.88);
      const cz = clamp(pos[2] || 0, -TERRAIN_HALF_SPAN_M * 0.88, TERRAIN_HALF_SPAN_M * 0.88);
      const sample = sampleTerrainAtXZ(cx, cz, { includeBuildings });
      const y = sample.surfaceY + clearance;
      return {
        position: [cx, y, cz],
        normal: [0, 1, 0],
        surface: sample,
      };
    }

    const dir = normalize3(pos);
    const sample = sampleSurfaceAtDirection(dir, { includeBuildings });
    const r = sample.radius + clearance;
    return {
      position: [dir[0] * r, dir[1] * r, dir[2] * r],
      normal: dir,
      surface: sample,
    };
  }

  /**
   * Generate deterministic destructible 3D city skyscrapers, alpine watchtowers,
   * industrial foundry silos, or planetary outpost domes!
   */
  function generateBuildings(seedOverride = null) {
    buildings.length = 0;
    const rng = createSeededRng((seedOverride ?? matchSeed) ^ 0x43495459);
    const count = Number(preset.buildingCount) || 0;
    if (count <= 0) return buildings;

    if (topology === "terrain") {
      const accentPalette =
        preset.biome === "city"
          ? [0x00e5ff, 0xff4081, 0xffea00, 0x76ff03, 0xb388ff]
          : preset.biome === "foundry"
            ? [0xff9100, 0xff5252, 0xffd740]
            : [0x90caf9, 0xffe082];

      let attempts = 0;
      while (buildings.length < count && attempts < count * 12) {
        attempts += 1;
        let x;
        let z;
        if (preset.biome === "city") {
          // Align to dramatic city blocks with avenues between them
          const gx = Math.floor(rng() * 6) - 3;
          const gz = Math.floor(rng() * 6) - 3;
          x = gx * 12.5 + (rng() - 0.5) * 3.0;
          z = gz * 12.5 + (rng() - 0.5) * 3.0;
        } else {
          const ang = rng() * Math.PI * 2;
          const rad = 5 + rng() * (TERRAIN_HALF_SPAN_M * 0.62);
          x = Math.cos(ang) * rad;
          z = Math.sin(ang) * rad;
        }
        if (Math.hypot(x, z) > TERRAIN_HALF_SPAN_M * 0.72) continue;

        const baseY = sampleBaseTerrainHeight(x, z, preset.biome, matchSeed);
        if (baseY < (preset.seaLevelY ?? -4.2) + 1.5) continue;

        const width = preset.biome === "city" ? 4.4 + rng() * 3.6 : 3.6 + rng() * 2.8;
        const depth = preset.biome === "city" ? 4.4 + rng() * 3.6 : 3.6 + rng() * 2.8;
        const overlap = buildings.some(
          (b) => Math.hypot(b.x - x, b.z - z) < (b.width + width) * 0.62 + 1.6,
        );
        if (overlap) continue;

        const floors =
          preset.biome === "city"
            ? 3 + Math.floor(rng() * 6) // 3..8 story skyscrapers!
            : preset.biome === "foundry"
              ? 2 + Math.floor(rng() * 4)
              : 2 + Math.floor(rng() * 3);
        const floorHeight = preset.biome === "city" ? 2.4 : 2.2;
        const idx = buildings.length + 1;

        buildings.push({
          id: `bldg-${idx}`,
          topology: "terrain",
          style: preset.biome,
          x,
          z,
          baseY: baseY - 0.6, // anchored into crust
          width,
          depth,
          floors,
          intactFloors: floors,
          floorHeight,
          colorHex:
            preset.biome === "city"
              ? [0x1c2536, 0x243148, 0x2c2542, 0x1e323c][idx % 4]
              : preset.biome === "foundry"
                ? [0x3c434a, 0x4b3d38, 0x2e353d][idx % 3]
                : [0x6d757d, 0x7b7168, 0x5c6670][idx % 3],
          windowColorHex: accentPalette[idx % accentPalette.length],
          hasSpire: preset.biome === "city" && floors >= 6,
          normal: [0, 1, 0],
          sectorId: directionToSectorId([x, baseY, z]),
        });
      }
    } else {
      // Dense 360° miniature-globe skyline: radial buildings placed on dry land around the entire sphere,
      // anchored flush and perpendicular to each tiny planet's curved crust!
      const accentPalette =
        preset.biome === "city"
          ? [0x00e5ff, 0xff4081, 0xffea00, 0x76ff03, 0xb388ff]
          : preset.biome === "foundry"
            ? [0xff9100, 0xff5252, 0xffd740]
            : preset.biome === "alpine"
              ? [0x90caf9, 0xffe082]
              : [preset.accentColorHex];
      const hullPalette =
        preset.biome === "city"
          ? [0x1c273b, 0x24344d, 0x2e2647, 0x1e3640]
          : preset.biome === "foundry"
            ? [0x3c434a, 0x4b3d38, 0x2e353d]
            : preset.biome === "alpine"
              ? [0x6d757d, 0x7b7168, 0x5c6670]
              : [preset.rimColorHex, preset.baseColorHex];

      const totalCandidates = Math.max(count * 6, 96);
      const seaMinR = Number.isFinite(preset.seaRadius) ? preset.seaRadius + 0.22 : 0;

      const tryPlaceAtDir = (dir, minSpacingPad, requireDryLand) => {
        const groundR = sampleSurfaceAtDirection(dir).groundRadius;
        if (requireDryLand && seaMinR > 0 && groundR < seaMinR) return false;

        const width =
          preset.biome === "city" ? 2.0 + rng() * 1.15 : 2.0 + rng() * 0.95;
        const depth =
          preset.biome === "city" ? 2.0 + rng() * 1.15 : 2.0 + rng() * 0.95;

        const overlap = buildings.some((b) => {
          const cosA = clamp(dot3(b.dir, dir), -1, 1);
          const arcDist = Math.acos(cosA) * PLANET_RADIUS_M;
          return arcDist < (b.width + width) * 0.62 + minSpacingPad;
        });
        if (overlap) return false;

        const floors =
          preset.biome === "city"
            ? 2 + Math.floor(rng() * 5) // 2..6 story radial cyber-skyscrapers!
            : preset.biome === "foundry"
              ? 2 + Math.floor(rng() * 4)
              : 2 + Math.floor(rng() * 3);
        const floorHeight = preset.biome === "city" ? 1.45 : preset.biome === "foundry" ? 1.38 : 1.32;
        const seat = computeSphereBuildingSeat(dir, width, depth);
        const ref = Math.abs(dir[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
        const forward = normalize3(cross3(ref, dir));
        const right = normalize3(cross3(dir, forward));
        const idx = buildings.length + 1;

        buildings.push({
          id: preset.biome === "city" ? `bldg-${idx}` : `outpost-${idx}`,
          topology: "sphere",
          style: preset.biome,
          dir,
          normal: seat.normal,
          right,
          forward,
          baseRadius: seat.baseRadius,
          width,
          depth,
          floors,
          intactFloors: floors,
          floorHeight,
          colorHex: hullPalette[idx % hullPalette.length],
          windowColorHex: accentPalette[idx % accentPalette.length],
          hasSpire: preset.biome === "city" ? floors >= 4 : idx % 3 === 0,
          sectorId: directionToSectorId(dir),
        });
        return true;
      };

      // Pass 1: Golden-angle Fibonacci sweep across all 360° favoring dry landmasses
      const phaseOffset = Math.floor(rng() * totalCandidates);
      for (let k = 0; k < totalCandidates && buildings.length < count; k += 1) {
        const slot = (k * 7 + phaseOffset) % totalCandidates;
        const dir = getFibonacciSpawnDirection(slot, totalCandidates);
        tryPlaceAtDir(dir, 1.4, true);
      }

      // Pass 2: Slightly tighter spacing fallback if oceans left fewer than `count` slots
      for (let k = 0; k < totalCandidates && buildings.length < count; k += 1) {
        const slot = (k * 11 + phaseOffset + 3) % totalCandidates;
        const dir = getFibonacciSpawnDirection(slot, totalCandidates);
        tryPlaceAtDir(dir, 0.7, true);
      }

      // Pass 3: Guarantee minimum skyline count even on high-ocean seeds
      for (let k = 0; k < totalCandidates && buildings.length < Math.min(count, 10); k += 1) {
        const dir = getFibonacciSpawnDirection(k, totalCandidates);
        tryPlaceAtDir(dir, 0.7, false);
      }
    }

    for (const b of buildings) erectStructure(b);
    structures.clear();
    undercut.clear();
    buildingVersion += 1;
    return buildings;
  }

  let lastBlast = null;

  function reportBuilding(b, prevFloors, pressurePa = 0) {
    buildingVersion += 1;
    const standing = b.cells.reduce((sum, c) => sum + c, 0) / b.cells.length;
    const destroyed = standing < 0.25 && !b.wrecked;
    if (standing < 0.25) b.wrecked = true;
    const row = {
      buildingId: b.id,
      prevFloors,
      intactFloors: b.intactFloors,
      cells: encodeCells(b),
      destroyed,
      localPressureGPa: pressurePa * 1e-9,
      buildingMaterialSymbol: buildingMaterial.symbol,
    };
    if (typeof onBuildingDamaged === "function") onBuildingDamaged(row);
    return row;
  }

  /** Load nearby structures with a blast and let whatever fails fall. */
  function damageBuildingsAt(impactPos, weaponSpec, explosion = null, shooterId = "local") {
    const collapsed = [];
    if (!(Number(weaponSpec.buildingDamage) > 0)) return collapsed;
    const blast = explosion || solveUlgExplosionMechanics({
      weaponSpec,
      crustMaterial: material,
      warheadMaterial: getWarheadMaterial(weaponSpec.id),
      gravityMS2: getSurfaceGravity(),
      ambientTempK: preset.ambientTempK,
    });
    const reach = Math.max(3.5, weaponSpec.blastRadiusM || 5);
    lastBlast = { pos: [...impactPos], explosion: blast, atS: simTimeS };
    structures.blastBodies(impactPos, blast, reach);
    for (const b of buildings) {
      if (b.intactFloors <= 0) continue;
      const mid = toWorld(b, [0, b.intactFloors * b.floorHeight * 0.5, 0]);
      const size = Math.hypot(b.width * 0.5, b.intactFloors * b.floorHeight * 0.5);
      if (len3(impactPos[0] - mid[0], impactPos[1] - mid[1], impactPos[2] - mid[2]) > reach + size) continue;
      const prev = b.intactFloors;
      const hit = structures.blastBuilding(b, impactPos, blast, shooterId);
      if (hit) collapsed.push(reportBuilding(b, prev, hit.pressurePa));
    }
    return collapsed;
  }

  /** Accept damage another peer worked out. Losses only ever add up. */
  function applyBuildingStateList(list = [], { quiet = false } = {}) {
    for (const item of list) {
      const b = buildings.find((x) => x.id === item.id || x.id === item.buildingId);
      if (!b) continue;
      let code = item.cells;
      if (typeof code !== "string") {
        if (!Number.isFinite(item.intactFloors)) continue;
        const keep = clamp(Math.trunc(item.intactFloors), 0, b.floors) * 9;
        code = encodeCells({ cells: b.cells.map((_, i) => (i < keep ? 1 : 0)) });
      }
      const prev = b.intactFloors;
      const lost = structures.applyCells(b, code);
      if (!lost.length) continue;
      if (!quiet) {
        const recent = lastBlast && simTimeS - lastBlast.atS < 2 ? lastBlast : null;
        structures.release(b, lost, {
          shooterId: "remote",
          velocityAt: (p) => (recent ? structures.blastVelocity(recent.explosion, recent.pos, p, buildingMaterial) : [0, 0, 0]),
        });
      }
      reportBuilding(b, prev);
    }
  }

  /** Recompute DBSP Z-set of active cratered/hot sectors */
  function updateDbspSectorSet(addedSectorIds = []) {
    const prev = activeSectorZSet;
    const weights = [];
    for (let i = 0; i < craters.length; i += 1) {
      if (craters[i].thermalDecay > 0.05) {
        weights.push([1, { sectorId: craters[i].sectorId, hot: true }]);
      }
    }
    for (const sid of addedSectorIds) {
      weights.push([1, { sectorId: sid, hot: true }]);
    }
    const next = zsetFromWeighted(weights);
    lastSectorDelta = zsetDiff(next, prev);
    activeSectorZSet = zsetAdd(prev, lastSectorDelta);
    dbspEpoch += 1;
  }

  /**
   * Apply a deterministic ULG 2.0 Rankine-Hugoniot + Helmholtz + Stefan crater or Dirt Ball
   * mound stamp (idempotent on `stamp.id`) and launch the active-zone MLS-MPM blast cloud.
   */
  function applyCraterStamp(rawStamp) {
    if (!rawStamp) return null;
    const hasDir = Array.isArray(rawStamp.dir) && rawStamp.dir.length === 3;
    const hasWorldPos = Array.isArray(rawStamp.worldPos) && rawStamp.worldPos.length === 3;
    if (!hasDir && !hasWorldPos) return null;

    const id = String(rawStamp.id || `crater-${craterSeq++}`);
    if (craterIds.has(id)) {
      return craters.find((c) => c.id === id) || null;
    }

    const weapon = getWeaponSpec(rawStamp.weaponId);
    const mechanics = solveUlgExplosionMechanics({
      weaponSpec: weapon,
      crustMaterial: material,
      warheadMaterial: getWarheadMaterial(weapon.id),
      impactSpeedMS: rawStamp.impactSpeedMS ?? 32,
      gravityMS2: getSurfaceGravity(),
      ambientTempK: preset.ambientTempK,
    });
    const laserAblation = rawStamp.laserAblation || null;
    const isDirtAdd = Boolean(rawStamp.isDirtAdd ?? mechanics.isDirtAdd);

    // A burst up on a tower barely scars the ground below it.
    const lift = clamp(1 - Math.max(0, (Number(rawStamp.burstHeightM) || 0) - 0.6) / (mechanics.radiusM * 1.3), 0.15, 1);

    const dir = hasDir ? normalize3(rawStamp.dir) : normalize3(rawStamp.worldPos);
    const worldPos = hasWorldPos
      ? [rawStamp.worldPos[0], rawStamp.worldPos[1], rawStamp.worldPos[2]]
      : [dir[0] * PLANET_RADIUS_M, dir[1] * PLANET_RADIUS_M, dir[2] * PLANET_RADIUS_M];

    const ulgNormalized = normalizeCraterStamp({
      kind: weapon.id === "nuke" || weapon.id === "baby-nuke" || weapon.id === "deaths-head" ? 3 : 1,
      x: worldPos[0],
      z: worldPos[2],
      radiusM: rawStamp.radiusM ?? mechanics.radiusM * lift ** 0.5,
      depthM: Math.abs(rawStamp.depthM ?? mechanics.depthM * lift),
      rimM: rawStamp.rimM ?? mechanics.rimM * lift,
      tempK: rawStamp.tempK ?? laserAblation?.peakTempK ?? mechanics.peakTempK,
      melt: rawStamp.melt ?? laserAblation?.meltFrac ?? mechanics.meltFrac,
      char: rawStamp.char ?? mechanics.charFrac,
    });

    const signedDepth = isDirtAdd ? -Math.abs(rawStamp.depthM ?? mechanics.depthM) : ulgNormalized.depthM;
    const sectorId = directionToSectorId(topology === "terrain" ? worldPos : dir);
    const tileKey = buildCraterTileKey({
      universeSeed: matchSeed,
      systemId: currentRoomId,
      bodyId: activePlanetId,
      tileX: Math.round(worldPos[0] / 8),
      tileZ: Math.round(worldPos[2] / 8),
    });

    const stamp = {
      id,
      dir,
      worldPos,
      isDirtAdd,
      sectorId,
      tileKey,
      weaponId: weapon.id,
      warheadSymbol: mechanics.warheadSymbol,
      shooterId: rawStamp.shooterId || "local",
      radiusM: ulgNormalized.radiusM,
      depthM: signedDepth,
      rimM: isDirtAdd ? 0 : ulgNormalized.rimM,
      tempK: isDirtAdd ? preset.ambientTempK : ulgNormalized.tempK,
      melt: isDirtAdd ? 0 : ulgNormalized.melt,
      char: isDirtAdd ? 0 : ulgNormalized.char,
      shockPressurePa: mechanics.shockPressurePa,
      shockPressureGPa: mechanics.shockPressureGPa,
      hugoniotShockGPa: mechanics.hugoniotShockGPa,
      helmholtzPressurePa: mechanics.helmholtzPressurePa,
      soundSpeedMS: mechanics.soundSpeedMS,
      phaseCode: mechanics.phaseCode,
      flashColorHex: laserAblation?.beamColorHex ?? mechanics.flashColorHex,
      thermalDecay: isDirtAdd ? 0 : 1.0,
      createdAtS: Number.isFinite(rawStamp.createdAtS) ? rawStamp.createdAtS : simTimeS,
      explosion: mechanics,
      ulgNormalized,
      // Peers have separate clocks, so growth always starts on arrival.
      formedAtS: rawStamp.quiet ? simTimeS - 1000 : simTimeS,
      quiet: Boolean(rawStamp.quiet),
      burstHeightM: Number(rawStamp.burstHeightM) || 0,
    };
    stamp.dynamics = deriveUlgCraterDynamics({
      ...stamp, gravityMS2: getSurfaceGravity(), material,
    });

    craters.push(stamp);
    craterIds.add(id);
    if (craters.length > MAX_ACTIVE_CRATERS) {
      const removed = craters.shift();
      if (removed) craterIds.delete(removed.id);
    }

    terrainVersion += 1;
    if (topology === "sphere" && !stamp.quiet && !stamp.isDirtAdd) {
      for (const b of buildings) {
        if (b.intactFloors <= 0 || dot3(b.dir, stamp.dir) < 0.6) continue;
        // The blast loads the walls first. The footings are checked next step,
        // from where the building stood before the ground went.
        if (!undercut.has(b)) undercut.set(b, { baseRadius: b.baseRadius, normal: b.normal, shooterId: stamp.shooterId });
      }
    }
    refreshSphereBuildingSeats();

    // Advance ULG 2.0 conservative continuum operator on every impact & update RLVR receipt
    const stepOut = continuumOp.step(5e-4, 2);
    lastReceipt = stepOut.receipt;
    updateDbspSectorSet([sectorId]);

    structures.wakeNear(worldPos, stamp.radiusM * 1.8);
    if (stamp.quiet) return stamp;

    // Launch active-zone ULG 2.0 MLS-MPM continuum cloud & Helmholtz shockwave front!
    let origin;
    let upDir;
    if (topology === "terrain") {
      origin = [stamp.worldPos[0], stamp.worldPos[1] + 0.45, stamp.worldPos[2]];
      upDir = [0, 1, 0];
    } else {
      const surf = sampleSurfaceAtDirection(stamp.dir);
      const r = Math.max(surf.radius + 0.4, stamp.burstHeightM > 0.6 ? len3(...stamp.worldPos) : 0);
      origin = [stamp.dir[0] * r, stamp.dir[1] * r, stamp.dir[2] * r];
      upDir = stamp.dir;
    }
    const cloudRng = createSeededRng(
      (matchSeed ^ Math.round((origin[0] + 100) * 1000) ^ (craters.length * 997)) >>> 0,
    );
    const isMega =
      weapon.id === "nuke" || weapon.id === "baby-nuke" || weapon.id === "deaths-head";
    mpmBlast.spawnExplosionCloud({
      origin,
      upDir,
      explosion: mechanics,
      crustMaterial: material,
      weaponSpec: weapon,
      rng: cloudRng,
      count: rawStamp.isDirectHit ? (isMega ? 56 : 42) : isMega ? 46 : 30,
    });
    return stamp;
  }

  /**
   * Spawn burning ULG FLiBe molten-salt Napalm / Hot Napalm liquid fire pools
   * that flow downhill along the spherical crust!
   */
  function spawnNapalmPools(impactPos, weaponSpec, shooterId) {
    const count = weaponSpec.napalmPools || 6;
    const duration = weaponSpec.napalmDurationS || 4.5;
    const flibeMat = getWarheadMaterial(weaponSpec.id);
    const initTempK = weaponSpec.id === "hot-napalm" ? 2650 : 1900;
    const poolColorHex = computeUlgThermalColorHex(initTempK, flibeMat, ULG_PHASE_CODES.LIQUID);
    const rng = createSeededRng((matchSeed ^ Math.round((impactPos[0] + 50) * 100) ^ tickCount) >>> 0);

    for (let i = 0; i < count; i += 1) {
      if (napalmPools.length >= MAX_NAPALM_POOLS) napalmPools.shift();
      const ang = (i / count) * Math.PI * 2 + rng() * 0.5;
      const spread = 1.0 + rng() * 2.5;
      let pos;
      if (topology === "terrain") {
        const px = impactPos[0] + Math.cos(ang) * spread;
        const pz = impactPos[2] + Math.sin(ang) * spread;
        const s = sampleTerrainAtXZ(px, pz);
        pos = [px, s.surfaceY + 0.35, pz];
      } else {
        const dir = normalize3(impactPos);
        const ref = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        const t1 = normalize3(cross3(dir, ref));
        const t2 = normalize3(cross3(dir, t1));
        const pDir = normalize3([
          dir[0] + (t1[0] * Math.cos(ang) + t2[0] * Math.sin(ang)) * (spread / PLANET_RADIUS_M),
          dir[1] + (t1[1] * Math.cos(ang) + t2[1] * Math.sin(ang)) * (spread / PLANET_RADIUS_M),
          dir[2] + (t1[2] * Math.cos(ang) + t2[2] * Math.sin(ang)) * (spread / PLANET_RADIUS_M),
        ]);
        const r = sampleSurfaceAtDirection(pDir).radius + 0.35;
        pos = [pDir[0] * r, pDir[1] * r, pDir[2] * r];
      }

      napalmPools.push({
        id: `napalm-${tickCount}-${i}`,
        shooterId,
        weaponId: weaponSpec.id,
        pos,
        vel: [Math.cos(ang) * 2.8, 0, Math.sin(ang) * 2.8],
        ageS: 0,
        maxLifeS: duration * (0.8 + rng() * 0.4),
        tempK: initTempK,
        dps: weaponSpec.id === "hot-napalm" ? 24 : 14,
        radiusM: weaponSpec.id === "hot-napalm" ? 2.1 : 1.6,
        colorHex: poolColorHex,
      });
    }
  }

  /**
   * Instant straight-line Plasma Laser raycast (ignores gravity & wind!).
   */
  function traceLaser({ shooterId, weaponId, origin, direction, players }) {
    const weapon = getWeaponSpec(weaponId);
    const start = [origin[0], origin[1], origin[2]];
    const dir = normalize3(direction);
    const maxDist = weapon.laserRangeM || 95;
    const stepM = 0.65;

    let hitPos = [
      start[0] + dir[0] * maxDist,
      start[1] + dir[1] * maxDist,
      start[2] + dir[2] * maxDist,
    ];
    let hitEntity = null;
    let didHit = false;

    for (let d = 1.6; d <= maxDist; d += stepM) {
      const px = start[0] + dir[0] * d;
      const py = start[1] + dir[1] * d;
      const pz = start[2] + dir[2] * d;

      // Check player hit
      for (let p = 0; p < players.length; p += 1) {
        const pl = players[p];
        if (!pl || pl.alive === false || pl.id === shooterId || !Array.isArray(pl.position)) continue;
        if (len3(px - pl.position[0], py - pl.position[1], pz - pl.position[2]) < TANK_RADIUS_M + 0.85) {
          hitPos = [px, py, pz];
          hitEntity = { kind: "player", id: pl.id };
          didHit = true;
          break;
        }
      }
      if (didHit) break;

      // Check target hit
      for (let t = 0; t < targets.length; t += 1) {
        const tgt = targets[t];
        if (!tgt.alive) continue;
        if (len3(px - tgt.position[0], py - tgt.position[1], pz - tgt.position[2]) < TARGET_RADIUS_M + 0.9) {
          hitPos = [px, py, pz];
          hitEntity = { kind: "target", id: tgt.id };
          didHit = true;
          break;
        }
      }
      if (didHit) break;

      // Check terrain/buildings or sphere crust
      if (topology === "terrain") {
        const surf = sampleTerrainAtXZ(px, pz, { includeBuildings: true });
        if (py <= surf.surfaceY) {
          hitPos = [px, surf.surfaceY, pz];
          didHit = true;
          break;
        }
      } else {
        const r = len3(px, py, pz);
        const surf = sampleSurfaceAtDirection([px, py, pz]);
        const walled = structures.hitTest([px, py, pz]);
        if (walled || r <= surf.radius + 0.2) {
          const n = normalize3([px, py, pz]);
          hitPos = walled ? [px, py, pz] : n.map((v) => v * surf.radius);
          didHit = true;
          break;
        }
      }
    }

    return { start, hitPos, hitEntity, didHit };
  }

  function fireLaserBeam({
    id = null,
    shooterId = "local",
    weaponId = "laser",
    origin,
    direction,
    players = [],
  }) {
    const weapon = getWeaponSpec(weaponId);
    const { start, hitPos, hitEntity, didHit } = traceLaser({ shooterId, weaponId, origin, direction, players });
    const ablation = solveUlgLaserAblation({
      weaponSpec: weapon,
      targetMaterial: material,
      opticalDescriptor: activeOpticalDescriptor,
      ambientTempK: preset.ambientTempK,
    });

    const beam = {
      id: id || `laser-${shooterId}-${projectileSeq++}`,
      shooterId,
      start,
      end: hitPos,
      ageS: 0,
      maxAgeS: 0.65,
      colorHex: ablation.beamColorHex,
      ablation,
    };
    laserBeams.push(beam);

    let impactEvent = null;
    if (didHit) {
      impactEvent = resolveImpact({
        projectileId: beam.id,
        shooterId,
        weaponId: weapon.id,
        impactPos: hitPos,
        hitEntity,
        players,
        laserAblation: ablation,
      });
    }

    return { beam, ablation, impactEvent };
  }

  /**
   * Launch a deterministic ballistic / specialty projectile with ULG 2.0 `sf64`
   * double-single coordinates, optional Heat Guidance homing, and Scorched Earth
   * special behaviors (MIRV, Death's Head, Funky Bomb, Leapfrog, Roller, Napalm, Digger, Dirt Ball, Riot).
   */
  function spawnProjectile({
    id = null,
    shooterId = "local",
    weaponId = "missile",
    origin,
    direction = null,
    angleDeg = 45,
    headingDeg = 0,
    velocityPct = 50,
    basis = null,
    isSubmunition = false,
    initialSpeedMS = null,
    homing = false,
    hopsRemaining = null,
    tunnelStepsRemaining = null,
    players = [],
  }) {
    const weapon = getWeaponSpec(weaponId);
    const startPos = Array.isArray(origin)
      ? [origin[0], origin[1], origin[2]]
      : topology === "terrain"
        ? [0, 8, 0]
        : [0, 0, PLANET_RADIUS_M + 1.2];
    const dir = direction
      ? normalize3(direction)
      : computeLaunchDirection(startPos, angleDeg, headingDeg, basis, topology);

    // Instant Laser fires directly without queuing a ballistic shell
    if (weapon.behavior === "laser" && !isSubmunition) {
      const res = fireLaserBeam({
        id,
        shooterId,
        weaponId: weapon.id,
        origin: startPos,
        direction: dir,
        players,
      });
      return {
        id: res.beam.id,
        isLaser: true,
        beam: res.beam,
        impactEvent: res.impactEvent,
        pos: [...startPos],
        posDs: [splitF64ToDs(startPos[0]), splitF64ToDs(startPos[1]), splitF64ToDs(startPos[2])],
        vel: [0, 0, 0],
        alive: false,
      };
    }

    const proj = createShell({
      projId: String(id || `proj-${shooterId}-${projectileSeq++}`),
      shooterId, weapon, startPos, dir, initialSpeedMS, velocityPct,
      isSubmunition, homing, hopsRemaining, tunnelStepsRemaining,
    });
    projectiles.push(proj);
    if (projectiles.length > MAX_PROJECTILES) {
      projectiles.shift();
    }
    return proj;
  }

  /**
   * Evaluate ULG 2.0 blast overpressure damage & momentum knockback against B4C tank armor.
   */
  function evaluateBlastDamage(impactPos, weaponId, entities = [], explosion = null) {
    const weapon = getWeaponSpec(weaponId);
    const effExplosion =
      explosion ||
      solveUlgExplosionMechanics({
        weaponSpec: weapon,
        crustMaterial: material,
        warheadMaterial: getWarheadMaterial(weapon.id),
        gravityMS2: getSurfaceGravity(),
        ambientTempK: preset.ambientTempK,
      });
    const hits = [];
    for (let i = 0; i < entities.length; i += 1) {
      const ent = entities[i];
      if (!ent || ent.alive === false || !Array.isArray(ent.position)) continue;
      const dx = ent.position[0] - impactPos[0];
      const dy = ent.position[1] - impactPos[1];
      const dz = ent.position[2] - impactPos[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= weapon.blastRadiusM) {
        const pushDir =
          dist > 1e-4
            ? [dx / dist, dy / dist, dz / dist]
            : topology === "terrain"
              ? [0, 1, 0]
              : normalize3(ent.position);
        const impulse = evaluateUlgTankShockImpulse({
          distanceM: dist,
          blastRadiusM: weapon.blastRadiusM,
          explosion: effExplosion,
          weaponSpec: weapon,
          tankArmorMaterial,
          pushDir,
        });
        if (!impulse) continue;
        hits.push({
          id: ent.id,
          distance: dist,
          damage: impulse.damage,
          localShockGPa: impulse.localShockGPa,
          directHit: dist < 2.0,
          knockback: impulse.knockback,
        });
      }
    }
    return hits;
  }

  function resolveImpact({
    projectileId,
    shooterId,
    weaponId,
    impactPos,
    hitEntity = null,
    players = [],
    proj = null,
    laserAblation = null,
  }) {
    const weapon = getWeaponSpec(weaponId);
    const impactDir = normalize3(impactPos);
    const impactSpeedMS = proj
      ? Math.max(12, len3(proj.vel[0], proj.vel[1], proj.vel[2]))
      : 32;

    const stamp = applyCraterStamp({
      id: `crater-${projectileId}`,
      dir: impactDir,
      worldPos: impactPos,
      weaponId: weapon.id,
      shooterId,
      impactSpeedMS,
      laserAblation,
      isDirectHit: Boolean(hitEntity),
      burstHeightM: topology === "sphere" ? len3(...impactPos) - sampleSurfaceAtDirection(impactDir).radius : 0,
      createdAtS: simTimeS,
    });
    const explosion = stamp?.explosion || null;

    // Damage & shatter 3D buildings using ULG yield/spall fracture & MPM rubble!
    const collapsedBuildings = damageBuildingsAt(impactPos, weapon, explosion, shooterId);

    // Special post-impact weapon behaviors:
    if (weapon.behavior === "napalm" && (!proj || !proj.isSubmunition)) {
      spawnNapalmPools(impactPos, weapon, shooterId);
    }

    if (weapon.behavior === "funky" && (!proj || !proj.isSubmunition)) {
      const fCount = weapon.funkyCount || 7;
      const rng = createSeededRng((matchSeed ^ Math.round((impactPos[0] + 100) * 97) ^ tickCount) >>> 0);
      const up = topology === "terrain" ? [0, 1, 0] : impactDir;
      const ref = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const t1 = normalize3(cross3(up, ref));
      const t2 = normalize3(cross3(up, t1));
      for (let f = 0; f < fCount; f += 1) {
        const az = rng() * Math.PI * 2;
        const elev = 0.55 + rng() * 0.85;
        const dir = normalize3([
          up[0] * Math.sin(elev) + (t1[0] * Math.cos(az) + t2[0] * Math.sin(az)) * Math.cos(elev),
          up[1] * Math.sin(elev) + (t1[1] * Math.cos(az) + t2[1] * Math.sin(az)) * Math.cos(elev),
          up[2] * Math.sin(elev) + (t1[2] * Math.cos(az) + t2[2] * Math.sin(az)) * Math.cos(elev),
        ]);
        spawnProjectile({
          id: `${projectileId}-funky-${f}`,
          shooterId,
          weaponId: "baby-missile",
          origin: [impactPos[0] + up[0] * 0.8, impactPos[1] + up[1] * 0.8, impactPos[2] + up[2] * 0.8],
          direction: dir,
          initialSpeedMS: 9.5 + rng() * 9.0,
          isSubmunition: true,
        });
      }
    }

    if (proj && proj.hopsRemaining > 0) {
      const up = topology === "terrain" ? [0, 1, 0] : impactDir;
      const horiz = [
        proj.vel[0] - up[0] * dot3(proj.vel, up),
        proj.vel[1] - up[1] * dot3(proj.vel, up),
        proj.vel[2] - up[2] * dot3(proj.vel, up),
      ];
      const hDir = len3(horiz[0], horiz[1], horiz[2]) > 0.1 ? normalize3(horiz) : [1, 0, 0];
      const hopDir = normalize3([
        hDir[0] * 0.62 + up[0] * 0.78,
        hDir[1] * 0.62 + up[1] * 0.78,
        hDir[2] * 0.62 + up[2] * 0.78,
      ]);
      spawnProjectile({
        id: `${projectileId}-hop-${proj.hopsRemaining}`,
        shooterId,
        weaponId: "leapfrog",
        origin: [impactPos[0] + up[0] * 0.9, impactPos[1] + up[1] * 0.9, impactPos[2] + up[2] * 0.9],
        direction: hopDir,
        initialSpeedMS: clamp(len3(proj.vel[0], proj.vel[1], proj.vel[2]) * 0.72, 9.0, 18.0),
        hopsRemaining: proj.hopsRemaining - 1,
        isSubmunition: true,
      });
    }

    if (proj && proj.tunnelStepsRemaining > 1) {
      // Digger drills extra deep trench craters along its entry vector!
      const vDir = normalize3(proj.vel);
      for (let stepIdx = 1; stepIdx < proj.tunnelStepsRemaining; stepIdx += 1) {
        const drillPos = [
          impactPos[0] + vDir[0] * stepIdx * 2.2,
          impactPos[1] + vDir[1] * stepIdx * 1.4,
          impactPos[2] + vDir[2] * stepIdx * 2.2,
        ];
        applyCraterStamp({
          id: `crater-${projectileId}-dig-${stepIdx}`,
          dir: normalize3(drillPos),
          worldPos: drillPos,
          weaponId: "digger",
          shooterId,
          radiusM: 3.6,
          depthM: 3.6,
          createdAtS: simTimeS,
        });
        damageBuildingsAt(drillPos, weapon, null, shooterId);
      }
    }

    refreshEntitySurfaceHeights();

    // Target hits
    const destroyedTargets = [];
    for (let t = 0; t < targets.length; t += 1) {
      const tgt = targets[t];
      if (!tgt.alive) continue;
      const dist = len3(
        tgt.position[0] - impactPos[0],
        tgt.position[1] - impactPos[1],
        tgt.position[2] - impactPos[2],
      );
      if (
        (hitEntity?.kind === "target" && hitEntity.id === tgt.id) ||
        dist <= weapon.blastRadiusM * 0.85
      ) {
        tgt.alive = false;
        tgt.hp = 0;
        destroyedTargets.push(tgt.id);
        if (typeof onTargetDestroyed === "function") {
          onTargetDestroyed({ targetId: tgt.id, shooterId, impactPos });
        }
      }
    }

    const playerHits = evaluateBlastDamage(impactPos, weapon.id, players, explosion);

    const impactEvent = {
      projectileId,
      shooterId,
      weaponId: weapon.id,
      position: impactPos,
      dir: impactDir,
      directHit: hitEntity,
      destroyedTargets,
      collapsedBuildings,
      playerHits,
      crater: stamp,
      explosion,
    };

    if (typeof onImpact === "function") {
      onImpact(impactEvent);
    }
    return impactEvent;
  }

  /** Pick a deterministic dry-land direction on spherical planets with ocean/lava seas */
  function pickDrySphereDirection(rng, fallbackDir) {
    const seaMinR = Number.isFinite(preset.seaRadius) ? preset.seaRadius + 0.25 : 0;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const theta = rng() * Math.PI * 2;
      const phi = Math.acos(2 * rng() - 1);
      const dir = normalize3([
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta),
      ]);
      if (seaMinR <= 0 || sampleSurfaceAtDirection(dir).groundRadius >= seaMinR) {
        return dir;
      }
    }
    return fallbackDir;
  }

  /** Deterministic seeded target generation */
  function generateTargets(count = targetCount, seedOverride = null) {
    targets.length = 0;
    const rng = createSeededRng((seedOverride ?? matchSeed) ^ 0x51a7c0de);
    for (let i = 0; i < count; i += 1) {
      let projected;
      let dir;
      if (topology === "terrain") {
        const ang = (i / Math.max(1, count)) * Math.PI * 2 + rng() * 0.5;
        const rad = 10 + rng() * (TERRAIN_HALF_SPAN_M * 0.55);
        projected = projectToSurface([Math.cos(ang) * rad, 15, Math.sin(ang) * rad], TARGET_RADIUS_M);
        dir = [0, 1, 0];
      } else {
        dir = pickDrySphereDirection(rng, getFibonacciSpawnDirection(i, Math.max(2, count)));
        projected = projectToSurface(dir, TARGET_RADIUS_M, { includeBuildings: true });
      }
      targets.push({
        id: `target-${i + 1}`,
        dir,
        position: projected.position,
        alive: true,
        hp: 100,
        sectorId: projected.surface.sectorId,
      });
    }
    return targets;
  }

  /** Deterministic supply / fuel drop crates */
  function generateFuelPods(count = 4, seedOverride = null) {
    fuelPods.length = 0;
    const rng = createSeededRng((seedOverride ?? matchSeed) ^ 0xfeedf00d);
    for (let i = 0; i < count; i += 1) {
      let projected;
      let dir;
      if (topology === "terrain") {
        const ang = (i / Math.max(1, count)) * Math.PI * 2 + 0.4;
        const rad = 8 + rng() * 18;
        projected = projectToSurface([Math.cos(ang) * rad, 15, Math.sin(ang) * rad], FUEL_POD_RADIUS_M);
        dir = [0, 1, 0];
      } else {
        dir = pickDrySphereDirection(rng, getFibonacciSpawnDirection(i + 1, Math.max(2, count + 2)));
        projected = projectToSurface(dir, FUEL_POD_RADIUS_M, { includeBuildings: true });
      }
      fuelPods.push({
        id: `fuel-${i + 1}`,
        dir,
        position: projected.position,
        fuelAmount: 35,
        active: true,
        respawnAtS: 0,
      });
    }
    return fuelPods;
  }

  function destroyTargetById(targetId) {
    const t = targets.find((item) => item.id === targetId);
    if (!t || !t.alive) return false;
    t.alive = false;
    t.hp = 0;
    return true;
  }

  function refreshEntitySurfaceHeights() {
    for (let i = 0; i < targets.length; i += 1) {
      if (!targets[i].alive) continue;
      const p = projectToSurface(topology === "terrain" ? targets[i].position : targets[i].dir, TARGET_RADIUS_M);
      targets[i].position = p.position;
    }
    for (let i = 0; i < fuelPods.length; i += 1) {
      const p = projectToSurface(topology === "terrain" ? fuelPods[i].position : fuelPods[i].dir, FUEL_POD_RADIUS_M);
      fuelPods[i].position = p.position;
    }
  }

  /**
   * Compute spawn position for slot `slotIndex` on either topology (putting city tanks
   * on dramatic rooftops or high plazas, alpine tanks on mountain ridges, and sphere
   * tanks at antipodal Fibonacci coordinates!).
   */
  function getSpawnForSlot(slotIndex = 0, totalSlots = 8) {
    if (topology === "terrain") {
      // On city/foundry worlds, try placing players on intact building rooftops first!
      const rooftops = buildings.filter((b) => b.topology === "terrain" && b.intactFloors > 0);
      if (rooftops.length >= 2 && preset.biome === "city") {
        const pick = rooftops[((Math.trunc(slotIndex) * 3) % rooftops.length + rooftops.length) % rooftops.length];
        const proj = projectToSurface([pick.x, 30, pick.z], TANK_RADIUS_M);
        return { position: proj.position, normal: [0, 1, 0], dir: [0, 1, 0] };
      }
      const [sx, sz] = getTerrainSpawnXZ(slotIndex, totalSlots, matchSeed);
      const proj = projectToSurface([sx, 30, sz], TANK_RADIUS_M);
      return { position: proj.position, normal: [0, 1, 0], dir: [0, 1, 0] };
    }

    // On spherical city planets, perch commanders on well-spaced radial skyscraper rooftops!
    const sphereRooftops = buildings.filter((b) => b.topology === "sphere" && b.intactFloors > 0);
    if (preset.biome === "city" && sphereRooftops.length >= 2) {
      const idx =
        (((Math.trunc(slotIndex) * 3) % sphereRooftops.length) + sphereRooftops.length) %
        sphereRooftops.length;
      const pick = sphereRooftops[idx];
      const proj = projectToSurface(pick.dir, TANK_RADIUS_M, { includeBuildings: true });
      return { position: proj.position, normal: pick.dir, dir: pick.dir };
    }

    // Otherwise choose a dry-land Fibonacci slot well above any ocean/lava sea
    const seaMinR = Number.isFinite(preset.seaRadius) ? preset.seaRadius + 0.35 : 0;
    const baseDir = getFibonacciSpawnDirection(slotIndex, totalSlots);
    let chosenDir = baseDir;
    if (seaMinR > 0 && sampleSurfaceAtDirection(baseDir).groundRadius < seaMinR) {
      const candidates = Math.max(totalSlots * 4, 32);
      for (let stepIdx = 1; stepIdx < candidates; stepIdx += 1) {
        const cand = getFibonacciSpawnDirection(slotIndex * 4 + stepIdx, candidates);
        if (sampleSurfaceAtDirection(cand).groundRadius >= seaMinR) {
          chosenDir = cand;
          break;
        }
      }
    }
    const proj = projectToSurface(chosenDir, TANK_RADIUS_M, { includeBuildings: true });
    return { position: proj.position, normal: chosenDir, dir: chosenDir };
  }

  function createShell({
    projId, shooterId, weapon, startPos, dir, initialSpeedMS, velocityPct,
    isSubmunition = false, homing, hopsRemaining, tunnelStepsRemaining,
  }) {
    const speedMS = Number.isFinite(initialSpeedMS)
      ? initialSpeedMS
      : computeMuzzleSpeedMS(velocityPct, getSurfaceGravity(), topology);

    const launchOffset = isSubmunition ? 0.15 : 1.35;
    const px = startPos[0] + dir[0] * launchOffset;
    const py = startPos[1] + dir[1] * launchOffset;
    const pz = startPos[2] + dir[2] * launchOffset;

    return {
      id: projId,
      shooterId,
      weaponId: weapon.id,
      behavior: weapon.behavior || "ballistic",
      isSubmunition: Boolean(isSubmunition),
      homing: Boolean(homing),
      rolling: false,
      rollAgeS: 0,
      maxRollS: weapon.maxRollS || 4.5,
      hopsRemaining:
        Number.isInteger(hopsRemaining)
          ? hopsRemaining
          : weapon.behavior === "leapfrog" && !isSubmunition
            ? (weapon.hopsRemaining ?? 2)
            : 0,
      tunnelStepsRemaining:
        Number.isInteger(tunnelStepsRemaining)
          ? tunnelStepsRemaining
          : weapon.behavior === "digger" && !isSubmunition
            ? (weapon.tunnelSteps ?? 3)
            : 0,
      pos: [px, py, pz],
      posDs: [splitF64ToDs(px), splitF64ToDs(py), splitF64ToDs(pz)],
      vel: [dir[0] * speedMS, dir[1] * speedMS, dir[2] * speedMS],
      trail: [[px, py, pz]],
      ageS: 0,
      hasSplit: isSubmunition || weapon.behavior !== "mirv",
      splitDelayS: 0.85,
      colorHex: weapon.projectileColorHex,
      trailColorHex: weapon.trailColorHex,
      alive: true,
    };
  }

  function shouldSplit(proj) {
    const radialVel = topology === "terrain" ? proj.vel[1] : dot3(proj.vel, normalize3(proj.pos));
    return (proj.ageS >= 0.45 && radialVel <= 0.6) || proj.ageS >= 1.15;
  }

  function advanceInWorld(pos, vel, dt) {
    const center = topology === "terrain" ? [pos[0], pos[1] - PLANET_RADIUS_M, pos[2]] : null;
    advanceBody(pos, vel, dt, getGravitationalParameterGM(), center);
  }

  // Rollers and liquid pools share a sliding contact constraint. Measure
  // the local slope from the deformed surface, then remove only the normal
  // component of ULG's free step before snapping to the new ground height.
  function slideAlongSurface(body, dt, clearance, drag) {
    const { pos, vel } = body;
    const sphere = topology === "sphere";
    const up = sphere ? normalize3(pos) : [0, 1, 0];
    const axis = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const right = normalize3(cross3(up, axis));
    const forward = cross3(up, right);
    function slope(tangent) {
      const height = (step) => {
        const point = pos.map((v, i) => v + tangent[i] * step);
        return sphere ? sampleSurfaceAtDirection(point).groundRadius
          : sampleTerrainAtXZ(point[0], point[2]).surfaceY;
      };
      return (height(0.4) - height(-0.4)) / 0.8;
    }
    const dx = slope(right);
    const dz = slope(forward);
    const normal = normalize3(up.map((v, i) => v - dx * right[i] - dz * forward[i]));
    const damping = Math.exp(-drag * dt);
    for (let i = 0; i < 3; i++) vel[i] *= damping;
    advanceInWorld(pos, vel, dt);
    const normalSpeed = dot3(vel, normal);
    for (let i = 0; i < 3; i++) {
      vel[i] -= normal[i] * normalSpeed;
      pos[i] -= normal[i] * normalSpeed * dt;
    }
    body.pos = projectToSurface(pos, clearance, { includeBuildings: false }).position;
  }

  function advanceShell(proj, players, dt) {
    const [px, py, pz] = proj.pos;
    let ax = windVec[0] * 0.28;
    let ay = 0;
    let az = windVec[2] * 0.28;

    // Mag Deflector shields repel incoming enemy shells!
    for (let p = 0; p < players.length; p += 1) {
      const pl = players[p];
      if (!pl || pl.alive === false || pl.id === proj.shooterId) continue;
      if (pl.shieldType !== "mag" || (pl.shieldHp || 0) <= 0 || !Array.isArray(pl.position)) continue;
      const dx = px - pl.position[0];
      const dy = py - pl.position[1];
      const dz = pz - pl.position[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 0.2 && dist < 9.5) {
        const strength = 36.0 * (1 - dist / 9.5);
        ax += (dx / dist) * strength;
        ay += (dy / dist) * strength;
        az += (dz / dist) * strength;
      }
    }

    // Heat Guidance gently curves shell toward closest enemy tank!
    if (proj.homing && proj.ageS > 0.25) {
      let bestDist = Infinity;
      let bestTarget = null;
      for (let p = 0; p < players.length; p += 1) {
        const pl = players[p];
        if (!pl || pl.alive === false || pl.id === proj.shooterId || !Array.isArray(pl.position)) continue;
        const d = len3(pl.position[0] - px, pl.position[1] - py, pl.position[2] - pz);
        if (d < bestDist) {
          bestDist = d;
          bestTarget = pl;
        }
      }
      if (bestTarget && bestDist > 0.5 && bestDist < 55) {
        const toX = (bestTarget.position[0] - px) / bestDist;
        const toY = (bestTarget.position[1] - py) / bestDist;
        const toZ = (bestTarget.position[2] - pz) / bestDist;
        ax += toX * 14.0;
        ay += toY * 14.0;
        az += toZ * 14.0;
      }
    }

    proj.vel[0] += ax * dt;
    proj.vel[1] += ay * dt;
    proj.vel[2] += az * dt;
    advanceInWorld(proj.pos, proj.vel, dt);
    for (let i = 0; i < 3; i++) proj.posDs[i] = splitF64ToDs(proj.pos[i]);
  }

  function shellContact(proj, players) {
    const [nx, ny, nz] = proj.pos;
    // Direct player collision
    let hitEntity = null;
    for (let p = 0; p < players.length; p += 1) {
      const pl = players[p];
      if (!pl || pl.alive === false || !Array.isArray(pl.position)) continue;
      if (pl.id === proj.shooterId && proj.ageS < 0.75) continue;
      if (len3(nx - pl.position[0], ny - pl.position[1], nz - pl.position[2]) < TANK_RADIUS_M + 0.8) {
        hitEntity = { kind: "player", id: pl.id };
        break;
      }
    }

    // Direct target collision
    if (!hitEntity) {
      for (let t = 0; t < targets.length; t += 1) {
        const tgt = targets[t];
        if (!tgt.alive) continue;
        if (len3(nx - tgt.position[0], ny - tgt.position[1], nz - tgt.position[2]) < TARGET_RADIUS_M + 1.15) {
          hitEntity = { kind: "target", id: tgt.id };
          break;
        }
      }
    }

    // Surface / building collision
    let hitSurface = false;
    let impactPos = [nx, ny, nz];
    if (topology === "terrain") {
      const surf = sampleTerrainAtXZ(nx, nz, { includeBuildings: true });
      if (ny <= surf.surfaceY + 0.35) {
        hitSurface = true;
        impactPos = [nx, surf.surfaceY, nz];
      }
    } else {
      const r = len3(nx, ny, nz);
      const dir = normalize3([nx, ny, nz]);
      const surf = sampleSurfaceAtDirection(dir);
      if (r <= surf.radius + 0.42) {
        hitSurface = true;
        impactPos = [dir[0] * surf.radius, dir[1] * surf.radius, dir[2] * surf.radius];
      } else if (structures.hitTest(proj.pos)) {
        // Shells meet real walls, so a hole blown in a tower can be shot through.
        hitSurface = true;
      }
    }
    return { hitSurface, hitEntity, impactPos };
  }

  // Predict only the first leg. No sequence IDs, callbacks, RNG or live
  // particles are consumed. Other players retain their current poses.
  function predictTrajectory({
    origin, direction, velocityPct, shooterId = "local", weaponId = "missile",
    homing = false, players = [], samples = 64,
  }) {
    const weapon = getWeaponSpec(weaponId);
    if (weapon.behavior === "laser") {
      const ray = traceLaser({ origin, direction, shooterId, weaponId, players });
      return { points: [ray.start, ray.hitPos], contact: ray.didHit };
    }
    const shell = createShell({
      shooterId, weapon, startPos: origin, dir: normalize3(direction), velocityPct, homing,
    });
    const points = [[...shell.pos]];
    // Keep every third position for drawing, but test contact every tick.
    for (let i = 1; i <= (samples - 1) * 3; i++) {
      shell.ageS += PHYSICS_DT;
      if (!shell.hasSplit && shouldSplit(shell)) break;
      advanceShell(shell, players, PHYSICS_DT);
      const hit = shellContact(shell, players);
      if (hit.hitSurface || hit.hitEntity) {
        points.push(hit.impactPos);
        return { points, contact: true };
      }
      if (i % 3 === 0) points.push([...shell.pos]);
    }
    return { points, contact: false };
  }

  // Integrate local and AI tanks against the same ULG field. The contact
  // constraint removes inward motion at a roof or the deformed crust.
  function stepTank(state, dt, { drive = [0, 0, 0], hasChute = false } = {}) {
    const sphere = topology === "sphere";
    const pos = [...state.position];
    const height = (p) => sphere ? Math.hypot(...p) : p[1];
    const start = height(pos);
    const up = sphere ? normalize3(pos) : [0, 1, 0];
    const speed = 7.2 * (preset.movementSpeedMultiplier || 1);
    const motor = drive.map((x) => x * speed);
    const velocity = state.velocity ? [...state.velocity] : [0, 0, 0];
    const vertical = dot3(velocity, up);
    const drop = (state.takeoff ?? start) - start;
    const chute = state.chute || (hasChute && drop > 2.2 && vertical < -2);
    for (let i = 0; i < 3; i++) {
      // Damp the lateral part of a shock impulse independently of the engine.
      const tangent = velocity[i] - vertical * up[i];
      velocity[i] = tangent * Math.exp(-4 * dt) + motor[i]
        + up[i] * (chute ? Math.max(vertical, -3.4) : vertical);
    }
    advanceInWorld(pos, velocity, dt);
    const distance = Math.hypot(...motor) * dt;
    for (let i = 0; i < 3; i++) velocity[i] -= motor[i];
    let support = projectToSurface(pos);
    const sea = preset.seaRadius;
    const deep = sphere && Number.isFinite(sea) && support.surface.radius < sea - 0.15;
    const blocked = height(support.position) > start + 2.4 || (distance > 0 && deep);
    if (blocked) {
      const rise = height(pos) - start;
      const v = dot3(velocity, up);
      for (let i = 0; i < 3; i++) {
        pos[i] = state.position[i] + up[i] * rise;
        velocity[i] = up[i] * v;
      }
      support = projectToSurface(pos);
    }
    const downSpeed = -dot3(velocity, support.normal);
    const landed = height(pos) <= height(support.position) && downSpeed >= 0;
    const position = landed ? support.position : pos;
    if (landed) {
      for (let i = 0; i < 3; i++) velocity[i] += downSpeed * support.normal[i];
    }
    const drowned = sphere
      ? Number.isFinite(sea) && height(position) - TANK_RADIUS_M < sea - 0.38
      : position[1] <= (preset.seaLevelY ?? -4.2) + 0.45;
    return {
      position, velocity, takeoff: landed ? null : Math.max(start, state.takeoff ?? start),
      chute: Boolean(chute && !landed), usedChute: Boolean(chute && landed),
      distance: blocked ? 0 : distance, drowned,
      damage: landed && !chute && downSpeed > 10.5 ? Math.round((downSpeed - 9.5) * 4.5) : 0,
    };
  }

  function applyTankImpulse(state, knockback) {
    const velocity = state.velocity || [0, 0, 0];
    return { ...state, velocity: velocity.map((v, i) => v + knockback[i]) };
  }

  /**
   * Advance the simulation by `dtS` seconds:
   *  - Thermal crater cooling
   *  - Ballistic `sf64` projectiles (gravity + 3D wind + Mag Deflector + Heat Guidance + MIRV + Rollers)
   *  - Flowing Napalm pools
   *  - Ejecta particles & laser beam fadeouts
   */
  function getThermalCoolingRate() {
    return clamp(
      ((material.kTh || 10) / Math.max(1e4, (material.rho0 || 4000) * (material.cp || 600))) * 2200,
      0.014,
      0.14,
    );
  }

  function step(dtS = PHYSICS_DT, { players = [] } = {}) {
    const dt = clamp(Number(dtS) || PHYSICS_DT, 1e-4, 0.05);
    const GM = getGravitationalParameterGM();
    simTimeS += dt;
    tickCount += 1;

    // 1. Thermal crater cooling
    const alphaTherm = getThermalCoolingRate();
    let cooledAny = false;
    for (let i = 0; i < craters.length; i += 1) {
      if (craters[i].thermalDecay > 0.04) {
        craters[i].thermalDecay = Math.max(0.04, craters[i].thermalDecay * Math.exp(-alphaTherm * dt));
        cooledAny = true;
      }
    }
    if (cooledAny && tickCount % 30 === 0) {
      updateDbspSectorSet();
    }

    // 2. Fade laser beams
    for (let i = laserBeams.length - 1; i >= 0; i -= 1) {
      laserBeams[i].ageS += dt;
      if (laserBeams[i].ageS >= laserBeams[i].maxAgeS) {
        laserBeams.splice(i, 1);
      }
    }

    // 3. Respawn & collect fuel pods
    for (let i = 0; i < fuelPods.length; i += 1) {
      const pod = fuelPods[i];
      if (!pod.active && simTimeS >= pod.respawnAtS) pod.active = true;
      if (!pod.active) continue;
      for (let p = 0; p < players.length; p += 1) {
        const pl = players[p];
        if (!pl || pl.alive === false || !Array.isArray(pl.position)) continue;
        if (len3(pl.position[0] - pod.position[0], pl.position[1] - pod.position[1], pl.position[2] - pod.position[2]) < TANK_RADIUS_M + FUEL_POD_RADIUS_M + 0.6) {
          pod.active = false;
          pod.respawnAtS = simTimeS + 20.0;
          if (typeof onFuelPodCollected === "function") {
            onFuelPodCollected({ podId: pod.id, playerId: pl.id, fuelAmount: pod.fuelAmount });
          }
          break;
        }
      }
    }

    const impacts = [];

    // 4. Advance active projectiles
    for (let i = projectiles.length - 1; i >= 0; i -= 1) {
      const proj = projectiles[i];
      if (!proj.alive) {
        projectiles.splice(i, 1);
        continue;
      }
      proj.ageS += dt;

      // MIRV & Death's Head split near apex or timer!
      if (!proj.hasSplit) {
        if (shouldSplit(proj)) {
          proj.hasSplit = true;
          const spec = getWeaponSpec(proj.weaponId);
          const velNorm = normalize3(proj.vel);
          const speed = Math.max(6.0, len3(proj.vel[0], proj.vel[1], proj.vel[2]));
          const ref = Math.abs(velNorm[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
          const p1 = normalize3(cross3(velNorm, ref));
          const p2 = normalize3(cross3(velNorm, p1));
          const count = spec.splitCount || 5;
          const spread = spec.splitSpread || 0.22;
          const subWeapon = proj.weaponId === "deaths-head" ? "baby-nuke" : "missile";

          for (let s = 0; s < count; s += 1) {
            const ang = (s / count) * Math.PI * 2;
            const ringScale = s === 0 && count >= 9 ? 0.0 : spread;
            const subDir = normalize3([
              velNorm[0] + (p1[0] * Math.cos(ang) + p2[0] * Math.sin(ang)) * ringScale,
              velNorm[1] + (p1[1] * Math.cos(ang) + p2[1] * Math.sin(ang)) * ringScale,
              velNorm[2] + (p1[2] * Math.cos(ang) + p2[2] * Math.sin(ang)) * ringScale,
            ]);
            spawnProjectile({
              id: `${proj.id}-sub-${s}`,
              shooterId: proj.shooterId,
              weaponId: subWeapon,
              origin: proj.pos,
              direction: subDir,
              initialSpeedMS: speed * 1.03,
              isSubmunition: true,
            });
          }
          proj.alive = false;
          projectiles.splice(i, 1);
          continue;
        }
      }

      // Ground-hugging Roller / Heavy Roller downhill physics!
      if (proj.rolling) {
        proj.rollAgeS += dt;
        const flat = topology === "terrain";
        slideAlongSurface(proj, dt, 0.45, flat ? 0.35 : 0.3);
        let detonateRoller = proj.rollAgeS >= proj.maxRollS ||
          (proj.rollAgeS > 0.6 && Math.hypot(...proj.vel) < (flat ? 1.1 : 1.2)) ||
          (flat && proj.pos[1] < (preset.seaLevelY ?? -4.2) + 0.2);

        proj.posDs = [splitF64ToDs(proj.pos[0]), splitF64ToDs(proj.pos[1]), splitF64ToDs(proj.pos[2])];
        if (tickCount % 2 === 0) {
          proj.trail.push([proj.pos[0], proj.pos[1], proj.pos[2]]);
          if (proj.trail.length > 36) proj.trail.shift();
        }

        // Check proximity to enemy tanks while rolling
        let hitEnt = null;
        for (let p = 0; p < players.length; p += 1) {
          const pl = players[p];
          if (!pl || pl.alive === false || !Array.isArray(pl.position)) continue;
          if (pl.id === proj.shooterId && proj.ageS < 1.0) continue;
          if (len3(proj.pos[0] - pl.position[0], proj.pos[1] - pl.position[1], proj.pos[2] - pl.position[2]) < TANK_RADIUS_M + 1.0) {
            hitEnt = { kind: "player", id: pl.id };
            detonateRoller = true;
            break;
          }
        }

        if (detonateRoller) {
          impacts.push(
            resolveImpact({
              projectileId: proj.id,
              shooterId: proj.shooterId,
              weaponId: proj.weaponId,
              impactPos: [...proj.pos],
              hitEntity: hitEnt,
              players,
              proj,
            }),
          );
          proj.alive = false;
          projectiles.splice(i, 1);
        }
        continue;
      }

      advanceShell(proj, players, dt);
      const [nx, ny, nz] = proj.pos;
      if (tickCount % 2 === 0) {
        proj.trail.push([nx, ny, nz]);
        if (proj.trail.length > 42) proj.trail.shift();
      }

      // Bounds / timeout check
      const outOfBounds =
        topology === "terrain"
          ? Math.abs(nx) > TERRAIN_HALF_SPAN_M * 1.45 ||
            Math.abs(nz) > TERRAIN_HALF_SPAN_M * 1.45 ||
            ny < (preset.seaLevelY ?? -4.2) - 4.0
          : len3(nx, ny, nz) > 170;
      if (outOfBounds || proj.ageS > 24) {
        proj.alive = false;
        projectiles.splice(i, 1);
        continue;
      }

      const { hitSurface, hitEntity, impactPos } = shellContact(proj, players);
      if (hitEntity || hitSurface) {
        // Roller switches into downhill rolling mode on first surface contact!
        if (proj.behavior === "roller" && !hitEntity && !proj.rolling) {
          proj.rolling = true;
          const up = topology === "sphere" ? normalize3(impactPos) : [0, 1, 0];
          const radial = dot3(proj.vel, up);
          proj.pos = impactPos.map((x, i) => x + up[i] * 0.45);
          proj.vel = proj.vel.map((v, i) => (v - radial * up[i]) * 0.55);
          continue;
        }

        impacts.push(
          resolveImpact({
            projectileId: proj.id,
            shooterId: proj.shooterId,
            weaponId: proj.weaponId,
            impactPos,
            hitEntity,
            players,
            proj,
          }),
        );
        proj.alive = false;
        projectiles.splice(i, 1);
      }
    }

    // 5. Advance flowing Napalm liquid fire pools
    for (let i = napalmPools.length - 1; i >= 0; i -= 1) {
      const pool = napalmPools[i];
      pool.ageS += dt;
      if (pool.ageS >= pool.maxLifeS) {
        napalmPools.splice(i, 1);
        continue;
      }
      slideAlongSurface(pool, dt, 0.3, topology === "terrain" ? 1.6 : 1.4);

      // Burn nearby tanks at ~4 Hz
      if (tickCount % 15 === 0 && typeof onNapalmTick === "function") {
        for (let p = 0; p < players.length; p += 1) {
          const pl = players[p];
          if (!pl || pl.alive === false || !Array.isArray(pl.position)) continue;
          const d = len3(pl.position[0] - pool.pos[0], pl.position[1] - pool.pos[1], pl.position[2] - pool.pos[2]);
          if (d <= pool.radiusM + TANK_RADIUS_M) {
            onNapalmTick({
              victimId: pl.id,
              attackerId: pool.shooterId,
              weaponId: pool.weaponId,
              damage: Math.max(3, Math.round(pool.dps * 0.25)),
            });
          }
        }
      }
    }

    // 6. Advance active-zone ULG 2.0 MLS-MPM continuum blast cloud & Helmholtz shock fronts
    mpmBlast.step(dt, {
      sampleGroundRadius: (d) =>
        topology === "terrain"
          ? PLANET_RADIUS_M
          : sampleSurfaceAtDirection(d, { includeBuildings: false }).groundRadius,
      seaRadius: topology === "sphere" ? preset.seaRadius : null,
      isLavaSea: Boolean(preset.isLavaSea),
      windVec,
      gravityGM: GM,
      hasAtmosphere: preset.maxWindMS > 0,
    });

    // 7. Loose structure: falling floors, toppling towers, wrecks
    checkFootings();
    structures.step(dt, players);

    const mpmCount = mpmBlast.getParticles().length;
    const shockCount = mpmBlast.getShockFronts().length;

    return {
      simTimeS,
      tickCount,
      impacts,
      terrainVersion,
      buildingVersion,
      activeProjectiles: projectiles.length,
      activeNapalm: napalmPools.length,
      activeEjecta: mpmCount,
      activeShockFronts: shockCount,
      isSettled: projectiles.length === 0 && napalmPools.length === 0 && laserBeams.length === 0
        && !structures.isMoving(),
    };
  }

  /**
   * Build validated ULG 2.0 read-only `ViewFrameDescriptor` (`@ulg-view/renderContract.js`).
   * Includes full MLS-MPM continuum blast particles (real `pos`, `vel`, `tempK`, `phase`,
   * `radius`, `pressurePa`, `rho`, `matId`) so the renderer can drive particles purely
   * from validated read-only ULG snapshots.
   */
  function buildReadOnlyViewFrame({ players = [], camera = null } = {}) {
    const aliveTargets = targets.filter((t) => t.alive);
    const mpmParticles = mpmBlast.getParticles();
    const totalCount = Math.max(
      1,
      players.length +
        aliveTargets.length +
        projectiles.length +
        napalmPools.length +
        mpmParticles.length,
    );

    const positions = new Float32Array(totalCount * 3);
    const velocities = new Float32Array(totalCount * 3);
    const temperatures = new Float32Array(totalCount);
    const phases = new Uint8Array(totalCount);
    const radii = new Float32Array(totalCount);
    const pressures = new Float32Array(totalCount);
    const densities = new Float32Array(totalCount);
    const materialIds = new Uint16Array(totalCount);

    let cursor = 0;
    const writeItem = (
      pos,
      vel,
      tempK,
      phase,
      radius,
      matId,
      pressurePa = 101325,
      density = material.rho0 || 4000,
    ) => {
      positions[cursor * 3 + 0] = pos[0];
      positions[cursor * 3 + 1] = pos[1];
      positions[cursor * 3 + 2] = pos[2];
      velocities[cursor * 3 + 0] = vel[0];
      velocities[cursor * 3 + 1] = vel[1];
      velocities[cursor * 3 + 2] = vel[2];
      temperatures[cursor] = Math.max(1, Number(tempK) || preset.ambientTempK);
      phases[cursor] = phase;
      radii[cursor] = Math.max(0.04, Number(radius) || 0.25);
      pressures[cursor] = Number.isFinite(pressurePa) ? pressurePa : 101325;
      densities[cursor] = Math.max(1, Number(density) || material.rho0 || 4000);
      materialIds[cursor] = matId;
      cursor += 1;
    };

    for (const pl of players) {
      if (!pl || !Array.isArray(pl.position)) continue;
      writeItem(
        pl.position,
        pl.velocity || [0, 0, 0],
        preset.ambientTempK + 40,
        ULG_PHASE_CODES.SOLID,
        TANK_RADIUS_M,
        1,
        101325,
        tankArmorMaterial.rho0 || 2520,
      );
    }
    for (const tgt of aliveTargets) {
      writeItem(
        tgt.position,
        [0, 0, 0],
        preset.ambientTempK + 80,
        ULG_PHASE_CODES.CRYSTAL,
        TARGET_RADIUS_M,
        3,
        101325,
        material.rho0 || 3000,
      );
    }
    for (const proj of projectiles) {
      writeItem(proj.pos, proj.vel, 2800, ULG_PHASE_CODES.PLASMA, 0.5, 1, 5e6, 7870);
    }
    for (const pool of napalmPools) {
      writeItem(
        pool.pos,
        pool.vel,
        pool.tempK || 2100,
        ULG_PHASE_CODES.LIQUID,
        pool.radiusM * 0.5,
        4,
        2e5,
        1940,
      );
    }

    const mpmOffset = cursor;
    for (let i = 0; i < mpmParticles.length; i += 1) {
      const p = mpmParticles[i];
      const visualRadius = Math.max(0.05, p.radius * (0.35 + 0.65 * p.life));
      writeItem(
        p.pos,
        p.vel,
        p.tempK,
        p.phase,
        visualRadius,
        p.matId || 0,
        p.pressurePa,
        p.rho,
      );
    }

    if (cursor === 0) {
      writeItem([0, 4, 0], [0, 0, 0], preset.ambientTempK, ULG_PHASE_CODES.SOLID, 0.5, 1);
    }

    const mpmStats = mpmBlast.getStats();
    const descriptor = createViewFrameDescriptor({
      frameIndex: tickCount,
      particleCount: cursor,
      positions: positions.subarray(0, cursor * 3),
      velocities: velocities.subarray(0, cursor * 3),
      temperatures: temperatures.subarray(0, cursor),
      phases: phases.subarray(0, cursor),
      radii: radii.subarray(0, cursor),
      pressures: pressures.subarray(0, cursor),
      densities: densities.subarray(0, cursor),
      materialIds: materialIds.subarray(0, cursor),
      opticalDescriptors,
      soundSpeedMS: Math.max(50, mpmStats.lastSoundSpeedMS || hugoniot.c0 || 1480),
      camera: camera || {
        position: [0, 35, 65],
        target: [0, 0, 0],
        up: [0, 1, 0],
        fovYDeg: 62,
        near: 0.1,
        far: 1000,
      },
      bounds: { min: [-90, -50, -90], max: [90, 90, 90] },
      timeS: simTimeS,
      dtS: 1 / 60,
      metadata: {
        sourceApp: "go-ballistic-ulg2",
        engine: "ulg2-mls-mpm+hugoniot+helmholtz",
        coordinateUnits: "m",
      },
    });
    const validation = validateViewFrameDescriptor(descriptor);
    return {
      descriptor,
      validation,
      mpmSlice: { offset: mpmOffset, count: mpmParticles.length },
    };
  }

  function reset({
    planetId: nextPlanetId = activePlanetId,
    materialProfile: nextProfile = null,
    seed: nextSeed = matchSeed,
    mode: nextMode = gameMode,
    roomId: nextRoomId = currentRoomId,
    targetCount: nextTargetCount = targetCount,
  } = {}) {
    activePlanetId = PLANET_PRESETS[nextPlanetId] ? nextPlanetId : "metro-city";
    preset = getPlanetPreset(activePlanetId);
    topology = preset.topology || "sphere";
    syncMaterialBundle(nextProfile);
    matchSeed = (Number(nextSeed) >>> 0) || 20261222;
    gameMode = nextMode;
    currentRoomId = String(nextRoomId || "local");

    craters.length = 0;
    craterIds.clear();
    projectiles.length = 0;
    napalmPools.length = 0;
    laserBeams.length = 0;
    mpmBlast.reset(preset.ambientTempK);
    activeSectorZSet = zsetEmpty();
    lastSectorDelta = zsetEmpty();
    dbspEpoch = 0;
    simTimeS = 0;
    tickCount = 0;
    terrainVersion += 1;

    continuumOp = createContinuumOperator({
      scenario: `go-ballistic:${activePlanetId}`,
      engine: "eshkol-sse1",
      particles: 32,
      material,
      conservationTol: 1e-3,
    });
    lastReceipt = continuumOp.getReceipt();

    rollWind(matchSeed ^ 0x7711dd);
    generateBuildings(matchSeed);
    if (gameMode === "solo" || gameMode === "coop") {
      generateTargets(nextTargetCount, matchSeed);
    } else {
      targets.length = 0;
    }
    generateFuelPods(gameMode === "pvp" ? 5 : 3, matchSeed);
  }

  function getTelemetry() {
    let peakTempK = preset.ambientTempK;
    for (let i = 0; i < craters.length; i += 1) {
      const t = preset.ambientTempK + (craters[i].tempK - preset.ambientTempK) * craters[i].thermalDecay;
      if (t > peakTempK) peakTempK = t;
    }
    const mpmStats = mpmBlast.getStats();
    return {
      schema: ULG_OBLITERATE_SCHEMA,
      abiVersion: ULG_ABI_VERSION,
      abiFingerprint: ULG_ABI_FINGERPRINT,
      planetId: activePlanetId,
      planetName: preset.name,
      topology,
      biome: preset.biome,
      materialSymbol: material.symbol || preset.materialSymbol,
      buildingMaterialSymbol: buildingMaterial.symbol || preset.buildingMaterialSymbol || preset.materialSymbol,
      seaMaterialSymbol: seaMaterial.symbol || preset.seaMaterialSymbol || "H2O",
      armorMaterialSymbol: tankArmorMaterial.symbol || "B4C",
      shieldCoilSymbol: shieldCoilMaterial.symbol || "REBCO",
      hugoniotC0MS: Math.round(hugoniot.c0 || 0),
      gravityMS2: getSurfaceGravity(),
      windVec: [...windVec],
      windSpeedMS: Math.hypot(windVec[0], windVec[2]),
      windHeadingDeg: ((Math.atan2(windVec[0], -windVec[2]) * 180) / Math.PI + 360) % 360,
      ambientTempK: preset.ambientTempK,
      peakCraterTempK: Math.round(Math.max(peakTempK, mpmStats.peakRecordedTempK || peakTempK)),
      peakShockGPa: mpmStats.peakRecordedShockGPa,
      soundSpeedMS: mpmStats.lastSoundSpeedMS,
      craterCount: craters.length,
      intactBuildings: buildings.filter((b) => b.intactFloors > 0).length,
      totalBuildings: buildings.length,
      projectileCount: projectiles.length,
      napalmCount: napalmPools.length,
      ejectaCount: mpmStats.activeParticles,
      activeShockFronts: mpmStats.activeShockFronts,
      mpmStats,
      aliveTargetCount: targets.filter((t) => t.alive).length,
      dbspEpoch,
      activeHotSectors: zsetSize(activeSectorZSet),
      activeSectorKeys: zsetEntries(activeSectorZSet).map(([, row]) => row.sectorId),
      lastSectorDeltaSize: zsetSize(lastSectorDelta),
      receipt: lastReceipt,
      terrainVersion,
      buildingVersion,
    };
  }

  // Initial setup
  rollWind(matchSeed ^ 0x7711dd);
  generateBuildings(matchSeed);
  if (gameMode === "solo" || gameMode === "coop") {
    generateTargets(targetCount, matchSeed);
  }
  generateFuelPods(gameMode === "pvp" ? 5 : 3, matchSeed);

  return {
    getPlanetId: () => activePlanetId,
    getTopology: () => topology,
    getPreset: () => preset,
    getMaterial: () => material,
    getBuildingMaterial: () => buildingMaterial,
    getSeaMaterial: () => seaMaterial,
    getTankArmorMaterial: () => tankArmorMaterial,
    getHugoniot: () => hugoniot,
    getMaterialTable: () => [material, tankArmorMaterial, buildingMaterial, seaMaterial],
    getSurfaceGravity,
    getWind: () => [...windVec],
    setWind,
    rollWind,
    getCraters: () => craters,
    getBuildings: () => buildings,
    getStructureBodies: () => structures.getBodies(),
    takeStructureEvents: () => structures.takeEvents(),
    addWreck: (spec) => structures.addWreck(spec),
    getProjectiles: () => projectiles,
    getNapalmPools: () => napalmPools,
    getLaserBeams: () => laserBeams,
    getEjecta: () => mpmBlast.getParticles(),
    getShockFronts: () => mpmBlast.getShockFronts(),
    getBlastPlumes: () => mpmBlast.getPlumes(),
    setBlastDetail: (scale) => mpmBlast.setDetail(scale),
    getSimTimeS: () => simTimeS,
    getThermalCoolingRate,
    getMpmStats: () => mpmBlast.getStats(),
    getTargets: () => targets,
    getFuelPods: () => fuelPods,
    getTerrainVersion: () => terrainVersion,
    getBuildingVersion: () => buildingVersion,
    sampleSurfaceAtDirection,
    sampleSurfaceNormalAtDirection,
    sampleTerrainAtXZ,
    projectToSurface,
    getSpawnForSlot,
    applyCraterStamp,
    applyBuildingStateList,
    damageBuildingsAt,
    detonateAt: ({ position, weaponId, shooterId, players = [] }) => resolveImpact({
      projectileId: `burst-${projectileSeq++}`, shooterId, weaponId, impactPos: [...position], players,
    }),
    spawnProjectile,
    predictTrajectory,
    stepTank,
    applyTankImpulse,
    fireLaserBeam,
    destroyTargetById,
    evaluateBlastDamage,
    step,
    reset,
    buildReadOnlyViewFrame,
    getTelemetry,
    exportCraterLedger: () =>
      craters.map((c) => ({
        id: c.id,
        dir: [...c.dir],
        worldPos: [...c.worldPos],
        isDirtAdd: Boolean(c.isDirtAdd),
        weaponId: c.weaponId,
        shooterId: c.shooterId,
        radiusM: c.radiusM,
        depthM: c.depthM,
        rimM: c.rimM,
        tempK: c.tempK,
        melt: c.melt,
        char: c.char,
        createdAtS: c.createdAtS,
      })),
    exportBuildingStates: () =>
      buildings.map((b) => ({ id: b.id, intactFloors: b.intactFloors, cells: encodeCells(b) })),
  };
}
