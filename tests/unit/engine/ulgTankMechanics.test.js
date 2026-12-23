import { describe, it, expect } from "vitest";
import { burnLeakedFuel, detonateCharge } from "../../../src/engine/ulgEnergetics.js";
import {
  createTankMechanics, damageTankMechanics, decodeMechanics, encodeMechanics, gunState, scorchTank, stepTankMechanics, tankLoss,
} from "../../../src/engine/ulgTankMechanics.js";

const run = (tank, seconds, input = { throttle: 1 }) => {
  let out;
  for (let i = 0; i < seconds * 60; i += 1) out = stepTankMechanics(tank, 1 / 60, input);
  return out;
};

describe("tank machinery", () => {
  it("reaches full speed when healthy and never overheats", () => {
    const tank = createTankMechanics();
    expect(run(tank, 3).drive).toBeGreaterThan(0.9);
    run(tank, 60);
    expect(tank.engineTempK).toBeLessThan(400);
  });

  it("stops within half a metre when the driver lets go", () => {
    const tank = createTankMechanics();
    run(tank, 3);
    let metres = 0;
    for (let i = 0; i < 60; i += 1) metres += stepTankMechanics(tank, 1 / 60, { throttle: 0 }).drive * 7.2 / 60;
    expect(metres).toBeLessThan(0.5);
  });

  it("breaks the parts on the side that was hit", () => {
    const rear = createTankMechanics();
    damageTankMechanics(rear, { dir: [0, 0, 1], damage: 60 });
    expect(rear.parts.engine).toBeLessThan(rear.parts.gun);
    const right = createTankMechanics();
    damageTankMechanics(right, { dir: [-1, 0, 0], damage: 60 });
    expect(right.parts.rightTrack).toBeLessThan(right.parts.leftTrack);
  });

  it("slows with a worn engine, stops without one, and pulls toward a lost track", () => {
    const worn = createTankMechanics();
    worn.parts.engine = 0.4;
    const slow = run(worn, 3).drive;
    expect(slow).toBeGreaterThan(0);
    expect(slow).toBeLessThan(0.9);
    const dead = createTankMechanics();
    dead.parts.engine = 0;
    expect(stepTankMechanics(dead, 1 / 60, { throttle: 1 }).drive).toBe(0);
    const [left, right] = ["leftTrack", "rightTrack"].map((id) => {
      const tank = createTankMechanics();
      tank.parts[id] = 0.3;
      return run(tank, 1).pull;
    });
    expect(Math.sign(left)).toBe(-Math.sign(right));
  });

  it("weakens the gun and survives a network round trip", () => {
    const tank = createTankMechanics();
    expect(gunState(tank)).toEqual({ velocityScale: 1, cooldownScale: 1 });
    tank.parts.gun = 0.2;
    expect(gunState(tank).velocityScale).toBeLessThan(1);
    expect(gunState(tank).cooldownScale).toBeGreaterThan(1);
    expect(decodeMechanics(encodeMechanics(tank)).parts.gun).toBeCloseTo(0.2, 1);
    expect(decodeMechanics("junk!")).toBeNull();
    expect(decodeMechanics(undefined)).toBeNull();
  });
});

describe("ULG energetics", () => {
  it("takes shell energy from a real reaction and scales it by charge", () => {
    const small = detonateCharge("baby-missile");
    const large = detonateCharge("missile");
    expect(small.equation).toBe("CH4 + 2 O2");
    expect(large.energyJ).toBeGreaterThan(small.energyJ);
    expect(large.productTempK).toBeGreaterThan(2000);
    expect(detonateCharge("nuke").energyJ).toBeGreaterThan(large.energyJ);
    expect(detonateCharge("laser")).toBeNull();
  });

  it("does not burn leaked fuel in vacuum", () => {
    expect(JSON.stringify(burnLeakedFuel(1, true))).not.toBe(JSON.stringify(burnLeakedFuel(1, false)));
  });
});

describe("losing a tank", () => {
  it("takes a frame that is torn apart, not a number that runs out", () => {
    const tank = createTankMechanics();
    expect(tankLoss(tank)).toBeNull();
    let hits = 0;
    while (!tank.lost && hits < 10) { damageTankMechanics(tank, { dir: [0, 0, 1], damage: 60 }); hits += 1; }
    expect(hits).toBeGreaterThan(1);
    expect(hits).toBeLessThan(5);
  });

  it("holds longer when hit on the thick front plate than from behind", () => {
    const [front, rear] = [[0, 0, -1], [0, 0, 1]].map((dir) => {
      const tank = createTankMechanics();
      damageTankMechanics(tank, { dir, damage: 60 });
      return tank.frame;
    });
    expect(front).toBeGreaterThan(rear);
  });

  it("is abandoned once it can neither move nor shoot", () => {
    const tank = createTankMechanics();
    tank.parts.leftTrack = tank.parts.rightTrack = 0;
    expect(tankLoss(tank)).toBeNull();
    tank.parts.gun = 0;
    expect(tankLoss(tank)).toBe("ABANDONED");
  });

  it("overheats in lava", () => {
    const tank = createTankMechanics();
    const before = tank.engineTempK;
    scorchTank(tank, 10);
    expect(tank.engineTempK).toBeGreaterThan(before);
    expect(tank.parts.cooling).toBeLessThan(1);
  });
});
