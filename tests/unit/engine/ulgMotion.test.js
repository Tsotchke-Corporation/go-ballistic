import { describe, expect, it } from "vitest";
import { stepNBodyInterleavedReference } from "@ulg-src/runtime/simulationModuleRegistry.js";
import { createUlgPlanetaryEngine, PLANET_RADIUS_M } from "../../../src/engine/ulgPlanetaryPhysics.js";
import { PHYSICS_DT } from "../../../src/engine/ulgMotion.js";

describe("ULG orbital motion", () => {
  it("uses the pinned N-body step for both a shell and a falling tank", () => {
    const engine = createUlgPlanetaryEngine({ planetId: "mars-ferrite" });
    engine.setWind([0, 0, 0]);
    const origin = [0, 0, PLANET_RADIUS_M + 25];
    const proj = engine.spawnProjectile({ origin, direction: [1, 0, 0], initialSpeedMS: 10 });
    const reference = (pos, vel) => stepNBodyInterleavedReference(
      [...pos, 1, ...vel, 0, 0, 0, 0, 1, 0, 0, 0, 0],
      { gravity: engine.getSurfaceGravity() * PLANET_RADIUS_M ** 2, softening: 0, dt: PHYSICS_DT },
    ).bodies.slice(0, 3);
    const expected = reference(proj.pos, proj.vel);
    engine.step(PHYSICS_DT);
    expect(proj.pos).toEqual([...expected]);
    const tank = engine.stepTank({ position: origin }, PHYSICS_DT);
    expect(tank.position).toEqual([...reference(origin, [0, 0, 0])]);
  });

  it("forecasts the live path with wind, guidance and deflection without advancing the world", () => {
    const engine = createUlgPlanetaryEngine();
    const players = [{ id: "enemy", position: [6, PLANET_RADIUS_M + 10, 3], shieldType: "mag", shieldHp: 50 }];
    engine.setWind([4, 0, -2]);
    const shot = { origin: [0, PLANET_RADIUS_M + 10, 0], direction: [1, 0.2, 0], players, homing: true, velocityPct: 40 };
    const before = engine.getTelemetry();
    const { points } = engine.predictTrajectory(shot);
    expect(engine.getTelemetry()).toEqual(before);
    expect(engine.getProjectiles()).toHaveLength(0);
    const live = engine.spawnProjectile(shot);
    expect(points.length).toBeGreaterThan(10);
    expect(points[0]).toEqual(live.pos);
    for (const point of points.slice(1, 11)) {
      for (let i = 0; i < 3; i++) engine.step(PHYSICS_DT, { players });
      expect(point).toEqual(live.pos);
    }
  });

  it("terminates the laser preview at the actual ray contact without detonating", () => {
    const engine = createUlgPlanetaryEngine();
    const shot = { weaponId: "laser", origin: [0, PLANET_RADIUS_M + 22, 0], direction: [0, -1, 0] };
    const preview = engine.predictTrajectory(shot);
    expect(preview.contact).toBe(true);
    expect(engine.getLaserBeams()).toHaveLength(0);
    expect(engine.getCraters()).toHaveLength(0);
    expect(engine.spawnProjectile(shot).beam.end).toEqual(preview.points.at(-1));
  });

  it.each([["roller", 0.45], ["hot-napalm", 0.3]])(
    "keeps %s sliding on the current crater surface",
    (weaponId, clearance) => {
      const engine = createUlgPlanetaryEngine({ planetId: "mars-ferrite", targetCount: 0 });
      engine.setWind([0, 0, 0]);
      const shell = engine.spawnProjectile({
        weaponId, origin: [0, PLANET_RADIUS_M + 12, 0], direction: [0.3, -1, 0], initialSpeedMS: 15,
      });
      for (let i = 0; i < 120 && shell.alive && !shell.rolling; i++) engine.step(PHYSICS_DT);
      const sliding = weaponId === "roller" ? [shell] : engine.getNapalmPools();
      expect(sliding.length).toBeGreaterThan(0);
      const start = [...sliding[0].pos];
      for (let i = 0; i < 20; i++) {
        engine.step(PHYSICS_DT);
        for (const body of sliding) {
          const ground = engine.sampleSurfaceAtDirection(body.pos).groundRadius;
          expect(Math.hypot(...body.pos)).toBeCloseTo(ground + clearance, 5);
          expect(body.vel.every(Number.isFinite)).toBe(true);
        }
      }
      expect(sliding[0].pos).not.toEqual(start);
    },
  );

  it("deploys and consumes a chute once and settles on the surface after knockback", () => {
    const engine = createUlgPlanetaryEngine();
    const spawn = engine.getSpawnForSlot(0);
    let tank = engine.applyTankImpulse(spawn, spawn.normal.map((x) => x * 11));
    let uses = 0;
    let deployed = false;
    for (let i = 0; i < 600; i++) {
      tank = engine.stepTank(tank, PHYSICS_DT, { hasChute: true });
      deployed ||= tank.chute;
      if (tank.usedChute) uses++;
      expect(tank.damage).toBe(0);
    }
    expect(deployed).toBe(true);
    expect(uses).toBe(1);
    expect(tank.chute).toBe(false);
    expect(Math.hypot(...tank.position)).toBeCloseTo(Math.hypot(...spawn.position), 3);
  });
});
