import { describe, expect, it } from "vitest";
import { getTectonics, PLANET_RADIUS_M } from "../../../src/engine/ulgTectonics.js";
import { createUlgPlanetaryEngine } from "../../../src/engine/ulgPlanetaryPhysics.js";
import { PLANET_LIST } from "../../../src/engine/ulgMaterialCatalog.js";

const spread = (n) => Array.from({ length: n }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * 2.39996;
  return [Math.cos(a) * r, y, Math.sin(a) * r];
});
const mean = (list) => list.reduce((sum, v) => sum + v, 0) / Math.max(1, list.length);

describe("plate tectonics", () => {
  it("makes worlds at least twice the old 20 m radius", () => {
    expect(PLANET_RADIUS_M).toBeGreaterThanOrEqual(40);
  });

  it("raises land where plates collide and sinks it where they part", () => {
    const world = getTectonics("alpine", 7);
    const land = spread(9000).map((n) => world.sample(n)).filter((g) => g.land > 0.9 && g.lava === 0);
    const calm = mean(land.filter((g) => Math.abs(g.converge) < 0.1).map((g) => g.height));
    expect(mean(land.filter((g) => g.converge > 0.6).map((g) => g.height))).toBeGreaterThan(calm + 1);
    expect(mean(land.filter((g) => g.rift > 0.6).map((g) => g.height))).toBeLessThan(calm - 1);
  });

  it("is continuous, the same for every peer, and leaves dry ground on every world", () => {
    for (const preset of PLANET_LIST) {
      const world = getTectonics(preset.biome, 99);
      const heights = spread(1500).map((n) => {
        const near = n.map((v, i) => v + (i === 0 ? 1e-6 : 0));
        const l = Math.hypot(...near);
        const h = world.sample(n).height;
        expect(Math.abs(world.sample(near.map((v) => v / l)).height - h)).toBeLessThan(0.01);
        return h;
      });
      expect(Math.max(...heights)).toBeLessThan(16);
      const shore = Number.isFinite(preset.seaRadius) ? preset.seaRadius - PLANET_RADIUS_M : -99;
      expect(heights.filter((h) => h > shore).length / heights.length).toBeGreaterThan(0.5);
    }
  });
});

describe("volcanoes", () => {
  const calm = () => createUlgPlanetaryEngine({ planetId: "volcanic-io", mode: "pvp" });

  it("erupt on their own clock, throw bombs and leave lava that does not hold up a turn", () => {
    const engine = calm();
    let bombs = 0, pools = 0, settled = true;
    for (let i = 0; i < 60 * 130; i += 1) {
      const res = engine.step(1 / 60, { players: [] });
      bombs = Math.max(bombs, engine.getLavaBombs().length);
      pools = Math.max(pools, engine.getNapalmPools().length);
      settled &&= res.isSettled;
      if (bombs && pools) break;
    }
    expect(bombs).toBeGreaterThan(0);
    expect(pools).toBeGreaterThan(0);
    expect(engine.getNapalmPools().every((p) => p.natural)).toBe(true);
    expect(settled).toBe(true);
  });

  it("go off when a shell lands in the vent", () => {
    const erupted = [];
    const engine = createUlgPlanetaryEngine({ planetId: "volcanic-io", mode: "pvp", onEruption: (e) => erupted.push(e.volcanoId) });
    const [volcano] = engine.getVolcanoes();
    const r = engine.sampleSurfaceAtDirection(volcano.dir).groundRadius;
    engine.detonateAt({ position: volcano.dir.map((v) => v * r), weaponId: "missile", shooterId: "a" });
    expect(erupted).toEqual([volcano.id]);
  });

  it("keep buildings and spawns off their slopes", () => {
    for (const { id } of PLANET_LIST) {
      const engine = createUlgPlanetaryEngine({ planetId: id, mode: "pvp" });
      const dirs = [...engine.getBuildings().map((b) => b.dir), ...Array.from({ length: 8 }, (_, i) => engine.getSpawnForSlot(i).dir)];
      for (const v of engine.getVolcanoes()) {
        for (const d of dirs) expect(d[0] * v.dir[0] + d[1] * v.dir[1] + d[2] * v.dir[2]).toBeLessThanOrEqual(v.cos);
      }
    }
  });
});
