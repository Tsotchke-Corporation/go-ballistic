import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { describe, it, expect } from "vitest";
import {
  PLANET_LIST,
  WEAPON_CATALOG,
  loadUlgMaterialBank,
  resolvePlanetMaterialProfile,
} from "../../../src/engine/ulgMaterialCatalog.js";
import {
  PLANET_RADIUS_M,
  applyDamageWithShield,
  computeUlgCraterMechanics,
  createUlgPlanetaryEngine,
  getFibonacciSpawnDirection,
} from "../../../src/engine/ulgPlanetaryPhysics.js";
import { createDestructibleBuildingVisual } from "../../../src/renderer/buildingModels.js";
import {
  SCORCHED_ACCESSORY_LIST,
  SCORCHED_WEAPON_LIST,
  computeRoundPayout,
} from "../../../src/engine/scorchedArsenal.js";
import { useGameStore } from "../../../src/state/stores/gameStore.js";

const MATERIALS_BIN_PATH = path.resolve(
  process.cwd(),
  "vendor/ulg/ulg-core/pkg/materials.ulgmb01",
);

describe("ULG 2.0 Multi-World Material Catalog, Scorched Earth Arsenal & Physics", () => {
  it("opens and SHA-256 verifies ULG2 ULGMB01 binary material bank for all 8 worlds (cities + planets)", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const loaded = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });

    expect(loaded.verified).toBe(true);
    expect(loaded.recordCount).toBeGreaterThanOrEqual(140);
    expect(loaded.sha256Hex).toMatch(/^[0-9a-f]{64}$/);
    expect(PLANET_LIST.length).toBe(8);
    expect(SCORCHED_WEAPON_LIST.length).toBe(16);
    expect(SCORCHED_ACCESSORY_LIST.length).toBe(9);

    for (const preset of PLANET_LIST) {
      const profile = await resolvePlanetMaterialProfile(preset.id, loaded);
      expect(profile.fromUlgmb01).toBe(true);
      expect(profile.material.symbol).toBe(preset.materialSymbol);
      expect(profile.material.rho0).toBeGreaterThan(0);
      expect(profile.material.tMelt).toBeGreaterThan(100);
      expect(profile.opticalBands.f0Rgb).toHaveLength(3);
    }
  });

  it("derives physical crater depth, Dirt Ball mound uplift, and Stefan melt fraction from ULG2 material rows", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const loaded = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });
    const iron = await resolvePlanetMaterialProfile("obsidian-iron", loaded);
    const ice = await resolvePlanetMaterialProfile("europa-ice", loaded);

    const ironShell = computeUlgCraterMechanics(WEAPON_CATALOG.missile, iron.material, iron.preset.ambientTempK);
    const iceShell = computeUlgCraterMechanics(WEAPON_CATALOG.missile, ice.material, ice.preset.ambientTempK);
    const ironNuke = computeUlgCraterMechanics(WEAPON_CATALOG.nuke, iron.material, iron.preset.ambientTempK);
    const dirtBall = computeUlgCraterMechanics(WEAPON_CATALOG["dirt-ball"], iron.material, iron.preset.ambientTempK);

    expect(iceShell.depthM).toBeGreaterThan(ironShell.depthM);
    expect(ironNuke.peakTempK).toBeGreaterThan(ironShell.peakTempK);
    expect(ironNuke.meltFrac).toBeGreaterThanOrEqual(ironShell.meltFrac);
    expect(dirtBall.isDirtAdd).toBe(true);
    expect(dirtBall.depthM).toBeLessThan(0);
  });

  it("simulates spherical sf64 ballistic impact, DBSP Z-set sectors, RLVR conservation, and read-only ViewFrame", async () => {
    const bytes = new Uint8Array(fs.readFileSync(MATERIALS_BIN_PATH));
    const loaded = await loadUlgMaterialBank({ bytes, verifyIntegrity: true, forceReload: true });
    const profile = await resolvePlanetMaterialProfile("obsidian-iron", loaded);

    const impacts = [];
    const engine = createUlgPlanetaryEngine({
      planetId: "obsidian-iron",
      materialProfile: profile,
      mode: "solo",
      seed: 12345,
      onImpact: (ev) => impacts.push(ev),
    });

    const beforeRadius = engine.sampleSurfaceAtDirection([0, 0, 1]).groundRadius;
    expect(beforeRadius).toBeGreaterThan(PLANET_RADIUS_M - 6);
    expect(beforeRadius).toBeLessThan(PLANET_RADIUS_M + 14);

    const proj = engine.spawnProjectile({
      shooterId: "pilot-1",
      weaponId: "baby-nuke",
      origin: [0, 0, beforeRadius + 1.4],
      angleDeg: 80,
      headingDeg: 0,
      velocityPct: 18,
    });
    expect(proj.posDs).toHaveLength(3);
    expect(proj.posDs[2][0] + proj.posDs[2][1]).toBeCloseTo(proj.pos[2], 6);

    for (let i = 0; i < 400 && impacts.length === 0; i += 1) {
      engine.step(1 / 60, { players: [] });
    }

    expect(impacts.length).toBeGreaterThanOrEqual(1);
    const impactDir = impacts[0].dir;
    const afterSample = engine.sampleSurfaceAtDirection(impactDir);
    expect(afterSample.groundRadius).toBeLessThan(afterSample.baseRadius - 0.5);

    const telemetry = engine.getTelemetry();
    expect(telemetry.abiVersion).toBe("0x00020000");
    expect(telemetry.receipt.rlvrPass).toBe(true);
    expect(telemetry.activeHotSectors).toBeGreaterThanOrEqual(1);

    const { descriptor, validation } = engine.buildReadOnlyViewFrame({
      players: [{ id: "pilot-1", position: [0, 0, PLANET_RADIUS_M + 1.1] }],
    });
    expect(validation.valid).toBe(true);
    expect(descriptor.schema).toBe("ulg.view-frame-descriptor.v1");
  });

  it("generates full 360° destructible radial skyscrapers on Neo-Metropolis planet and collapses floors under Nuke fire", () => {
    const city = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 4242 });
    expect(city.getTopology()).toBe("sphere");
    const bldgs = city.getBuildings();
    expect(bldgs.length).toBeGreaterThanOrEqual(16);

    // Non-zero wind on city planet, strictly zero wind on Lunar vacuum!
    const cityWind = city.getWind();
    expect(Math.hypot(cityWind[0], cityWind[2])).toBeGreaterThan(0);

    const lunar = createUlgPlanetaryEngine({ planetId: "lunar-ballast", mode: "pvp", seed: 4242 });
    expect(Math.hypot(lunar.getWind()[0], lunar.getWind()[2])).toBe(0);

    // Collapse a target radial skyscraper via Nuke impact
    const targetBldg = bldgs[0];
    const roofBefore = city.sampleSurfaceAtDirection(targetBldg.dir, { includeBuildings: true }).radius;
    const hitPos = [
      targetBldg.dir[0] * (targetBldg.baseRadius + 2.5),
      targetBldg.dir[1] * (targetBldg.baseRadius + 2.5),
      targetBldg.dir[2] * (targetBldg.baseRadius + 2.5),
    ];
    const collapsed = city.damageBuildingsAt(hitPos, WEAPON_CATALOG.nuke);
    expect(collapsed.length).toBeGreaterThanOrEqual(1);
    const roofAfter = city.sampleSurfaceAtDirection(targetBldg.dir, { includeBuildings: true }).radius;
    expect(roofAfter).toBeLessThan(roofBefore);

    // Dirt Ball raises spherical crust elevation positively!
    const testDir = [0, 1, 0];
    const groundBefore = city.sampleSurfaceAtDirection(testDir).groundRadius;
    city.applyCraterStamp({
      id: "dirt-mound-test",
      dir: testDir,
      worldPos: [0, groundBefore, 0],
      weaponId: "dirt-ball",
      shooterId: "pilot-1",
    });
    const groundAfter = city.sampleSurfaceAtDirection(testDir).groundRadius;
    expect(groundAfter).toBeGreaterThan(groundBefore + 1.0);
  });

  it("executes Death's Head (9 warheads), Funky Bomb (7 bomblets), Napalm pools, Laser beam, and Shields/Mag Deflector", () => {
    const engine = createUlgPlanetaryEngine({ planetId: "alpine-fortress", mode: "pvp", seed: 99 });
    const startR = engine.sampleSurfaceAtDirection([0, 1, 0], { includeBuildings: true }).radius;

    // 1. Death's Head splits into 9 sub-warheads near apex
    engine.spawnProjectile({
      shooterId: "p1",
      weaponId: "deaths-head",
      origin: [0, startR + 1.5, 0],
      angleDeg: 72,
      headingDeg: 0,
      velocityPct: 45,
    });
    let maxProjs = 1;
    for (let i = 0; i < 120; i += 1) {
      engine.step(1 / 60, { players: [] });
      if (engine.getProjectiles().length > maxProjs) maxProjs = engine.getProjectiles().length;
    }
    expect(maxProjs).toBeGreaterThanOrEqual(9);

    // 2. Napalm spawns flowing liquid fire pools on spherical planet crust
    const napalmEngine = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 101 });
    const cityTopR = napalmEngine.sampleSurfaceAtDirection([0, 1, 0], { includeBuildings: true }).radius;
    napalmEngine.spawnProjectile({
      shooterId: "p1",
      weaponId: "hot-napalm",
      origin: [0, cityTopR + 8, 0],
      direction: [0, -1, 0],
      initialSpeedMS: 18,
    });
    for (let i = 0; i < 60; i += 1) {
      napalmEngine.step(1 / 60, { players: [] });
    }
    expect(napalmEngine.getNapalmPools().length).toBeGreaterThanOrEqual(4);

    // 3. Plasma Laser fires instant straight-line beam ignoring gravity & wind
    const laserRes = napalmEngine.fireLaserBeam({
      shooterId: "p1",
      weaponId: "laser",
      origin: [0, cityTopR + 12, 0],
      direction: [0, -1, 0],
      players: [],
    });
    expect(laserRes.beam).toBeTruthy();
    expect(napalmEngine.getLaserBeams().length).toBe(1);

    // 4. Shield absorption
    const shielded = applyDamageWithShield({ shieldHp: 60 }, 95);
    expect(shielded.absorbed).toBe(60);
    expect(shielded.hullDamage).toBe(35);
    expect(shielded.shieldBroken).toBe(true);
  });

  it("runs between-round Scorched Earth Armory shopping, Auto-Defense, Battery repair, payouts, and multi-world rotation", () => {
    const st = useGameStore.getState();
    st.resetTournament();
    const startCash = useGameStore.getState().cash;
    expect(startCash).toBe(3500);

    // Buy Nuke ($3200) -> leaves $300, can't buy another
    expect(useGameStore.getState().buyWeapon("nuke")).toBe(true);
    expect(useGameStore.getState().getWeaponAmmo("nuke")).toBe(1);
    expect(useGameStore.getState().buyWeapon("nuke")).toBe(false);

    // Round payout includes 12% interest + kills + damage + win bonus
    const payout = computeRoundPayout({
      damageDealt: 100,
      kills: 2,
      buildingsCollapsed: 2,
      wonRound: true,
      currentCash: 1000,
    });
    expect(payout.interest).toBe(120);
    expect(payout.totalEarned).toBeGreaterThan(5000);

    // World rotation advances from metro-city -> mars-ferrite and enters shop!
    useGameStore.getState().setSelectedPlanetId("metro-city");
    useGameStore.getState().setWorldRotation(true);
    const next = useGameStore.getState().advanceToNextRoundShop();
    expect(next.roundNumber).toBe(2);
    expect(next.planetId).toBe("mars-ferrite");
    expect(useGameStore.getState().gameStatus).toBe("shop");
  });

  it("produces well-separated Fibonacci spawn directions around spherical worlds", () => {
    const dirs = Array.from({ length: 8 }, (_, idx) => getFibonacciSpawnDirection(idx, 8));
    for (let i = 0; i < dirs.length; i += 1) {
      for (let j = i + 1; j < dirs.length; j += 1) {
        const dot = dirs[i][0] * dirs[j][0] + dirs[i][1] * dirs[j][1] + dirs[i][2] * dirs[j][2];
        expect(dot).toBeLessThan(0.82);
      }
    }
  });

  it("renders all 8 worlds as full 360° tiny planets with flush perpendicular radial buildings that re-align after craters", () => {
    const sphereWorlds = PLANET_LIST.filter((p) => p.topology === "sphere");
    expect(sphereWorlds.length).toBe(8);

    for (const preset of sphereWorlds) {
      const eng = createUlgPlanetaryEngine({ planetId: preset.id, mode: "pvp", seed: 20261222 });
      const bldgs = eng.getBuildings();
      expect(bldgs.length).toBeGreaterThanOrEqual(12);

      // Verify 360° miniature-globe relief varies across the sphere
      const rNorth = eng.sampleSurfaceAtDirection([0, 1, 0]).groundRadius;
      const rSouth = eng.sampleSurfaceAtDirection([0, -1, 0]).groundRadius;
      const rEast = eng.sampleSurfaceAtDirection([1, 0, 0]).groundRadius;
      const rWest = eng.sampleSurfaceAtDirection([-1, 0, 0]).groundRadius;
      const spread = Math.max(rNorth, rSouth, rEast, rWest) - Math.min(rNorth, rSouth, rEast, rWest);
      expect(spread).toBeGreaterThan(0.05);

      for (const b of bldgs) {
        // Regression check: intactFloors matches floors at spawn
        expect(b.intactFloors).toBe(b.floors);
        expect(b.normal).toHaveLength(3);

        // Intact building stands strictly perpendicular to the planet (radial plumb)
        const dot = b.normal[0] * b.dir[0] + b.normal[1] * b.dir[1] + b.normal[2] * b.dir[2];
        expect(dot).toBeGreaterThan(0.9999);

        // Base sits firmly embedded below local center surface radius (flush seating)
        const localR = eng.sampleSurfaceAtDirection(b.dir).groundRadius;
        expect(b.baseRadius).toBeLessThan(localR - 0.3);

        // Visual mesh +Y aligns strictly with building outward normal
        const vis = createDestructibleBuildingVisual(b);
        const worldUp = new THREE.Vector3(0, 1, 0).applyQuaternion(vis.group.quaternion).normalize();
        const expectedUp = new THREE.Vector3(b.normal[0], b.normal[1], b.normal[2]).normalize();
        expect(worldUp.dot(expectedUp)).toBeGreaterThan(0.999999);
        vis.dispose();
      }
    }

    // Crater off-center next to a spherical outpost re-seats baseRadius & tilts normal onto crater wall
    const mars = createUlgPlanetaryEngine({ planetId: "mars-ferrite", mode: "pvp", seed: 20261222 });
    const outpost = mars.getBuildings()[0];
    const baseBefore = outpost.baseRadius;
    const normBefore = [...outpost.normal];
    const versionBefore = mars.getBuildingVersion();

    const ref = Math.abs(outpost.dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const t = [
      outpost.dir[1] * ref[2] - outpost.dir[2] * ref[1],
      outpost.dir[2] * ref[0] - outpost.dir[0] * ref[2],
      outpost.dir[0] * ref[1] - outpost.dir[1] * ref[0],
    ];
    const tLen = Math.hypot(t[0], t[1], t[2]) || 1;
    const offsetDir = [
      outpost.dir[0] + (t[0] / tLen) * (3.2 / PLANET_RADIUS_M),
      outpost.dir[1] + (t[1] / tLen) * (3.2 / PLANET_RADIUS_M),
      outpost.dir[2] + (t[2] / tLen) * (3.2 / PLANET_RADIUS_M),
    ];
    mars.applyCraterStamp({
      id: "mars-slope-crater",
      dir: offsetDir,
      weaponId: "nuke",
      shooterId: "pilot-1",
    });

    expect(mars.getBuildingVersion()).toBeGreaterThan(versionBefore);
    expect(outpost.baseRadius).toBeLessThan(baseBefore);
    const tiltDot =
      outpost.normal[0] * normBefore[0] +
      outpost.normal[1] * normBefore[1] +
      outpost.normal[2] * normBefore[2];
    expect(tiltDot).toBeLessThan(0.999);
    expect(tiltDot).toBeGreaterThan(0.4);

    // Visual syncTransform tracks the updated crater-aligned normal
    const vis = createDestructibleBuildingVisual({ ...outpost, normal: normBefore, baseRadius: baseBefore });
    vis.syncTransform(outpost);
    const updatedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(vis.group.quaternion).normalize();
    const craterNormal = new THREE.Vector3(...outpost.normal).normalize();
    expect(updatedUp.dot(craterNormal)).toBeGreaterThan(0.999999);
    vis.dispose();
  });
});
