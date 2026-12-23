import { describe, it, expect } from "vitest";
import { createUlgPlanetaryEngine } from "../../../src/engine/ulgPlanetaryPhysics.js";
import { getFallbackMaterialRow, getWeaponSpec } from "../../../src/engine/ulgMaterialCatalog.js";
import { encodeCells, structuralStrengths, toWorld } from "../../../src/engine/ulgStructures.js";

const world = (options = {}) => createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 77, ...options });
const tallest = (engine) => [...engine.getBuildings()].sort((a, b) => b.floors - a.floors)[0];
const standing = (b) => b.cells.reduce((n, c) => n + c, 0);
const strike = (engine, b, weaponId, at = 0.15) =>
  engine.damageBuildingsAt(toWorld(b, [b.width * 0.5 + 0.1, b.floors * b.floorHeight * at, 0]), getWeaponSpec(weaponId));

describe("ULG bonded structures", () => {
  it("drops a tower whose base is blown out, and the pieces come to rest on the crust", () => {
    const engine = world();
    const b = tallest(engine);
    const before = standing(b);
    const rows = strike(engine, b, "missile");
    expect(rows.some((r) => r.buildingId === b.id)).toBe(true);
    expect(standing(b)).toBeLessThan(before / 2);
    const bodies = engine.getStructureBodies();
    expect(bodies.length).toBeGreaterThan(0);
    const high = Math.max(...bodies.map((x) => Math.hypot(...x.pos)));
    for (let i = 0; i < 900 && !engine.getStructureBodies().every((x) => x.asleep); i += 1) engine.step(1 / 60, { players: [] });
    for (const body of engine.getStructureBodies()) {
      expect(body.pos.every(Number.isFinite)).toBe(true);
      const r = Math.hypot(...body.pos);
      expect(r).toBeLessThan(high);
      expect(r).toBeGreaterThan(engine.sampleSurfaceAtDirection(body.pos).groundRadius - 0.6);
    }
  });

  it("leaves the lower floors up when only the top is hit", () => {
    const engine = world();
    const b = tallest(engine);
    strike(engine, b, "missile", 0.8);
    expect([...b.cells].slice(0, 9)).toEqual(Array(9).fill(1));
    expect(standing(b)).toBeLessThan(b.floors * 9);
  });

  it("ranks materials by ULG strength", () => {
    const [brick, steel] = ["Firebrick", "SerpentiniteSteel"].map((s) => structuralStrengths(getFallbackMaterialRow(s)));
    expect(brick.dynamicPa).toBeLessThan(steel.dynamicPa);
  });

  it("gives a peer the same skyline from the exported cells, and never rebuilds", () => {
    const a = world();
    const b = world();
    const hit = tallest(a);
    strike(a, hit, "missile", 0.6);
    const twin = b.getBuildings().find((x) => x.id === hit.id);
    b.applyBuildingStateList(a.exportBuildingStates(), { quiet: true });
    expect(encodeCells(twin)).toBe(encodeCells(hit));
    expect(b.getStructureBodies()).toHaveLength(0);
    b.applyBuildingStateList([{ id: twin.id, intactFloors: twin.floors }]);
    expect(encodeCells(twin)).toBe(encodeCells(hit));
  });

  it("fells a building when a crater takes the ground from under it", () => {
    const broken = [];
    const engine = world({ onBuildingBroken: (e) => broken.push(e) });
    const b = tallest(engine);
    engine.applyCraterStamp({ id: "pit", dir: b.dir, worldPos: toWorld(b, [0, 0, 0]), weaponId: "nuke", shooterId: "me" });
    engine.step(1 / 60, { players: [] });
    expect(standing(b)).toBe(0);
    expect(broken.find((e) => e.row.buildingId === b.id).shooterId).toBe("me");
  });

  it("does not replay collapses for craters received on joining", () => {
    const engine = world();
    const b = tallest(engine);
    engine.applyCraterStamp({ id: "old", dir: b.dir, worldPos: toWorld(b, [0, 0, 0]), weaponId: "nuke", quiet: true });
    engine.step(1 / 60, { players: [] });
    expect(engine.getStructureBodies()).toHaveLength(0);
  });
});
