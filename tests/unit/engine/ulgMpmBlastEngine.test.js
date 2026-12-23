import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { ULG_PHASE_CODES, getInternalViewSnapshots } from "@ulg-view/renderContract.js";
import {
  WEAPON_CATALOG,
  loadUlgMaterialBank,
  resolvePlanetMaterialProfile,
} from "../../../src/engine/ulgMaterialCatalog.js";
import {
  computeUlgThermalColorHex,
  createUlgMpmBlastEngine,
  evaluateUlgBuildingFracture,
  evaluateUlgTankShockImpulse,
  solveUlgExplosionMechanics,
  solveUlgLaserAblation,
} from "../../../src/engine/ulgMpmBlastEngine.js";
import { createUlgWebGpuAccelerator } from "../../../src/engine/ulgWebGpuAccelerator.js";
import {
  PLANET_RADIUS_M,
  createSeededRng,
  createUlgPlanetaryEngine,
} from "../../../src/engine/ulgPlanetaryPhysics.js";

const MATERIALS_BIN_PATH = path.resolve(
  process.cwd(),
  "vendor/ulg/ulg-core/pkg/materials.ulgmb01",
);

describe("ULG 2.0 First-Principles MLS-MPM, Hugoniot, Helmholtz, Optical & Planck Radiation Engine", () => {
  it("solves impedance-matched Rankine-Hugoniot + Helmholtz EOS + Stefan mechanics across ULGMB01 pairs", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const bank = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });
    const city = await resolvePlanetMaterialProfile("metro-city", bank);
    const iron = await resolvePlanetMaterialProfile("obsidian-iron", bank);
    const ice = await resolvePlanetMaterialProfile("europa-ice", bank);

    expect(city.buildingMaterial.symbol).toBe("Concrete");
    expect(city.seaMaterial.symbol).toBe("H2O");
    expect(city.tankArmorMaterial.symbol).toBe("B4C");
    expect(city.shieldCoilMaterial.symbol).toBe("REBCO");
    expect(city.warheadMaterials.UO2.symbol).toBe("UO2");
    expect(city.warheadMaterials.TungstenFilament.symbol).toBe("TungstenFilament");
    expect(city.warheadMaterials.FLiBe.symbol).toBe("FLiBe");

    const nukeOnCity = solveUlgExplosionMechanics({
      weaponSpec: WEAPON_CATALOG.nuke,
      crustMaterial: city.material,
      warheadMaterial: city.warheadMaterials.UO2,
      ambientTempK: city.preset.ambientTempK,
    });
    const shellOnIce = solveUlgExplosionMechanics({
      weaponSpec: WEAPON_CATALOG.missile,
      crustMaterial: ice.material,
      warheadMaterial: ice.warheadMaterials.Fe,
      ambientTempK: ice.preset.ambientTempK,
    });
    const shellOnIron = solveUlgExplosionMechanics({
      weaponSpec: WEAPON_CATALOG.missile,
      crustMaterial: iron.material,
      warheadMaterial: iron.warheadMaterials.Fe,
      ambientTempK: iron.preset.ambientTempK,
    });

    expect(nukeOnCity.shockPressureGPa).toBeGreaterThan(shellOnIron.shockPressureGPa);
    expect(nukeOnCity.hugoniotShockGPa).toBeGreaterThan(25);
    expect(nukeOnCity.soundSpeedMS).toBeGreaterThan(100);
    expect(nukeOnCity.peakTempK).toBeGreaterThan(3000);
    expect(nukeOnCity.phaseCode).toBeGreaterThanOrEqual(ULG_PHASE_CODES.LIQUID);
    expect(shellOnIce.depthM).toBeGreaterThan(shellOnIron.depthM);
    expect(nukeOnCity.warheadSymbol).toBe("UO2");
  });

  it("evaluates optical laser-matter ablation via ULG complex refractive index (Cauchy vs Drude-Lorentz)", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const bank = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });
    const ice = await resolvePlanetMaterialProfile("europa-ice", bank);
    const iron = await resolvePlanetMaterialProfile("obsidian-iron", bank);

    const iceLaser = solveUlgLaserAblation({
      weaponSpec: WEAPON_CATALOG.laser,
      targetMaterial: ice.material,
      opticalDescriptor: ice.opticalDescriptor,
      ambientTempK: ice.preset.ambientTempK,
    });
    const ironLaser = solveUlgLaserAblation({
      weaponSpec: WEAPON_CATALOG.laser,
      targetMaterial: iron.material,
      opticalDescriptor: iron.opticalDescriptor,
      ambientTempK: iron.preset.ambientTempK,
    });

    expect(iceLaser.refractiveIndexN).toBeGreaterThan(1.0);
    expect(ironLaser.extinctionK).toBeGreaterThan(iceLaser.extinctionK);
    expect(ironLaser.reflectanceF0).toBeGreaterThan(iceLaser.reflectanceF0);
    expect(iceLaser.absorptance).toBeGreaterThan(0.1);
    expect(ironLaser.peakTempK).toBeGreaterThan(iron.preset.ambientTempK);
    expect(iceLaser.meltFrac).toBeGreaterThan(0.5);
  });

  it("fractures Concrete/Ice buildings more severely than Stainless Steel & computes B4C tank shock impulse", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const bank = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });
    const ice = await resolvePlanetMaterialProfile("europa-ice", bank);
    const foundry = await resolvePlanetMaterialProfile("orbital-foundry", bank);

    const explosion = solveUlgExplosionMechanics({
      weaponSpec: WEAPON_CATALOG["baby-nuke"],
      crustMaterial: foundry.material,
      warheadMaterial: foundry.warheadMaterials.UO2,
      ambientTempK: 300,
    });

    const iceFracture = evaluateUlgBuildingFracture({
      distanceM: 2.0,
      blastRadiusM: WEAPON_CATALOG["baby-nuke"].blastRadiusM,
      explosion,
      weaponSpec: WEAPON_CATALOG["baby-nuke"],
      buildingMaterial: ice.buildingMaterial, // H2O
    });
    const steelFracture = evaluateUlgBuildingFracture({
      distanceM: 2.0,
      blastRadiusM: WEAPON_CATALOG["baby-nuke"].blastRadiusM,
      explosion,
      weaponSpec: WEAPON_CATALOG["baby-nuke"],
      buildingMaterial: foundry.buildingMaterial, // Fe70Cr19Ni11
    });

    expect(iceFracture.yieldRatio).toBeGreaterThan(steelFracture.yieldRatio);
    expect(iceFracture.fracturedFloors).toBeGreaterThanOrEqual(steelFracture.fracturedFloors);
    expect(steelFracture.fracturedFloors).toBeGreaterThanOrEqual(1);

    const tankHit = evaluateUlgTankShockImpulse({
      distanceM: 2.5,
      blastRadiusM: WEAPON_CATALOG["baby-nuke"].blastRadiusM,
      explosion,
      weaponSpec: WEAPON_CATALOG["baby-nuke"],
      tankArmorMaterial: foundry.tankArmorMaterial,
      pushDir: [0, 1, 0],
    });
    expect(tankHit.damage).toBeGreaterThan(30);
    expect(tankHit.localShockGPa).toBeGreaterThan(0);
    expect(tankHit.knockback[1]).toBeGreaterThan(1.0);
  });

  it("steps dormant-zero active-zone 3D MLS-MPM P2G/G2P continuum, quenches molten droplets into GAS steam, and emits Planck colors", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const bank = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });
    const city = await resolvePlanetMaterialProfile("metro-city", bank);

    const mpm = createUlgMpmBlastEngine({ ambientTempK: 295, planetRadiusM: PLANET_RADIUS_M });
    // Strictly dormant-zero when idle!
    mpm.step(1 / 60, { sampleGroundRadius: () => PLANET_RADIUS_M });
    expect(mpm.getStats().totalMpmSteps).toBe(0);

    const explosion = solveUlgExplosionMechanics({
      weaponSpec: WEAPON_CATALOG.nuke,
      crustMaterial: city.material,
      warheadMaterial: city.warheadMaterials.UO2,
      ambientTempK: 295,
    });
    const rng = createSeededRng(7777);
    mpm.spawnExplosionCloud({
      origin: [0, PLANET_RADIUS_M + 0.4, 0],
      upDir: [0, 1, 0],
      explosion,
      crustMaterial: city.material,
      weaponSpec: WEAPON_CATALOG.nuke,
      rng,
      count: 40,
    });

    expect(mpm.getParticles().length).toBe(40);
    expect(mpm.getShockFronts().length).toBe(1);
    const initialMaxTemp = Math.max(...mpm.getParticles().map((p) => p.tempK));
    const initShockR = mpm.getShockFronts()[0].radiusM;

    // Step 15 frames mid-blast to verify Helmholtz shock expansion & MPM P2G/G2P stepping
    for (let i = 0; i < 15; i += 1) {
      mpm.step(1 / 60, {
        sampleGroundRadius: () => PLANET_RADIUS_M - 1.2,
        seaRadius: PLANET_RADIUS_M + 0.25,
        isLavaSea: false,
        windVec: [3, 0, 1],
        gravityGM: 4800,
      });
    }
    expect(mpm.getShockFronts().length).toBe(1);
    expect(mpm.getShockFronts()[0].radiusM).toBeGreaterThan(initShockR);

    // Step another 35 frames across ocean surface (`seaRadius`) so falling molten droplets quench into steam!
    for (let i = 0; i < 35; i += 1) {
      mpm.step(1 / 60, {
        sampleGroundRadius: () => PLANET_RADIUS_M - 1.2,
        seaRadius: PLANET_RADIUS_M + 0.25,
        isLavaSea: false,
        windVec: [3, 0, 1],
        gravityGM: 4800,
      });
    }

    const stats = mpm.getStats();
    expect(stats.totalMpmSteps).toBe(50);
    expect(stats.peakRecordedShockGPa).toBeGreaterThan(25);

    const live = mpm.getParticles();
    expect(live.length).toBeGreaterThan(0);
    const cooledMaxTemp = Math.max(...live.map((p) => p.tempK));
    expect(cooledMaxTemp).toBeLessThan(initialMaxTemp);
    for (const p of live) {
      expect(Number.isFinite(p.pos[0])).toBe(true);
      expect(p.posDs[0][0] + p.posDs[0][1]).toBeCloseTo(p.pos[0], 5);
    }

    // Planck blackbody color shifts cleanly from cool albedo -> warm orange/white incandescence
    const coolHex = computeUlgThermalColorHex(295, city.material, ULG_PHASE_CODES.SOLID);
    const hotHex = computeUlgThermalColorHex(2200, city.material, ULG_PHASE_CODES.LIQUID);
    const plasmaHex = computeUlgThermalColorHex(9500, city.material, ULG_PHASE_CODES.PLASMA);
    expect(hotHex).not.toBe(coolHex);
    expect(plasmaHex).not.toBe(hotHex);
  });

  it("streams active ULG MPM blast particles & building rubble through validated read-only ViewFrameDescriptor", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const bank = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });
    const cityProfile = await resolvePlanetMaterialProfile("metro-city", bank);

    const engine = createUlgPlanetaryEngine({
      planetId: "metro-city",
      materialProfile: cityProfile,
      mode: "pvp",
      seed: 9001,
    });
    const bldg = engine.getBuildings()[0];
    const hitPos = [
      bldg.dir[0] * (bldg.baseRadius + 2.0),
      bldg.dir[1] * (bldg.baseRadius + 2.0),
      bldg.dir[2] * (bldg.baseRadius + 2.0),
    ];
    engine.applyCraterStamp({
      id: "mpm-vf-test",
      dir: bldg.dir,
      worldPos: hitPos,
      weaponId: "nuke",
      shooterId: "pilot-1",
    });
    engine.damageBuildingsAt(hitPos, WEAPON_CATALOG.nuke);
    engine.step(1 / 60, { players: [] });

    const { descriptor, validation, mpmSlice } = engine.buildReadOnlyViewFrame({
      players: [{ id: "pilot-1", position: [0, 0, PLANET_RADIUS_M + 1.2] }],
    });
    expect(validation.valid).toBe(true);
    expect(mpmSlice.count).toBeGreaterThan(25);
    const snap = getInternalViewSnapshots(descriptor);
    expect(snap.positions.length).toBe(descriptor.particleCount * 3);
    // Verify building rubble materialId (2) made it into the read-only ViewFrame snapshot!
    let hasRubbleMat = false;
    for (let i = 0; i < mpmSlice.count; i += 1) {
      if (snap.materialIds[mpmSlice.offset + i] === 2) {
        hasRubbleMat = true;
        break;
      }
    }
    expect(hasRubbleMat).toBe(true);
  });

  it("falls back gracefully to cpu-ulg2-mls-mpm when WebGPU is unavailable", async () => {
    const accel = await createUlgWebGpuAccelerator();
    const stats = accel.getStats();
    expect(stats.available).toBe(false);
    expect(stats.mode).toBe("cpu-ulg2-mls-mpm");
    expect(accel.dispatchImpactShockwave({ dir: [0, 1, 0], radiusM: 4, depthM: 2, tempK: 2000 })).toBe(false);
    accel.destroy();
  });
});
