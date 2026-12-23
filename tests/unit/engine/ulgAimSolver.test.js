import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  computeLaunchDirection,
  createUlgPlanetaryEngine,
} from "../../../src/engine/ulgPlanetaryPhysics.js";
import {
  directionToAimAngles,
  getWorldTangentFrame,
  solveUlgAimForTarget,
} from "../../../src/engine/ulgAimSolver.js";
import {
  classifyTapGesture,
  computeAnalogStickVector,
  parallelTransportCameraUp,
} from "../../../src/renderer/arenaInputController.js";
import { PHYSICS_DT } from "../../../src/engine/ulgMotion.js";

describe("ULG aim solver and arena input controller", () => {
  it("round-trips world-stable launch directions at equator, mid-latitudes, poles, and terrain", () => {
    const cases = [
      { topology: "sphere", pos: [0, 0, 21], angle: 42, heading: 127 },
      { topology: "sphere", pos: [0, 21, 0.2], angle: 61, heading: 295 },
      { topology: "sphere", pos: [-12, -14, 10], angle: 28, heading: 15 },
      { topology: "terrain", pos: [8, 4, -6], angle: 53, heading: 212 },
    ];
    for (const c of cases) {
      const dir = computeLaunchDirection(c.pos, c.angle, c.heading, null, c.topology);
      const back = directionToAimAngles(c.pos, dir, c.topology);
      expect(back.angleDeg).toBeCloseTo(c.angle, 4);
      expect(back.headingDeg).toBeCloseTo(c.heading, 4);

      const frame = getWorldTangentFrame(c.pos, c.topology);
      const dotNE =
        frame.north[0] * frame.east[0] +
        frame.north[1] * frame.east[1] +
        frame.north[2] * frame.east[2];
      expect(Math.abs(dotNE)).toBeLessThan(1e-6);
    }
  });

  it("solves a curved ULG trajectory with wind without mutating world state and matches live flight", () => {
    const engine = createUlgPlanetaryEngine({ planetId: "metro-city", targetCount: 0 });
    engine.setWind([2.8, 0, -1.9]);
    const spawn = engine.getSpawnForSlot(0, 8);
    const origin = spawn.position;
    // Choose a surface target ~28 degrees away around the globe
    const frame = getWorldTangentFrame(origin, "sphere");
    const targetDir = [
      frame.normal[0] * Math.cos(0.46) + frame.east[0] * Math.sin(0.46),
      frame.normal[1] * Math.cos(0.46) + frame.east[1] * Math.sin(0.46),
      frame.normal[2] * Math.cos(0.46) + frame.east[2] * Math.sin(0.46),
    ];
    const surf = engine.sampleSurfaceAtDirection(targetDir, { includeBuildings: false });
    const r = surf.groundRadius ?? surf.radius;
    const targetPoint = targetDir.map((v) => v * r);

    const telemetryBefore = engine.getTelemetry();
    const sol = solveUlgAimForTarget({
      engine,
      origin,
      targetPoint,
      weaponId: "missile",
      maxVelocityPct: 100,
    });

    // Solver must be strictly read-only (preview without firing or mutating world)
    expect(engine.getTelemetry()).toEqual(telemetryBefore);
    expect(engine.getProjectiles()).toHaveLength(0);
    expect(engine.getCraters()).toHaveLength(0);

    expect(sol).not.toBeNull();
    expect(sol.contact).toBe(true);
    expect(sol.reachable).toBe(true);
    expect(sol.errorM).toBeLessThan(2.5);
    expect(Number.isInteger(sol.heading)).toBe(true);
    expect(Number.isInteger(sol.angle)).toBe(true);
    expect(Number.isInteger(sol.velocity)).toBe(true);

    // Fire the exact solved integer controls and confirm live ULG shell lands at the same impact point
    const dir = computeLaunchDirection(origin, sol.angle, sol.heading, null, "sphere");
    const live = engine.spawnProjectile({
      origin,
      direction: dir,
      velocityPct: sol.velocity,
      weaponId: "missile",
    });
    let impacted = null;
    for (let i = 0; i < 400 && live.alive; i += 1) {
      const stepOut = engine.step(PHYSICS_DT);
      if (stepOut.impacts.length > 0) {
        impacted = stepOut.impacts[0].position;
        break;
      }
    }
    expect(impacted).not.toBeNull();
    const liveErr = Math.hypot(
      impacted[0] - targetPoint[0],
      impacted[1] - targetPoint[1],
      impacted[2] - targetPoint[2],
    );
    expect(liveErr).toBeLessThan(3.0);
  });

  it("enforces damage-capped maxVelocityPct and flags unreachable far targets as capped", () => {
    const engine = createUlgPlanetaryEngine({ planetId: "mars-ferrite", targetCount: 0 });
    engine.setWind([0, 0, 0]);
    const spawn = engine.getSpawnForSlot(0, 8);
    // Target on the opposite hemisphere cannot be reached at 42% capped velocity
    const farPoint = spawn.normal.map((v) => -v * 20);
    const sol = solveUlgAimForTarget({
      engine,
      origin: spawn.position,
      targetPoint: farPoint,
      weaponId: "baby-missile",
      maxVelocityPct: 42,
    });
    expect(sol.velocity).toBeLessThanOrEqual(42);
    expect(sol.velocity).toBeGreaterThanOrEqual(10);
    expect(sol.capped).toBe(true);
    expect(engine.getProjectiles()).toHaveLength(0);
  });

  it("aims Plasma Laser along direct line of sight without spawning beams", () => {
    const engine = createUlgPlanetaryEngine({ planetId: "obsidian-iron", targetCount: 0 });
    const origin = [0, 21.2, 0];
    const targetPoint = [8, 25, 0];
    const sol = solveUlgAimForTarget({
      engine,
      origin,
      targetPoint,
      weaponId: "laser",
      maxVelocityPct: 75,
      currentVelocity: 85,
    });
    expect(sol.velocity).toBe(75);
    expect(sol.angle).toBeGreaterThan(15);
    expect(sol.angle).toBeLessThan(40);
    expect(engine.getLaserBeams()).toHaveLength(0);
    expect(engine.getCraters()).toHaveLength(0);
  });

  it("separates taps from drags, holds, secondary clicks, and multi-touch pinch gestures", () => {
    expect(
      classifyTapGesture({ startX: 100, startY: 100, endX: 104, endY: 103, durationMs: 120, pointerType: "mouse", button: 0 }).isTap,
    ).toBe(true);
    expect(
      classifyTapGesture({ startX: 100, startY: 100, endX: 118, endY: 100, durationMs: 120, pointerType: "mouse", button: 0 }).isTap,
    ).toBe(false);
    expect(
      classifyTapGesture({ startX: 100, startY: 100, endX: 102, endY: 101, durationMs: 600, pointerType: "mouse", button: 0 }).isTap,
    ).toBe(false);
    expect(
      classifyTapGesture({ startX: 100, startY: 100, endX: 101, endY: 101, durationMs: 100, pointerType: "mouse", button: 2 }).isTap,
    ).toBe(false);
    expect(
      classifyTapGesture({ startX: 100, startY: 100, endX: 108, endY: 108, durationMs: 140, pointerType: "touch" }).isTap,
    ).toBe(true);
    expect(
      classifyTapGesture({ startX: 100, startY: 100, endX: 102, endY: 102, durationMs: 140, pointerType: "touch", wasMultiTouch: true }).isTap,
    ).toBe(false);
  });

  it("computes deadzoned analog stick magnitudes and zeroes cleanly on release", () => {
    expect(computeAnalogStickVector(0, 0, 40, 0.16)).toMatchObject({ analogX: 0, analogY: 0, magnitude: 0 });
    expect(computeAnalogStickVector(3, -3, 40, 0.16)).toMatchObject({ analogX: 0, analogY: 0, magnitude: 0 });
    const half = computeAnalogStickVector(0, -24, 40, 0.16);
    expect(half.analogX).toBeCloseTo(0, 5);
    expect(half.analogY).toBeGreaterThan(0.4);
    expect(half.analogY).toBeLessThan(0.7);
    const full = computeAnalogStickVector(80, 0, 40, 0.16);
    expect(full.analogX).toBeCloseTo(1, 5);
    expect(full.analogY).toBeCloseTo(0, 5);
    expect(full.knobX).toBeCloseTo(40, 5);
  });

  it("parallel-transports camera.up orthogonally over spherical poles without flipping", () => {
    const camera = new THREE.PerspectiveCamera(60, 1, 0.2, 600);
    camera.position.set(0, 0, 64);
    camera.up.set(0, 1, 0);
    let prev = camera.position.clone();
    // Sweep camera continuously over the north pole to the far hemisphere
    for (let step = 1; step <= 24; step += 1) {
      const theta = (step / 24) * Math.PI * 1.15;
      camera.position.set(0, Math.sin(theta) * 64, Math.cos(theta) * 64);
      parallelTransportCameraUp(camera, prev, camera.position);
      const dir = camera.position.clone().normalize();
      expect(camera.up.length()).toBeCloseTo(1, 5);
      expect(Math.abs(camera.up.dot(dir))).toBeLessThan(1e-5);
      expect(Number.isFinite(camera.up.x) && Number.isFinite(camera.up.y) && Number.isFinite(camera.up.z)).toBe(true);
      prev = camera.position.clone();
    }
  });
});
