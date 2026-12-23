/**
 * ULG 2.0 First-Principles Active-Zone MLS-MPM Blast, Fracture, Shockwave & Radiation Engine
 *
 * Drives ALL explosion, shockwave, crater, laser-ablation, structural building fracture,
 * tank shock impulse, and debris continuum dynamics directly from pinned `vendor/ulg`
 * (`ulg2`) operators:
 *  - `@ulg-core/pkg/operators.js`: `eshkolIsoPressure`, `bsplineWeights`,
 *    `stefanTemperature`, `stefanMeltFraction`, `createContinuumOperator`
 *  - `@ulg-core/operators/mpmFullSf64Gpu.js`: `splitF64ToDs`
 *  - `@ulg-core/operators/helmholtzPhaseEosGpu.js`: `evaluateHelmholtzPhaseEosF64`
 *  - `@ulg-src/runtime/material/gruneisenEos.js`: `deriveMieGruneisenShockParams`,
 *    `evaluateMieGruneisenImpactShock`, `evaluateMieGruneisenShockPressure`,
 *    `densityAtTemperature`
 *  - `@ulg-src/runtime/material/radiationClosure.js`: `blackbodyColorSrgb`,
 *    `incandescenceFactor`, `INCANDESCENCE_THRESHOLD_K`
 *  - `@ulg-view/renderContract.js`: `ULG_PHASE_CODES`, `evaluateOpticalRefractiveIndex`
 */

import { detonateCharge } from "./ulgEnergetics.js";
import {
  DEFAULT_IRON_ROW,
  bsplineWeights,
  eshkolIsoPressure,
  stefanMeltFraction,
  stefanTemperature,
} from "@ulg-core/pkg/operators.js";
import { advanceBody } from "./ulgMotion.js";
import { splitF64ToDs } from "@ulg-core/operators/mpmFullSf64Gpu.js";
import { evaluateHelmholtzPhaseEosF64 } from "@ulg-core/operators/helmholtzPhaseEosGpu.js";
import {
  densityAtTemperature,
  evaluateMieGruneisenImpactShock,
  evaluateMieGruneisenShockPressure,
} from "@ulg-src/runtime/material/gruneisenEos.js";
import {
  INCANDESCENCE_THRESHOLD_K,
  blackbodyColorSrgb,
  incandescenceFactor,
} from "@ulg-src/runtime/material/radiationClosure.js";
import {
  ULG_PHASE_CODES,
  evaluateOpticalRefractiveIndex,
} from "@ulg-view/renderContract.js";
import {
  deriveMaterialHugoniot,
  getFallbackMaterialRow,
  getWeaponSpec,
  getWeaponWarheadSymbol,
} from "./ulgMaterialCatalog.js";

export const MAX_MPM_PARTICLES = 1600;
export const MAX_BLAST_PLUMES = 14;
export const MAX_SHOCK_FRONTS = 24;
const SIGMA_SB = 5.670374419e-8;
const MPM_GRID_N = 10; // 10x10x10 active-zone local Eulerian grid (1000 cells, dormant-zero when idle!)

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function rgbFloatToHex(r, g, b) {
  const ri = clamp(Math.round(r * 255), 0, 255);
  const gi = clamp(Math.round(g * 255), 0, 255);
  const bi = clamp(Math.round(b * 255), 0, 255);
  return (ri << 16) | (gi << 8) | bi;
}

/**
 * Convert a physical temperature (K) + ULG material albedo into an RGB hex color
 * using ULG 2.0's Planck -> CIE 1931 -> sRGB radiation closure (`radiationClosure.js`).
 */
export function computeUlgThermalColorHex(tempK, matRow = null, phase = ULG_PHASE_CODES.SOLID) {
  const baseRgb =
    Array.isArray(matRow?.albedoRgb) && matRow.albedoRgb.length === 3
      ? matRow.albedoRgb
      : [0.5, 0.54, 0.6];
  if (phase === ULG_PHASE_CODES.GAS) {
    // Condensed vapor/steam plume tinted subtly by thermal glow if superheated
    const glow = incandescenceFactor(tempK);
    if (glow <= 0.02) return rgbFloatToHex(0.76, 0.84, 0.92);
    const bb = blackbodyColorSrgb(clamp(tempK, INCANDESCENCE_THRESHOLD_K, 14000));
    return rgbFloatToHex(
      0.76 * (1 - glow) + bb.r * glow,
      0.84 * (1 - glow) + bb.g * glow,
      0.92 * (1 - glow) + bb.b * glow,
    );
  }
  const glow = incandescenceFactor(tempK);
  if (glow <= 0.01) {
    return rgbFloatToHex(baseRgb[0], baseRgb[1], baseRgb[2]);
  }
  const bb = blackbodyColorSrgb(clamp(tempK, INCANDESCENCE_THRESHOLD_K, 18000));
  const blend = phase === ULG_PHASE_CODES.PLASMA ? 1.0 : glow;
  return rgbFloatToHex(
    baseRgb[0] * (1 - blend) + bb.r * blend,
    baseRgb[1] * (1 - blend) + bb.g * blend,
    baseRgb[2] * (1 - blend) + bb.b * blend,
  );
}

/**
 * Solve impedance-matched Rankine-Hugoniot + Phase-Segregated Helmholtz EOS +
 * Eshkol Neo-Hookean Kirchhoff stress + Conservative Stefan thermal explosion mechanics!
 */
export function solveUlgExplosionMechanics({
  weaponSpec,
  crustMaterial,
  warheadMaterial = null,
  impactSpeedMS = 28,
  gravityMS2 = 12.0,
  ambientTempK = 295,
} = {}) {
  const weapon = weaponSpec || getWeaponSpec("missile");
  const tgtMat = crustMaterial || DEFAULT_IRON_ROW;
  const impMat = warheadMaterial || getFallbackMaterialRow(getWeaponWarheadSymbol(weapon.id));
  const isDirtAdd = weapon.behavior === "dirt-add" || Number(weapon.craterDepthBaseM) < 0;

  const tgtHug = deriveMaterialHugoniot(tgtMat);
  // Heat of the charge's own reaction. Lasers carry no charge.
  const reaction = detonateCharge(weapon.id);
  const yieldJ = reaction?.energyJ ?? Math.max(1e6, (Number(weapon.yieldEnergyMJ) || 1) * 1e6);
  const warheadMassKg = Math.max(5, Number(weapon.warheadMassKg) || 35);

  // Combine kinetic + explosive/nuclear specific energy drive into effective Rankine-Hugoniot shock speed
  const vKinetic = Math.max(10, Number(impactSpeedMS) || 28);
  const enthalpyDriveJKg = isDirtAdd ? 0 : Math.max(0, Number(weapon.enthalpyBoostJKg) || 0);
  const specificBlastEnergyJKg =
    yieldJ / Math.max(12, Math.sqrt(warheadMassKg * 24)) + enthalpyDriveJKg * 2.1;
  const vExplosive = Math.sqrt(2.0 * specificBlastEnergyJKg);
  const vEffective = isDirtAdd
    ? vKinetic * 1.4
    : clamp(Math.hypot(vKinetic, vExplosive * 0.65), 140, 9500);

  // 1. ULG 2.0 Impedance-Matched Mie-Grüneisen Rankine-Hugoniot Impact Solver
  const shock = evaluateMieGruneisenImpactShock({
    impactorMat: {
      bulkModulusPa: impMat.kVol,
      rhoSolid: impMat.rho0,
      pughRatio: impMat.kVol / Math.max(1e6, impMat.muShear || 2e10),
      isMetal: (impMat.metallic || 0) >= 0.45,
      meltTempK: impMat.tMelt,
      boilTempK: impMat.tBoil,
      cpJKgK: impMat.cp,
    },
    targetMat: {
      bulkModulusPa: tgtMat.kVol,
      rhoSolid: tgtMat.rho0,
      pughRatio: tgtMat.kVol / Math.max(1e6, tgtMat.muShear || 2e10),
      isMetal: (tgtMat.metallic || 0) >= 0.45,
      meltTempK: tgtMat.tMelt,
      boilTempK: tgtMat.tBoil,
      cpJKgK: tgtMat.cp,
    },
    impactSpeedMS: vEffective,
    impactorMassKg: warheadMassKg,
    gravityMS2,
    ambientTempK,
  });

  // 2. ULG 2.0 Eshkol Neo-Hookean Kirchhoff Pressure on compressed crust (J = 1 - eta)
  const J = clamp(1.0 - shock.compressionEta * 0.25, 0.72, 0.995);
  const kirchhoffPa = Math.abs(eshkolIsoPressure(J, Math.max(1e9, tgtMat.kVol || DEFAULT_IRON_ROW.kVol)));

  // 3. ULG 2.0 Conservative Stefan Enthalpy-to-Temperature & Melt Inversion
  const cp = Math.max(100, Number(tgtMat.cp) || DEFAULT_IRON_ROW.cp);
  const ambientEnthalpy = cp * ambientTempK;
  const shockSpecificEnthalpy = isDirtAdd
    ? 0
    : (Number(weapon.enthalpyBoostJKg) || 0) + shock.specificShockEnergyJKg * 0.25;
  const depositedEnthalpy = ambientEnthalpy + shockSpecificEnthalpy;
  const peakTempK = isDirtAdd ? ambientTempK : stefanTemperature(depositedEnthalpy, tgtMat);
  const meltFrac = isDirtAdd ? 0 : stefanMeltFraction(depositedEnthalpy, tgtMat);

  // 4. ULG 2.0 Phase-Segregated Helmholtz Free-Energy EOS for expanding blast gas/plasma
  const helmholtz = evaluateHelmholtzPhaseEosF64({
    V: clamp(1.0 / Math.max(200, tgtMat.rho0 * (1.0 - shock.compressionEta * 0.5)) * 4.5, 0.0012, 0.05),
    T: clamp(peakTempK, 200, 18000),
    X: clamp(0.15 + 0.7 * meltFrac, 0.05, 0.95),
  });
  const soundSpeedMS = Math.sqrt(Math.max(1e4, Number(helmholtz.c2_reg) || 1.2e5));

  // Scale physical crater dimensions from real material yieldSigma, density, and Hugoniot shock
  const yieldEff = Math.max(1e7, Number(tgtMat.yieldSigma) || DEFAULT_IRON_ROW.yieldSigma);
  const rhoEff = Math.max(500, Number(tgtMat.rho0) || DEFAULT_IRON_ROW.rho0);
  const strengthScale = isDirtAdd ? 1.0 : clamp(Math.pow(2.4e8 / yieldEff, 0.19), 0.72, 1.55);
  const densityScale = isDirtAdd ? 1.0 : clamp(Math.pow(5000 / rhoEff, 0.12), 0.85, 1.25);
  const shockScale = isDirtAdd ? 1.0 : clamp(Math.pow(Math.max(1, shock.peakShockGPa) / 12, 0.08), 0.88, 1.24);

  const radiusM = clamp(weapon.craterRadiusM * strengthScale * densityScale * shockScale, 2.0, 14.5);
  const absDepth = clamp(Math.abs(weapon.craterDepthBaseM) * strengthScale * densityScale * shockScale, 0.65, 6.4);
  const depthM = isDirtAdd ? -absDepth : absDepth;
  const rimM = isDirtAdd ? 0 : clamp(absDepth * 0.34, 0.2, 1.6);
  const charFrac = isDirtAdd
    ? 0
    : clamp(0.42 + 0.55 * meltFrac + 0.08 * Math.log10(1 + Math.max(0, shock.peakShockGPa)), 0, 1);

  const phaseCode = isDirtAdd
    ? ULG_PHASE_CODES.SOLID
    : peakTempK >= (tgtMat.tBoil || 3000) * 1.15
      ? ULG_PHASE_CODES.PLASMA
      : peakTempK >= (tgtMat.tBoil || 3000)
        ? ULG_PHASE_CODES.GAS
        : meltFrac >= 0.25
          ? ULG_PHASE_CODES.LIQUID
          : ULG_PHASE_CODES.SOLID;

  const peakOverpressurePa = Math.max(shock.peakShockPa, kirchhoffPa, Math.max(0, helmholtz.P_reg || 0));
  const flashColorHex = isDirtAdd
    ? computeUlgThermalColorHex(ambientTempK, tgtMat, ULG_PHASE_CODES.SOLID)
    : computeUlgThermalColorHex(Math.max(1600, peakTempK), tgtMat, ULG_PHASE_CODES.PLASMA);

  return {
    isDirtAdd,
    energyJ: yieldJ,
    reaction,
    shockPressurePa: peakOverpressurePa,
    shockPressureGPa: peakOverpressurePa * 1e-9,
    hugoniotShockGPa: shock.peakShockGPa,
    kirchhoffGPa: kirchhoffPa * 1e-9,
    helmholtzPressurePa: Math.max(0, helmholtz.P_reg || 0),
    helmholtzEntropyJKgK: Number.isFinite(helmholtz.S) ? helmholtz.S : 0,
    soundSpeedMS,
    shockVelocityMS: shock.shockVelocityMS,
    particleVelocityMS: shock.particleVelocityMS,
    ejectaSpeedMS: clamp(6.0 + Math.sqrt(Math.max(1, yieldJ * 1e-6)) * 1.45, 6.5, 22.0),
    radiusM,
    depthM,
    rimM,
    peakTempK,
    meltFrac,
    charFrac,
    phaseCode,
    flashColorHex,
    spallLimitPa: tgtHug.spallLimitPa,
    targetHugoniot: tgtHug,
    warheadSymbol: impMat.symbol || "Fe",
  };
}

/**
 * First-principles ULG 2.0 Laser-Matter Interaction using complex refractive index
 * (`evaluateOpticalRefractiveIndex`) + Stefan enthalpy ablation.
 */
export function solveUlgLaserAblation({
  weaponSpec,
  targetMaterial,
  opticalDescriptor,
  ambientTempK = 295,
  wavelengthNm = 488, // Intense cyan-blue plasma laser beam
} = {}) {
  const mat = targetMaterial || DEFAULT_IRON_ROW;
  const optics = evaluateOpticalRefractiveIndex(opticalDescriptor, wavelengthNm);
  const absorptance = clamp(1.0 - optics.reflectanceF0 + Math.min(0.45, optics.k * 0.25), 0.12, 0.98);
  const cp = Math.max(100, Number(mat.cp) || 600);
  const energyBoost = (Number(weaponSpec?.enthalpyBoostJKg) || 3.2e6) * absorptance;
  const enthalpy = cp * ambientTempK + energyBoost;
  const peakTempK = stefanTemperature(enthalpy, mat);
  const meltFrac = stefanMeltFraction(enthalpy, mat);
  return {
    wavelengthNm,
    refractiveIndexN: optics.n,
    extinctionK: optics.k,
    reflectanceF0: optics.reflectanceF0,
    absorptance,
    peakTempK,
    meltFrac,
    beamColorHex: computeUlgThermalColorHex(Math.max(4800, peakTempK), mat, ULG_PHASE_CODES.PLASMA),
  };
}

/**
 * Evaluate ULG tank shockwave damage & momentum-transfer knockback against ULGMB01 armor (`B4C`).
 */
export function evaluateUlgTankShockImpulse({
  distanceM,
  blastRadiusM,
  explosion,
  weaponSpec,
  tankArmorMaterial,
  pushDir,
} = {}) {
  if (distanceM > blastRadiusM) return null;
  const armor = tankArmorMaterial || getFallbackMaterialRow("B4C");
  const falloff = clamp(1.0 - distanceM / Math.max(0.5, blastRadiusM), 0.15, 1.0);

  // Shock overpressure attenuated spherically; scaled against armor yield strength
  const armorYield = Math.max(1e8, Number(armor.yieldSigma) || 5.5e8);
  const armorScale = clamp(Math.pow(5.5e8 / armorYield, 0.15), 0.85, 1.25);
  const shockBoost = clamp(Math.pow(Math.max(1, explosion?.shockPressureGPa || 8) / 8, 0.08), 0.9, 1.25);
  const damage = Math.round((weaponSpec?.maxDamage || 40) * (0.32 + 0.68 * falloff) * armorScale * shockBoost);

  // Momentum impulse Δv proportional to overpressure * cross-section / armor-density-weighted mass
  const impulseScale = clamp(Math.pow(2520 / Math.max(1000, armor.rho0 || 2520), 0.25), 0.75, 1.2);
  const knockMag = (weaponSpec?.knockback || 2.0) * falloff * impulseScale * shockBoost;
  return {
    damage,
    localShockGPa: ((explosion?.shockPressureGPa || 8) * Math.pow(falloff, 1.85)),
    knockback: [pushDir[0] * knockMag, pushDir[1] * knockMag, pushDir[2] * knockMag],
  };
}

/**
 * Advance a hot gas plume. Its ideal-gas density at ambient pressure sets the
 * lift, entrained air widens it, and radiation plus mixing cool it. Without an
 * atmosphere there is nothing to float in, so the gas only spreads and thins.
 */
export function stepUlgBlastPlume(plume, dt, { gravityMS2 = 12, ambientTempK = 295, hasAtmosphere = true } = {}) {
  plume.ageS += dt;
  const buoyancy = hasAtmosphere ? gravityMS2 * (1 - ambientTempK / Math.max(ambientTempK, plume.tempK)) : 0;
  const drag = (0.32 * plume.riseMS * Math.abs(plume.riseMS)) / Math.max(0.5, plume.radiusM);
  plume.riseMS += (buoyancy * 0.72 - (hasAtmosphere ? drag : 0)) * dt;
  plume.riseM += plume.riseMS * dt;
  const open = 1 - Math.exp((-dt * 9) / Math.sqrt(plume.fullRadiusM));
  plume.radiusM += (plume.fullRadiusM - plume.radiusM) * open;
  plume.fullRadiusM += (hasAtmosphere ? 0.16 * Math.abs(plume.riseMS) : 1.6) * dt;
  // Afterburn: leftover fuel needs oxygen, so it dies at once in a vacuum.
  if (plume.unburned > 0.01 && hasAtmosphere) {
    const burned = plume.unburned * (1 - Math.exp(-2.6 * dt));
    plume.unburned -= burned;
    plume.tempK += burned * 1500;
  }
  // Large fireballs hold heat longer because mass grows faster than surface.
  const kT = plume.tempK / 1000;
  const ambientKT = ambientTempK / 1000;
  // Calibrated to measured fireball lifetimes, about 0.45 s times the cube root of
  // the burned mass in kg. Soot keeps most of the heat inside the ball.
  const radiated = (SIGMA_SB * 1e12 * 3.2e-3 * (kT ** 4 - ambientKT ** 4)) / plume.sizeM;
  const mixed = (hasAtmosphere ? 1.9 : 3) * (plume.tempK - ambientTempK) / Math.sqrt(plume.sizeM);
  plume.tempK = Math.max(ambientTempK, plume.tempK - Math.min((radiated + mixed) * dt, (plume.tempK - ambientTempK) * (1 - Math.exp(-6 * dt))));
  return plume;
}

/**
 * Create the Active-Zone ULG 2.0 MLS-MPM Continuum Particle & Shockwave Engine.
 * Uses ULG quadratic B-spline (`bsplineWeights`) P2G -> Grid -> G2P transfer,
 * Mie-Grüneisen / Eshkol pressure, Stefan phase transitions, sf64 coordinates,
 * radiative T^4 cooling, and Planck blackbody emission.
 */
export function createUlgMpmBlastEngine({
  ambientTempK = 295,
  planetRadiusM = 20.0,
} = {}) {
  const particles = [];
  const shockFronts = [];
  const plumes = [];
  let detail = 1;
  let currentAmbientTempK = ambientTempK;
  let totalMpmSteps = 0;
  let totalParticlesSpawned = 0;
  let peakRecordedShockGPa = 0;
  let peakRecordedTempK = ambientTempK;
  let lastSoundSpeedMS = 340;
  let shockSeq = 1;

  // Reusable local 10x10x10 Eulerian MLS-MPM grid buffers (zero per-step GC churn!)
  const GRID_COUNT = MPM_GRID_N * MPM_GRID_N * MPM_GRID_N;
  const gridMass = new Float64Array(GRID_COUNT);
  const gridMomX = new Float64Array(GRID_COUNT);
  const gridMomY = new Float64Array(GRID_COUNT);
  const gridMomZ = new Float64Array(GRID_COUNT);
  const gridEnthalpy = new Float64Array(GRID_COUNT);
  const gridPressure = new Float64Array(GRID_COUNT);

  function setAmbientTempK(tempK) {
    currentAmbientTempK = Number(tempK) || 295;
  }

  function reset(nextAmbientTempK = currentAmbientTempK) {
    particles.length = 0;
    shockFronts.length = 0;
    plumes.length = 0;
    currentAmbientTempK = Number(nextAmbientTempK) || 295;
    peakRecordedShockGPa = 0;
    peakRecordedTempK = currentAmbientTempK;
    lastSoundSpeedMS = 340;
  }

  function pushParticle(p) {
    if (particles.length >= MAX_MPM_PARTICLES) {
      particles.shift();
    }
    particles.push(p);
    totalParticlesSpawned += 1;
  }

  /**
   * Spawn an active-zone ULG MLS-MPM blast cloud (plasma core + molten ejecta + solid crust shards)
   * plus a Helmholtz EOS expanding shock front!
   */
  function spawnExplosionCloud({
    origin,
    upDir,
    explosion,
    crustMaterial,
    weaponSpec,
    rng,
    count = 32,
  }) {
    const mat = crustMaterial || DEFAULT_IRON_ROW;
    const hug = deriveMaterialHugoniot(mat);
    const n = normalize3(upDir);
    const ref = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t1 = normalize3(cross3(n, ref));
    const t2 = normalize3(cross3(n, t1));

    peakRecordedShockGPa = Math.max(peakRecordedShockGPa, explosion.shockPressureGPa || 0);
    peakRecordedTempK = Math.max(peakRecordedTempK, explosion.peakTempK || currentAmbientTempK);
    lastSoundSpeedMS = explosion.soundSpeedMS || lastSoundSpeedMS;

    // 1. Register Helmholtz-EOS expanding spherical shock front
    const isMega =
      weaponSpec?.id === "nuke" ||
      weaponSpec?.id === "deaths-head" ||
      weaponSpec?.id === "baby-nuke";
    const visualWaveSpeed = clamp((explosion.soundSpeedMS || 450) * 0.018, 6.0, 26.0);
    const maxRadius = Math.max(2.6, (weaponSpec?.blastRadiusM || 5.0) * (isMega ? 1.4 : 1.12));
    shockFronts.push({
      id: `shock-${shockSeq++}`,
      pos: [origin[0], origin[1], origin[2]],
      normal: n,
      radiusM: 0.75,
      maxRadiusM: maxRadius,
      waveSpeedMS: visualWaveSpeed,
      tempK: Math.max(isMega ? 6500 : 3200, explosion.peakTempK || 2400),
      peakShockGPa: explosion.shockPressureGPa || 5,
      colorHex: explosion.flashColorHex,
      isDirtAdd: Boolean(explosion.isDirtAdd),
      ageS: 0,
      maxAgeS: clamp(maxRadius / visualWaveSpeed, isMega ? 0.95 : 0.55, 1.55),
    });
    if (shockFronts.length > MAX_SHOCK_FRONTS) shockFronts.shift();

    const sizeM = Math.max(1.4, (weaponSpec?.blastRadiusM || 5) * (isMega ? 0.62 : 0.5));
    plumes.push({
      id: `plume-${shockSeq}`,
      pos: [origin[0], origin[1], origin[2]],
      normal: n,
      isMega,
      isDust: Boolean(explosion.isDirtAdd),
      sizeM,
      radiusM: sizeM * 0.25,
      fullRadiusM: sizeM,
      riseM: sizeM * 0.2,
      riseMS: isMega ? 1.5 : 0.6,
      tempK: explosion.isDirtAdd
        ? currentAmbientTempK
        : clamp(explosion.reaction?.productTempK || explosion.peakTempK || 2400, 1500, 12000),
      // Chemical charges leave soot and gas that keep burning in air.
      unburned: explosion.isDirtAdd || isMega ? 0 : 1,
      ageS: 0,
      maxAgeS: isMega ? 6.5 : 2.6,
    });
    if (plumes.length > MAX_BLAST_PLUMES) plumes.shift();
    count = Math.round(count * detail);

    // 2. Spawn MLS-MPM continuum particles carrying real material density, enthalpy, J & sf64 coords
    const cp = Math.max(100, Number(mat.cp) || 600);
    const baseSpeed = explosion.ejectaSpeedMS || 10.0;
    const isFunky = weaponSpec?.id === "funky-bomb";
    const funkyPalette = [0xff1744, 0x00e676, 0x00e5ff, 0xffea00, 0xe040fb, 0xff9100];

    for (let i = 0; i < count; i += 1) {
      const az = rng() * Math.PI * 2;
      // Most rock leaves in a cone near 45 degrees. The rest sprays freely.
      const elev = i % 3 === 0 ? 0.24 + rng() * 1.15 : 0.62 + rng() * 0.42;
      const spd = baseSpeed * (0.35 + rng() * 1.05);
      const cA = Math.cos(az);
      const sA = Math.sin(az);
      const cE = Math.cos(elev);
      const sE = Math.sin(elev);

      const vx = (n[0] * sE + (t1[0] * cA + t2[0] * sA) * cE) * spd;
      const vy = (n[1] * sE + (t1[1] * cA + t2[1] * sA) * cE) * spd;
      const vz = (n[2] * sE + (t1[2] * cA + t2[2] * sA) * cE) * spd;

      const isPlasmaCore = !explosion.isDirtAdd && i < Math.max(4, Math.floor(count * 0.22));
      const isMolten = !explosion.isDirtAdd && !isPlasmaCore && i % 2 === 0 && (explosion.meltFrac > 0.08 || isMega);

      const initTempK = explosion.isDirtAdd
        ? currentAmbientTempK
        : isPlasmaCore
          ? Math.max(3600, explosion.peakTempK * (1.05 + rng() * 0.45))
          : isMolten
            ? Math.max(mat.tMelt * 1.08, explosion.peakTempK * (0.7 + rng() * 0.3))
            : currentAmbientTempK + 220 + rng() * 480;
      const initEnthalpy =
        initTempK >= mat.tMelt ? cp * initTempK + (mat.dhFus || 0) : cp * initTempK;
      const phase = explosion.isDirtAdd
        ? ULG_PHASE_CODES.SOLID
        : isPlasmaCore
          ? ULG_PHASE_CODES.PLASMA
          : isMolten
            ? ULG_PHASE_CODES.LIQUID
            : ULG_PHASE_CODES.SOLID;
      const radius = isPlasmaCore ? 0.42 + rng() * 0.45 : 0.22 + rng() * 0.34;
      const vol0 = (4 / 3) * Math.PI * radius * radius * radius;
      const rhoT = densityAtTemperature({
        referenceDensityKgPerM3: mat.rho0 || 3000,
        referenceTemperatureK: currentAmbientTempK,
        temperatureK: clamp(initTempK, 100, 4500),
        gruneisen: hug.gamma0,
        heatCapacityJPerKgK: cp,
        bulkModulusPa: mat.kVol || 4e10,
      });
      const mass = Math.max(1.0, rhoT * vol0 * 0.02);
      const px = origin[0] + (t1[0] * cA + t2[0] * sA) * (0.25 + rng() * 0.65) + n[0] * 0.25;
      const py = origin[1] + (t1[1] * cA + t2[1] * sA) * (0.25 + rng() * 0.65) + n[1] * 0.25;
      const pz = origin[2] + (t1[2] * cA + t2[2] * sA) * (0.25 + rng() * 0.65) + n[2] * 0.25;

      pushParticle({
        pos: [px, py, pz],
        posDs: [splitF64ToDs(px), splitF64ToDs(py), splitF64ToDs(pz)],
        vel: [vx, vy, vz],
        mass,
        rho: rhoT,
        J: isPlasmaCore ? 1.18 : 0.96,
        pressurePa: isPlasmaCore ? explosion.helmholtzPressurePa : explosion.shockPressurePa * 0.05,
        enthalpy: initEnthalpy,
        tempK: initTempK,
        phase,
        radius,
        matRow: mat,
        hugoniot: hug,
        matId: 0,
        colorHex: isFunky
          ? funkyPalette[i % funkyPalette.length]
          : computeUlgThermalColorHex(initTempK, mat, phase),
        age: 0,
        maxLife: isPlasmaCore ? 0.65 + rng() * 0.55 : 1.5 + rng() * 2.2,
        life: 1.0,
        quenched: false,
      });
    }
  }

  let rubbleSeed = 77;
  const rubbleRandom = () => ((rubbleSeed = (Math.imul(rubbleSeed, 1664525) + 1013904223) >>> 0) / 4294967296);

  /** Crushed masonry: the cell's own mass and momentum, split into grains. */
  function spawnRubble({ pos, vel, massKg, spreadM, material, tempK = 0 }) {
    const mat = material || DEFAULT_IRON_ROW;
    const hug = deriveMaterialHugoniot(mat);
    const cp = Math.max(100, Number(mat.cp) || 800);
    const count = Math.round(8 * detail);
    for (let i = 0; i < count; i += 1) {
      const p = pos.map((v) => v + (rubbleRandom() - 0.5) * 2 * spreadM);
      const kelvin = Math.max(currentAmbientTempK, i % 3 === 0 ? tempK * (0.6 + rubbleRandom() * 0.4) : tempK * 0.2);
      const enthalpy = kelvin >= mat.tMelt ? cp * kelvin + (mat.dhFus || 0) : cp * kelvin;
      const phase = stefanMeltFraction(enthalpy, mat) > 0.35 ? ULG_PHASE_CODES.LIQUID : ULG_PHASE_CODES.SOLID;
      pushParticle({
        pos: p,
        posDs: p.map(splitF64ToDs),
        vel: vel.map((v) => v * (0.7 + rubbleRandom() * 0.5) + (rubbleRandom() - 0.5) * 3.5),
        mass: massKg / count,
        rho: mat.rho0 || 2800,
        J: 0.98,
        pressurePa: 101325,
        enthalpy,
        tempK: kelvin,
        phase,
        radius: 0.13 + rubbleRandom() * 0.2,
        matRow: mat,
        hugoniot: hug,
        matId: 2,
        colorHex: computeUlgThermalColorHex(kelvin, mat, phase),
        age: 0,
        maxLife: 2.4 + rubbleRandom() * 2.4,
        life: 1.0,
        quenched: false,
      });
    }
  }

  /**
   * Advance the active-zone ULG 2.0 MLS-MPM continuum solver + Helmholtz shock fronts!
   * Strictly dormant-zero when `particles.length === 0 && shockFronts.length === 0`.
   */
  function step(dt, { sampleGroundRadius, seaRadius = null, isLavaSea = false, windVec = [0, 0, 0], gravityGM = 4800, hasAtmosphere = true } = {}) {
    // 1. Advance Helmholtz EOS shockwave fronts
    for (let i = shockFronts.length - 1; i >= 0; i -= 1) {
      const sf = shockFronts[i];
      sf.ageS += dt;
      if (sf.ageS >= sf.maxAgeS) {
        shockFronts.splice(i, 1);
        continue;
      }
      const frac = clamp(sf.ageS / sf.maxAgeS, 0, 1);
      sf.radiusM = 0.75 + (sf.maxRadiusM - 0.75) * Math.pow(frac, 0.72);
      // Radiative T^4 cooling of shock fireball
      const coolFactor = Math.exp(-2.8 * dt);
      sf.tempK = Math.max(currentAmbientTempK, currentAmbientTempK + (sf.tempK - currentAmbientTempK) * coolFactor);
      if (!sf.isDirtAdd) {
        sf.colorHex = computeUlgThermalColorHex(Math.max(1050, sf.tempK), null, ULG_PHASE_CODES.PLASMA);
      }
    }

    const plumeEnv = {
      gravityMS2: gravityGM / (planetRadiusM * planetRadiusM),
      ambientTempK: currentAmbientTempK,
      hasAtmosphere,
    };
    for (let i = plumes.length - 1; i >= 0; i -= 1) {
      stepUlgBlastPlume(plumes[i], dt, plumeEnv);
      if (plumes[i].ageS >= plumes[i].maxAgeS) plumes.splice(i, 1);
    }

    if (particles.length === 0) return;
    totalMpmSteps += 1;

    // 2. Compute tight active-zone AABB around live continuum particles
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i].pos;
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[2] < minZ) minZ = p[2];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
      if (p[2] > maxZ) maxZ = p[2];
    }
    const span = Math.max(4.0, maxX - minX, maxY - minY, maxZ - minZ) * 1.18;
    const dx = span / (MPM_GRID_N - 3);
    const invDx = 1.0 / dx;
    const origX = (minX + maxX) * 0.5 - span * 0.5 - dx;
    const origY = (minY + maxY) * 0.5 - span * 0.5 - dx;
    const origZ = (minZ + maxZ) * 0.5 - span * 0.5 - dx;

    gridMass.fill(0);
    gridMomX.fill(0);
    gridMomY.fill(0);
    gridMomZ.fill(0);
    gridEnthalpy.fill(0);
    gridPressure.fill(0);

    // 3. MLS-MPM P2G: Quadratic B-Spline (`bsplineWeights` from @ulg-core/pkg/operators.js) scatter!
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      const gxF = (p.pos[0] - origX) * invDx;
      const gyF = (p.pos[1] - origY) * invDx;
      const gzF = (p.pos[2] - origZ) * invDx;
      const bx = Math.floor(gxF - 0.5);
      const by = Math.floor(gyF - 0.5);
      const bz = Math.floor(gzF - 0.5);
      if (bx < 0 || by < 0 || bz < 0 || bx + 2 >= MPM_GRID_N || by + 2 >= MPM_GRID_N || bz + 2 >= MPM_GRID_N) {
        continue;
      }

      const wx = bsplineWeights(gxF - bx);
      const wy = bsplineWeights(gyF - by);
      const wz = bsplineWeights(gzF - bz);

      // ULG Mie-Grüneisen + Eshkol Kirchhoff pressure force contribution
      const hug = p.hugoniot;
      const mg = evaluateMieGruneisenShockPressure({
        rho: p.rho / Math.max(0.5, p.J),
        rho0: hug.rho0,
        c0: hug.c0,
        s: hug.s,
        gamma0: hug.gamma0,
        deltaInternalEnergyJKg: Math.max(0, (p.tempK - currentAmbientTempK) * (p.matRow.cp || 600)) * 1e-4,
        spallLimitPa: hug.spallLimitPa,
      });
      const kirchhoff = eshkolIsoPressure(clamp(p.J, 0.75, 1.35), Math.min(1e7, (p.matRow.kVol || 2e10) * 1e-5));
      const pStress = clamp(mg.pressurePa * 1e-6 + kirchhoff * 1e-3, -40, 120);
      p.pressurePa = Math.max(101325, Math.abs(mg.pressurePa));

      for (let ox = 0; ox < 3; ox += 1) {
        const wX = wx[ox];
        for (let oy = 0; oy < 3; oy += 1) {
          const wXY = wX * wy[oy];
          for (let oz = 0; oz < 3; oz += 1) {
            const w = wXY * wz[oz];
            if (w <= 1e-8) continue;
            const idx = ((bx + ox) * MPM_GRID_N + (by + oy)) * MPM_GRID_N + (bz + oz);
            const mw = p.mass * w;
            gridMass[idx] += mw;
            gridMomX[idx] += mw * p.vel[0];
            gridMomY[idx] += mw * p.vel[1];
            gridMomZ[idx] += mw * p.vel[2];
            gridEnthalpy[idx] += mw * p.enthalpy;
            gridPressure[idx] += w * pStress;
          }
        }
      }
    }

    // 4. Eulerian Grid Update: pressure gradient push + conservative momentum update
    for (let gx = 1; gx < MPM_GRID_N - 1; gx += 1) {
      for (let gy = 1; gy < MPM_GRID_N - 1; gy += 1) {
        for (let gz = 1; gz < MPM_GRID_N - 1; gz += 1) {
          const idx = (gx * MPM_GRID_N + gy) * MPM_GRID_N + gz;
          const m = gridMass[idx];
          if (m <= 1e-9) continue;
          const dPx = (gridPressure[((gx + 1) * MPM_GRID_N + gy) * MPM_GRID_N + gz] - gridPressure[((gx - 1) * MPM_GRID_N + gy) * MPM_GRID_N + gz]) * 0.5 * invDx;
          const dPy = (gridPressure[(gx * MPM_GRID_N + (gy + 1)) * MPM_GRID_N + gz] - gridPressure[(gx * MPM_GRID_N + (gy - 1)) * MPM_GRID_N + gz]) * 0.5 * invDx;
          const dPz = (gridPressure[(gx * MPM_GRID_N + gy) * MPM_GRID_N + (gz + 1)] - gridPressure[(gx * MPM_GRID_N + gy) * MPM_GRID_N + (gz - 1)]) * 0.5 * invDx;
          // Apply scaled pressure gradient force to grid momentum
          gridMomX[idx] -= dPx * dt * 0.08 * m;
          gridMomY[idx] -= dPy * dt * 0.08 * m;
          gridMomZ[idx] -= dPz * dt * 0.08 * m;
        }
      }
    }

    // 5. MLS-MPM G2P + ULG N-body advection + Planet/Sea Contact + Stefan/Planck Cooling
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += dt;
      p.life = Math.max(0, 1 - p.age / p.maxLife);
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }

      // Blend grid velocity + grid thermal conduction via ULG bsplineWeights
      const gxF = (p.pos[0] - origX) * invDx;
      const gyF = (p.pos[1] - origY) * invDx;
      const gzF = (p.pos[2] - origZ) * invDx;
      const bx = Math.floor(gxF - 0.5);
      const by = Math.floor(gyF - 0.5);
      const bz = Math.floor(gzF - 0.5);
      if (bx >= 0 && by >= 0 && bz >= 0 && bx + 2 < MPM_GRID_N && by + 2 < MPM_GRID_N && bz + 2 < MPM_GRID_N) {
        const wx = bsplineWeights(gxF - bx);
        const wy = bsplineWeights(gyF - by);
        const wz = bsplineWeights(gzF - bz);
        let gvx = 0, gvy = 0, gvz = 0, gH = 0, wSum = 0;
        for (let ox = 0; ox < 3; ox += 1) {
          for (let oy = 0; oy < 3; oy += 1) {
            for (let oz = 0; oz < 3; oz += 1) {
              const w = wx[ox] * wy[oy] * wz[oz];
              const idx = ((bx + ox) * MPM_GRID_N + (by + oy)) * MPM_GRID_N + (bz + oz);
              const m = gridMass[idx];
              if (m <= 1e-9 || w <= 1e-8) continue;
              gvx += w * (gridMomX[idx] / m);
              gvy += w * (gridMomY[idx] / m);
              gvz += w * (gridMomZ[idx] / m);
              gH += w * (gridEnthalpy[idx] / m);
              wSum += w;
            }
          }
        }
        if (wSum > 1e-6) {
          // APIC/FLIP blend keeps explosive spray lively while transmitting continuum pressure & heat
          const flipBlend = 0.22;
          p.vel[0] = p.vel[0] * (1 - flipBlend) + (gvx / wSum) * flipBlend;
          p.vel[1] = p.vel[1] * (1 - flipBlend) + (gvy / wSum) * flipBlend;
          p.vel[2] = p.vel[2] * (1 - flipBlend) + (gvz / wSum) * flipBlend;
          const thermAlpha = clamp(((p.matRow.kTh || 10) / Math.max(1e5, (p.matRow.rho0 || 3000) * (p.matRow.cp || 600))) * 4e4 * dt, 0, 0.15);
          p.enthalpy += ((gH / wSum) - p.enthalpy) * thermAlpha;
        }
      }

      // Spherical gravity + buoyant lift for hot plasma/gas + 3D wind drag
      const buoyancy =
        p.phase === ULG_PHASE_CODES.PLASMA
          ? -0.35
          : p.phase === ULG_PHASE_CODES.GAS
            ? -0.45
            : 1.0;

      p.vel[0] += windVec[0] * 0.22 * dt;
      p.vel[2] += windVec[2] * 0.22 * dt;
      advanceBody(p.pos, p.vel, dt, gravityGM * buoyancy);
      const [nextX, nextY, nextZ] = p.pos;

      // Exact spherical crust & ocean-quench contact!
      const newR = Math.hypot(nextX, nextY, nextZ) || planetRadiusM;
      const dir = [nextX / newR, nextY / newR, nextZ / newR];
      const groundR = typeof sampleGroundRadius === "function" ? sampleGroundRadius(dir) : planetRadiusM;

      // Quench molten lava/plasma droplets hitting cool ocean/cryo-sea into rising ULG GAS steam plumes!
      if (!p.quenched && Number.isFinite(seaRadius) && !isLavaSea && newR <= seaRadius + 0.15 && p.tempK > 700) {
        p.quenched = true;
        p.phase = ULG_PHASE_CODES.GAS;
        p.tempK = 420;
        p.enthalpy = (p.matRow.cp || 600) * 420;
        p.radius *= 1.65;
        p.vel[0] = dir[0] * 3.8 + (p.vel[0] - dir[0] * (p.vel[0] * dir[0])) * 0.25;
        p.vel[1] = dir[1] * 3.8 + (p.vel[1] - dir[1] * (p.vel[1] * dir[1])) * 0.25;
        p.vel[2] = dir[2] * 3.8 + (p.vel[2] - dir[2] * (p.vel[2] * dir[2])) * 0.25;
      } else if (newR < groundR + p.radius * 0.5 && p.phase !== ULG_PHASE_CODES.GAS) {
        const clampedR = groundR + p.radius * 0.5;
        p.pos[0] = dir[0] * clampedR;
        p.pos[1] = dir[1] * clampedR;
        p.pos[2] = dir[2] * clampedR;
        const vn = p.vel[0] * dir[0] + p.vel[1] * dir[1] + p.vel[2] * dir[2];
        if (vn < 0) {
          const rest = p.phase === ULG_PHASE_CODES.SOLID ? 0.34 : 0.1;
          p.vel[0] -= (1 + rest) * vn * dir[0];
          p.vel[1] -= (1 + rest) * vn * dir[1];
          p.vel[2] -= (1 + rest) * vn * dir[2];
        }
        const damp = Math.max(0, 1 - 2.6 * dt);
        p.vel[0] *= damp;
        p.vel[1] *= damp;
        p.vel[2] *= damp;
        p.J = clamp(p.J * 0.99, 0.85, 1.15);
      }

      p.posDs[0] = splitF64ToDs(p.pos[0]);
      p.posDs[1] = splitF64ToDs(p.pos[1]);
      p.posDs[2] = splitF64ToDs(p.pos[2]);

      // Stefan-Boltzmann radiative T^4 cooling + conservative Stefan phase update + Planck blackbody color
      const cp = Math.max(100, Number(p.matRow.cp) || 600);
      const area = 4 * Math.PI * p.radius * p.radius;
      const radPowerW = area * 0.85 * SIGMA_SB * Math.max(0, Math.pow(p.tempK, 4) - Math.pow(currentAmbientTempK, 4));
      const dH = (radPowerW / Math.max(0.5, p.mass)) * dt * 18.0 + (p.tempK - currentAmbientTempK) * cp * 0.35 * dt;
      p.enthalpy = Math.max(cp * currentAmbientTempK, p.enthalpy - dH);
      p.tempK = stefanTemperature(p.enthalpy, p.matRow);
      if (p.phase !== ULG_PHASE_CODES.GAS) {
        if (p.tempK >= (p.matRow.tBoil || 3000) * 1.15) {
          p.phase = ULG_PHASE_CODES.PLASMA;
        } else if (stefanMeltFraction(p.enthalpy, p.matRow) >= 0.25) {
          p.phase = ULG_PHASE_CODES.LIQUID;
        } else {
          p.phase = ULG_PHASE_CODES.SOLID;
        }
      }
      p.colorHex = computeUlgThermalColorHex(p.tempK, p.matRow, p.phase);
    }
  }

  return {
    getParticles: () => particles,
    getShockFronts: () => shockFronts,
    getPlumes: () => plumes,
    setDetail: (scale) => {
      detail = clamp(Number(scale) || 1, 0.5, 4);
    },
    setAmbientTempK,
    reset,
    spawnExplosionCloud,
    spawnRubble,
    step,
    getStats: () => ({
      activeParticles: particles.length,
      activeShockFronts: shockFronts.length,
      totalMpmSteps,
      totalParticlesSpawned,
      peakRecordedShockGPa: Number(peakRecordedShockGPa.toFixed(2)),
      peakRecordedTempK: Math.round(peakRecordedTempK),
      lastSoundSpeedMS: Math.round(lastSoundSpeedMS),
    }),
  };
}
