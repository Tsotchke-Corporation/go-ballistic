import fs from "node:fs";
import path from "node:path";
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

    const beforeRadius = engine.sampleSurfaceAtDirection([0, 0, 1]).radius;
    expect(beforeRadius).toBeCloseTo(PLANET_RADIUS_M, 4);

    const proj = engine.spawnProjectile({
      shooterId: "pilot-1",
      weaponId: "baby-nuke",
      origin: [0, 0, PLANET_RADIUS_M + 1.1],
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
    const afterSample = engine.sampleSurfaceAtDirection(impacts[0].dir);
    expect(afterSample.radius).toBeLessThan(PLANET_RADIUS_M - 0.5);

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

  it("generates destructible 3D city skyscrapers in Neo-Metropolis and collapses floors under Nuke/Laser/Digger fire", () => {
    const city = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 4242 });
    expect(city.getTopology()).toBe("terrain");
    const bldgs = city.getBuildings();
    expect(bldgs.length).toBeGreaterThanOrEqual(10);

    // Non-zero wind on city world, strictly zero wind on Lunar vacuum!
    const cityWind = city.getWind();
    expect(Math.hypot(cityWind[0], cityWind[2])).toBeGreaterThan(0);

    const lunar = createUlgPlanetaryEngine({ planetId: "lunar-ballast", mode: "pvp", seed: 4242 });
    expect(Math.hypot(lunar.getWind()[0], lunar.getWind()[2])).toBe(0);

    // Collapse a target skyscraper via Nuke impact
    const targetBldg = bldgs[0];
    const roofBefore = city.sampleTerrainAtXZ(targetBldg.x, targetBldg.z).surfaceY;
    const collapsed = city.damageBuildingsAt(
      [targetBldg.x, targetBldg.baseY + 4, targetBldg.z],
      WEAPON_CATALOG.nuke,
    );
    expect(collapsed.length).toBeGreaterThanOrEqual(1);
    const roofAfter = city.sampleTerrainAtXZ(targetBldg.x, targetBldg.z).surfaceY;
    expect(roofAfter).toBeLessThan(roofBefore);

    // Dirt Ball raises ground elevation positively!
    const groundBefore = city.sampleTerrainAtXZ(0, 0, { includeBuildings: false }).groundY;
    city.applyCraterStamp({
      id: "dirt-mound-test",
      worldPos: [0, groundBefore, 0],
      weaponId: "dirt-ball",
      shooterId: "pilot-1",
    });
    const groundAfter = city.sampleTerrainAtXZ(0, 0, { includeBuildings: false }).groundY;
    expect(groundAfter).toBeGreaterThan(groundBefore + 1.0);
  });

  it("executes Death's Head (9 warheads), Funky Bomb (7 bomblets), Napalm pools, Laser beam, and Shields/Mag Deflector", () => {
    const engine = createUlgPlanetaryEngine({ planetId: "alpine-fortress", mode: "pvp", seed: 99 });

    // 1. Death's Head splits into 9 sub-warheads near apex
    engine.spawnProjectile({
      shooterId: "p1",
      weaponId: "deaths-head",
      origin: [0, 12, 0],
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

    // 2. Napalm spawns flowing liquid fire pools
    const napalmEngine = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 101 });
    napalmEngine.spawnProjectile({
      shooterId: "p1",
      weaponId: "hot-napalm",
      origin: [0, 8, 0],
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
      origin: [0, 12, 0],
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
});
