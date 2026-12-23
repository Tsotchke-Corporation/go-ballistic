/**
 * ULG 2.0 Authenticated Multi-World Material Catalog
 *
 * Loads ULG 2.0's SHA-256 authenticated binary material bank (`ULGMB01`,
 * `vendor/ulg/ulg-core/pkg/materials.ulgmb01`) through `OpfsMaterialBank`
 * (`@ulg-core/pkg/opfsMaterialBank.js`) and computes physical spectral PBR
 * reflectance via `evaluateOpticalRgbBands` (`@ulg-view/renderContract.js`).
 *
 * Supports 8 Full 360° Tiny Spherical Planets:
 *  - 3 Urban & Citadel Worlds (Neo-Metropolis, Alpine Citadel, Orbital Foundry)
 *    with 360° continents, mountains, spherical ocean/molten-slag shells & dense radial skylines
 *  - 5 Deep-Space Orbital Worlds (Obsidian Iron, Ferric Mars, Cryo-Ice Europa, Volcanic Io, Lunar Regolith)
 */

import { OpfsMaterialBank } from "@ulg-core/pkg/opfsMaterialBank.js";
import { DEFAULT_IRON_ROW } from "@ulg-core/pkg/operators.js";
import {
  createStandardOpticalDescriptors,
  evaluateOpticalRgbBands,
} from "@ulg-view/renderContract.js";
import {
  SCORCHED_WEAPONS,
  SCORCHED_WEAPON_LIST,
  getWeaponById,
} from "./scorchedArsenal.js";

export const PLANET_PRESETS = Object.freeze({
  // === 360° CITY, CITADEL & FOUNDRY TINY PLANETS ===
  "metro-city": Object.freeze({
    id: "metro-city",
    name: "Neo-Metropolis",
    subtitle: "360° Cyber Skyline Planet",
    category: "urban",
    topology: "sphere",
    biome: "city",
    materialSymbol: "Concrete",
    opticalId: "silicon-crystal",
    gravityMultiplier: 1.0,
    maxWindMS: 14,
    ambientTempK: 294,
    movementSpeedMultiplier: 1.15,
    baseColorHex: 0x2d384a,
    rimColorHex: 0x627896,
    accentColorHex: 0x00e5ff,
    lavaColorHex: 0xff6d00,
    skyColorHex: 0x070c1e,
    skyZenithHex: 0x050816,
    skyHorizonHex: 0x201842,
    atmosphereHex: 0x38bdf8,
    seaRadius: 19.35,
    seaColorHex: 0x0c3c66,
    seaEmissiveHex: 0x072442,
    starTintHex: 0xbfe7ff,
    buildingCount: 24,
    description: "Miniature cyber-planet wrapped in 24 destructible radial skyscrapers, neon avenues, and twilight harbor seas.",
  }),
  "alpine-fortress": Object.freeze({
    id: "alpine-fortress",
    name: "Alpine Citadel",
    subtitle: "360° Mountain & Fjord Planet",
    category: "urban",
    topology: "sphere",
    biome: "alpine",
    materialSymbol: "Ballast",
    opticalId: "water-liquid",
    gravityMultiplier: 0.96,
    maxWindMS: 18,
    ambientTempK: 274,
    movementSpeedMultiplier: 1.05,
    baseColorHex: 0x3f7a52,
    rimColorHex: 0xe2eef8,
    accentColorHex: 0x90caf9,
    lavaColorHex: 0xff7043,
    skyColorHex: 0x0c2142,
    skyZenithHex: 0x06132b,
    skyHorizonHex: 0x295f91,
    atmosphereHex: 0x64b5f6,
    seaRadius: 19.45,
    seaColorHex: 0x0d5c8a,
    seaEmissiveHex: 0x083959,
    starTintHex: 0xffffff,
    buildingCount: 16,
    description: "Whole snow-capped alpine globe with 360° jagged ridges, blue fjord oceans, and 16 radial stone citadels.",
  }),
  "orbital-foundry": Object.freeze({
    id: "orbital-foundry",
    name: "Orbital Foundry",
    subtitle: "360° Molten-Slag Forge Planet",
    category: "urban",
    topology: "sphere",
    biome: "foundry",
    materialSymbol: "SerpentiniteSteel",
    opticalId: "iron-alpha",
    gravityMultiplier: 1.12,
    maxWindMS: 10,
    ambientTempK: 345,
    movementSpeedMultiplier: 1.0,
    baseColorHex: 0x3b444f,
    rimColorHex: 0x8795a1,
    accentColorHex: 0xffab00,
    lavaColorHex: 0xff3d00,
    skyColorHex: 0x1a0906,
    skyZenithHex: 0x0c0302,
    skyHorizonHex: 0x4d1d0d,
    atmosphereHex: 0xff7043,
    seaRadius: 19.48,
    seaColorHex: 0xe64a19,
    seaEmissiveHex: 0xff3d00,
    isLavaSea: true,
    starTintHex: 0xffd180,
    buildingCount: 18,
    description: "Armored industrial forge-world plated with steel decks over a glowing spherical molten-slag sea & 18 silos.",
  }),

  // === 360° DEEP-SPACE ORBITAL TINY PLANETS ===
  "obsidian-iron": Object.freeze({
    id: "obsidian-iron",
    name: "Obsidian Iron",
    subtitle: "360° Metallic Planetoid",
    category: "orbital",
    topology: "sphere",
    biome: "iron",
    materialSymbol: "Fe97Ni3",
    opticalId: "iron-alpha",
    gravityMultiplier: 1.0,
    maxWindMS: 9,
    ambientTempK: 295,
    movementSpeedMultiplier: 1.0,
    baseColorHex: 0x3b4961,
    rimColorHex: 0x7c97b8,
    accentColorHex: 0x38bdf8,
    lavaColorHex: 0xff5a1f,
    skyColorHex: 0x050814,
    skyZenithHex: 0x03050d,
    skyHorizonHex: 0x101c3a,
    atmosphereHex: 0x3b82f6,
    starTintHex: 0xc9dcff,
    buildingCount: 16,
    description: "Dense Fe-Ni miniature sphere with tectonic ridges, 16 radial orbital bastions, and incandescent slag craters.",
  }),
  "mars-ferrite": Object.freeze({
    id: "mars-ferrite",
    name: "Ferric Mars",
    subtitle: "360° Red Canyon Planet",
    category: "orbital",
    topology: "sphere",
    biome: "mars",
    materialSymbol: "Fe2O3_enamel",
    opticalId: "iron-alpha",
    gravityMultiplier: 0.48,
    maxWindMS: 16,
    ambientTempK: 220,
    movementSpeedMultiplier: 1.25,
    baseColorHex: 0x994227,
    rimColorHex: 0xe07e55,
    accentColorHex: 0xffab40,
    lavaColorHex: 0xff6b2b,
    skyColorHex: 0x180907,
    skyZenithHex: 0x0d0404,
    skyHorizonHex: 0x451c12,
    atmosphereHex: 0xff6e40,
    starTintHex: 0xffd5c2,
    buildingCount: 14,
    description: "Low Martian gravity, dusty jetstreams, canyon mesas, and 14 radial colony spires for soaring orbital shots.",
  }),
  "europa-ice": Object.freeze({
    id: "europa-ice",
    name: "Cryo-Ice Europa",
    subtitle: "360° Fractured Ice Moon",
    category: "orbital",
    topology: "sphere",
    biome: "ice",
    materialSymbol: "H2O",
    opticalId: "water-liquid",
    gravityMultiplier: 0.34,
    maxWindMS: 7,
    ambientTempK: 135,
    movementSpeedMultiplier: 1.35,
    baseColorHex: 0x7bc4e8,
    rimColorHex: 0xe8f8ff,
    accentColorHex: 0x00e5ff,
    lavaColorHex: 0x18ffff,
    skyColorHex: 0x040d1a,
    skyZenithHex: 0x020710,
    skyHorizonHex: 0x0e2c4a,
    atmosphereHex: 0x45c4ff,
    seaRadius: 19.12,
    seaColorHex: 0x0284c7,
    seaEmissiveHex: 0x0369a1,
    starTintHex: 0xd6f4ff,
    buildingCount: 14,
    description: "Soft H2O cryo-crust over a subsurface ocean with 14 radial research spires and deep crystalline craters.",
  }),
  "volcanic-io": Object.freeze({
    id: "volcanic-io",
    name: "Volcanic Io",
    subtitle: "360° Magma Caldera Planet",
    category: "orbital",
    topology: "sphere",
    biome: "volcanic",
    materialSymbol: "Firebrick",
    opticalId: "silicon-crystal",
    gravityMultiplier: 1.18,
    maxWindMS: 13,
    ambientTempK: 420,
    movementSpeedMultiplier: 0.92,
    baseColorHex: 0x543020,
    rimColorHex: 0xc7692b,
    accentColorHex: 0xff9100,
    lavaColorHex: 0xff3b00,
    skyColorHex: 0x180703,
    skyZenithHex: 0x0e0302,
    skyHorizonHex: 0x4a1909,
    atmosphereHex: 0xff5722,
    seaRadius: 19.38,
    seaColorHex: 0xdd2c00,
    seaEmissiveHex: 0xff3d00,
    isLavaSea: true,
    starTintHex: 0xffccb3,
    buildingCount: 14,
    description: "High-gravity volcanic globe laced with glowing magma lakes, basalt calderas, and 14 radial obsidian towers.",
  }),
  "lunar-ballast": Object.freeze({
    id: "lunar-ballast",
    name: "Lunar Regolith",
    subtitle: "360° Zero-Wind Vacuum Moon",
    category: "orbital",
    topology: "sphere",
    biome: "lunar",
    materialSymbol: "Ballast",
    opticalId: "silicon-crystal",
    gravityMultiplier: 0.28,
    maxWindMS: 0, // True vacuum — zero wind!
    ambientTempK: 190,
    movementSpeedMultiplier: 1.4,
    baseColorHex: 0x767c87,
    rimColorHex: 0xc7cdd8,
    accentColorHex: 0xe2e8f0,
    lavaColorHex: 0xff8c42,
    skyColorHex: 0x030408,
    skyZenithHex: 0x010205,
    skyHorizonHex: 0x0a0d16,
    atmosphereHex: 0x94a3b8,
    starTintHex: 0xffffff,
    buildingCount: 14,
    description: "Pure vacuum (0 wind) and ultra-low gravity with 14 lunar outposts — loop shots completely around the moon!",
  }),
});

export const PLANET_LIST = Object.freeze(Object.values(PLANET_PRESETS));
export const WORLD_ROTATION_ORDER = Object.freeze([
  "metro-city",
  "mars-ferrite",
  "alpine-fortress",
  "europa-ice",
  "orbital-foundry",
  "obsidian-iron",
  "volcanic-io",
  "lunar-ballast",
]);

// Backwards-compatible exports for existing tests & consumers
export const WEAPON_CATALOG = Object.freeze({
  ...SCORCHED_WEAPONS,
  standard: SCORCHED_WEAPONS.missile,
  cluster: SCORCHED_WEAPONS.mirv,
  plasma: SCORCHED_WEAPONS["baby-nuke"],
  seismic: SCORCHED_WEAPONS.digger,
});
export const WEAPON_LIST = SCORCHED_WEAPON_LIST;

const FALLBACK_MATERIALS = Object.freeze({
  Concrete: {
    ...DEFAULT_IRON_ROW,
    symbol: "Concrete",
    name: "Concrete",
    rho0: 2959.2,
    kVol: 2.251e10,
    muShear: 1.079e10,
    yieldSigma: 4.53e7,
    tMelt: 1915.1,
    tBoil: 2702.9,
    cp: 937.0,
    kTh: 0.38,
    dhFus: 428565,
    metallic: 0.02,
    roughness: 0.88,
    albedoRgb: [0.42, 0.44, 0.48],
  },
  Fe97Ni3: {
    ...DEFAULT_IRON_ROW,
    symbol: "Fe97Ni3",
    name: "Fe97Ni3",
    rho0: 7505.8,
    kVol: 1.802e11,
    muShear: 8.651e10,
    yieldSigma: 3.676e8,
    tMelt: 1846.1,
    tBoil: 3594.5,
    cp: 448.1,
    kTh: 34.02,
    dhFus: 363573,
    metallic: 0.98,
    roughness: 0.24,
    albedoRgb: [0.52, 0.54, 0.58],
  },
  Fe2O3_enamel: {
    ...DEFAULT_IRON_ROW,
    symbol: "Fe2O3_enamel",
    name: "Fe2O3_enamel",
    rho0: 5355.3,
    kVol: 2.6e11,
    muShear: 1.251e11,
    yieldSigma: 4.2e8,
    tMelt: 1841,
    tBoil: 3276.2,
    cp: 728.5,
    kTh: 14.87,
    dhFus: 527233,
    metallic: 0.14,
    roughness: 0.34,
    albedoRgb: [0.58, 0.25, 0.16],
  },
  H2O: {
    ...DEFAULT_IRON_ROW,
    symbol: "H2O",
    name: "H2O",
    rho0: 1000,
    kVol: 2.162e9,
    muShear: 3.5e8,
    yieldSigma: 1.8e7,
    tMelt: 273.15,
    tBoil: 373.15,
    cp: 4186,
    kTh: 0.6,
    dhFus: 333550,
    metallic: 0.04,
    roughness: 0.16,
    albedoRgb: [0.65, 0.86, 0.95],
  },
  Firebrick: {
    ...DEFAULT_IRON_ROW,
    symbol: "Firebrick",
    name: "Firebrick",
    rho0: 3573.3,
    kVol: 7.046e10,
    muShear: 3.507e10,
    yieldSigma: 1.473e8,
    tMelt: 2497.5,
    tBoil: 3295.5,
    cp: 926.5,
    kTh: 1.86,
    dhFus: 603627,
    metallic: 0.05,
    roughness: 0.88,
    albedoRgb: [0.42, 0.24, 0.17],
  },
  Ballast: {
    ...DEFAULT_IRON_ROW,
    symbol: "Ballast",
    name: "Ballast",
    rho0: 3974.6,
    kVol: 3.68e10,
    muShear: 1.823e10,
    yieldSigma: 7.66e7,
    tMelt: 2122.1,
    tBoil: 2959.3,
    cp: 888.7,
    kTh: 0.68,
    dhFus: 525527,
    metallic: 0.02,
    roughness: 0.94,
    albedoRgb: [0.45, 0.47, 0.5],
  },
  SerpentiniteSteel: {
    ...DEFAULT_IRON_ROW,
    symbol: "SerpentiniteSteel",
    name: "SerpentiniteSteel",
    rho0: 4733.2,
    kVol: 9.608e10,
    muShear: 4.975e10,
    yieldSigma: 2.468e8,
    tMelt: 1962.4,
    tBoil: 3368.8,
    cp: 600.1,
    kTh: 9.0,
    dhFus: 419249,
    metallic: 0.55,
    roughness: 0.38,
    albedoRgb: [0.28, 0.38, 0.44],
  },
});

let cachedBankPromise = null;
let cachedResolvedBank = null;

export async function loadUlgMaterialBank({
  bytes = null,
  url = "./materials.ulgmb01",
  verifyIntegrity = true,
  forceReload = false,
} = {}) {
  if (!forceReload && !bytes && cachedResolvedBank) {
    return cachedResolvedBank;
  }
  if (!forceReload && !bytes && cachedBankPromise) {
    return cachedBankPromise;
  }

  const loader = (async () => {
    let rawBytes = bytes;
    if (!rawBytes && typeof globalThis.fetch === "function") {
      try {
        const resp = await globalThis.fetch(url);
        if (resp.ok) {
          rawBytes = new Uint8Array(await resp.arrayBuffer());
        }
      } catch {
        rawBytes = null;
      }
    }

    if (rawBytes && rawBytes.byteLength >= 64) {
      // Open via ULG 2.0 OpfsMaterialBank with verified in-memory slice backing
      // (`opfsRoot: {}`) so full header/payload/per-chunk SHA-256 verification runs
      // without cross-tab OPFS writable-lock contention or File-handle invalidation.
      const bank = await OpfsMaterialBank.open({
        bytes: rawBytes,
        filename: "go-ballistic-ulg-materials.ulgmb01",
        opfsRoot: {},
        verifyIntegrity,
      });
      const resolved = {
        bank,
        verified: true,
        source: `ulgmb01:${bank.storageMode}`,
        sha256Hex: bank.sha256Hex,
        recordCount: bank.recordCount,
      };
      if (!bytes) {
        cachedResolvedBank = resolved;
      }
      return resolved;
    }

    return {
      bank: null,
      verified: false,
      source: "fallback-inline",
      sha256Hex: null,
      recordCount: Object.keys(FALLBACK_MATERIALS).length,
    };
  })();

  if (!bytes) {
    cachedBankPromise = loader;
  }
  return loader;
}

export async function resolvePlanetMaterialProfile(planetId = "metro-city", bankHandle = null) {
  const preset = PLANET_PRESETS[planetId] || PLANET_PRESETS["metro-city"];
  const loaded = bankHandle || (await loadUlgMaterialBank());

  let row = FALLBACK_MATERIALS[preset.materialSymbol] || FALLBACK_MATERIALS.Concrete;
  let fromUlgmb01 = false;

  if (loaded?.bank && typeof loaded.bank.getMaterial === "function") {
    try {
      const rec = await loaded.bank.getMaterial(preset.materialSymbol);
      if (rec && Number.isFinite(rec.rho0) && rec.rho0 > 0) {
        row = {
          ...rec,
          yieldSigma: rec.yieldSigma > 1e5 ? rec.yieldSigma : 1.8e7,
          muShear: rec.muShear > 1e5 ? rec.muShear : 3.5e8,
        };
        fromUlgmb01 = true;
      }
    } catch {
      // keep fallback row
    }
  }

  const stdOptics = createStandardOpticalDescriptors();
  const opticalDescriptor =
    stdOptics.find((d) => d.id === preset.opticalId) || stdOptics[1];
  const opticalBands = evaluateOpticalRgbBands(opticalDescriptor);

  return Object.freeze({
    preset,
    material: Object.freeze({ ...row }),
    fromUlgmb01,
    bankSha256Hex: loaded?.sha256Hex || null,
    bankSource: loaded?.source || "fallback-inline",
    bankRecordCount: loaded?.recordCount || 0,
    opticalDescriptor,
    opticalBands,
  });
}

export function getPlanetPreset(planetId) {
  return PLANET_PRESETS[planetId] || PLANET_PRESETS["metro-city"];
}

export function getWeaponSpec(weaponId) {
  return getWeaponById(weaponId);
}
