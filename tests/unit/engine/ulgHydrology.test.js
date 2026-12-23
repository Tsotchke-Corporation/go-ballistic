import { describe, expect, it } from "vitest";
import { createWaterSim, getHydrology, waterSphere } from "../../../src/engine/ulgHydrology.js";
import { createUlgPlanetaryEngine } from "../../../src/engine/ulgPlanetaryPhysics.js";
import { PLANET_RADIUS_M } from "../../../src/engine/ulgTectonics.js";

const SEED = 20261222;
function flooded(planetId) {
  const physics = createUlgPlanetaryEngine({ planetId, mode: "solo", seed: SEED, targetCount: 2 });
  const hydrology = physics.getHydrology();
  const sim = createWaterSim({
    hydrology, seaRadius: physics.getPreset().seaRadius ?? null, gravityMS2: physics.getSurfaceGravity(),
    sampleGround: (n) => physics.sampleSurfaceAtDirection(n).groundRadius,
  });
  sim.reset();
  return { physics, hydrology, sim };
}
const dirOf = (i) => [...waterSphere().directions.subarray(i * 3, i * 3 + 3)];
const level = (sim, i) => sim.ground[i] + sim.depth[i];

/** A dry-land spot in the middle of a river. */
function midRiver({ hydrology }) {
  const path = [...hydrology.springs].sort((a, b) => b.path.length - a.path.length)[0].path;
  const k = path.findIndex((i, at) => at > path.length * 0.3 && hydrology.lakes.every((l) => dirOf(i).reduce((s, v, a) => s + v * l.dir[a], 0) < 0.97));
  return { path, k, cell: path[k] };
}

describe("rivers", () => {
  it("run downhill from springs to the sea and look the same to every peer", () => {
    const sea = -1;
    const h = getHydrology("city", SEED, sea);
    expect(h.springs.length).toBeGreaterThan(3);
    for (const s of h.springs) expect(h.ground[s.path.at(-1)]).toBeLessThan(h.ground[s.path[0]]);
    getHydrology("alpine", 1, sea); getHydrology("ice", 2, sea); getHydrology("volcanic", 3, sea);
    getHydrology("city", 4, sea); getHydrology("city", 5, sea); getHydrology("city", 6, sea);
    const again = getHydrology("city", SEED, sea);
    expect(again).not.toBe(h);
    expect(again.carve).toEqual(h.carve);
    expect(getHydrology("lunar", SEED)).toBeNull();
  });

  it("neither create nor lose water between cells", () => {
    const { sim, hydrology } = flooded("alpine-fortress");
    const cells = sim.getWet().filter((i) => sim.depth[i] > 0);
    expect(cells.length).toBeGreaterThan(500);
    expect(sim.depth.every((d) => d >= 0 && d < 8)).toBe(true);
    // Without springs or an outlet nearby a closed lake keeps its volume.
    const before = sim.volume();
    sim.tick();
    const added = hydrology.springs.length * hydrology.fluid.flow / 30;
    expect(sim.volume() - before).toBeLessThan(added + 0.02);
  });

  it("fill a crater blown into their bed", () => {
    const w = flooded("metro-city");
    const { cell } = midRiver(w);
    const dir = dirOf(cell);
    w.physics.detonateAt({ position: dir.map((v) => v * (PLANET_RADIUS_M + w.sim.ground[cell])), weaponId: "missile", shooterId: "t" });
    const crater = w.physics.getCraters().at(-1);
    w.sim.refreshGround(crater.dir, crater.radiusM);
    w.sim.boil(crater.dir, crater.radiusM);
    expect(w.sim.depth[cell]).toBe(0);
    for (let i = 0; i < 30 * 45; i += 1) w.sim.tick();
    expect(w.sim.depth[cell]).toBeGreaterThan(0.8);
  });

  it("back up behind a dirt dam and find another way", () => {
    const w = flooded("metro-city");
    const { path, k, cell } = midRiver(w);
    const upstream = path[Math.max(0, k - 12)];
    const before = level(w.sim, upstream), wetBefore = new Set(w.sim.getWet().filter((i) => w.sim.depth[i] > 0.05));
    const dir = dirOf(cell);
    w.physics.detonateAt({ position: dir.map((v) => v * (PLANET_RADIUS_M + w.sim.ground[cell])), weaponId: "dirt-ball", shooterId: "t" });
    const mound = w.physics.getCraters().at(-1);
    expect(mound.isDirtAdd).toBe(true);
    w.sim.refreshGround(mound.dir, mound.radiusM);
    for (let i = 0; i < 30 * 45; i += 1) w.sim.tick();
    expect(level(w.sim, upstream)).toBeGreaterThan(before + 0.2);
    expect(w.sim.getWet().filter((i) => w.sim.depth[i] > 0.05 && !wetBefore.has(i)).length).toBeGreaterThan(30);
  });
});
