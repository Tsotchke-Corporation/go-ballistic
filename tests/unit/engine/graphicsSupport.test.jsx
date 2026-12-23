import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import fs from "node:fs";
import * as THREE from "three";
import { evaluateUlgCraterFormation } from "../../../src/engine/ulgCraterDynamics.js";
import { stepUlgBlastPlume } from "../../../src/engine/ulgMpmBlastEngine.js";
import { createUlgPlanetaryEngine } from "../../../src/engine/ulgPlanetaryPhysics.js";
import { createGpuDebris } from "../../../src/engine/ulgGpuDebris.js";
import { chooseGraphicsTier, createResolutionGovernor } from "../../../src/renderer/graphicsQuality.js";
import { createDestructibleBuildingVisual } from "../../../src/renderer/buildingModels.js";
import { createArenaPointerController } from "../../../src/renderer/arenaInputController.js";
import { useOpenGameSDK } from "../../../src/hooks/useOpenGameSDK.js";

const sdkOptions = vi.hoisted(() => []);
vi.mock("@opusgamelabs/game-sdk", () => ({
  default: class { constructor(options) { sdkOptions.push(options); } init() {} on() {} },
  SDKEvents: { OnReady: "ready" },
}));

describe("graphics support", () => {
  it("still accepts taps after the browser loses a finger lift", () => {
    const canvas = document.createElement("canvas");
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
    const onTapPick = vi.fn();
    const pointer = createArenaPointerController({ domElement: canvas, onTapPick });
    const send = (type, pointerId, isPrimary) => canvas.dispatchEvent(
      Object.assign(new Event(type), { pointerId, isPrimary, pointerType: "touch", button: 0, clientX: 50, clientY: 50 }),
    );
    send("pointerdown", 1, true);
    send("pointerdown", 2, true);
    send("pointerup", 2, true);
    expect(onTapPick).toHaveBeenCalledTimes(1);
    send("pointerdown", 3, true);
    send("pointerdown", 4, false);
    send("pointerup", 4, false);
    send("pointerup", 3, true);
    expect(onTapPick).toHaveBeenCalledTimes(1);
    pointer.dispose();
  });

  it("turns off the platform widget that covered the top of the screen", () => {
    renderHook(() => useOpenGameSDK());
    expect(sdkOptions[0].ui.usePointsWidget).toBe(false);
  });

  it("recovers once from a release that removed the old bundle", () => {
    const script = fs.readFileSync("index.html", "utf8").match(/<script>([\s\S]*?)<\/script>/)[1];
    const handlers = {};
    const store = {};
    const replace = vi.fn();
    const root = { childElementCount: 0, innerHTML: "" };
    new Function("addEventListener", "sessionStorage", "location", "document", script)(
      (type, fn) => { handlers[type] = fn; },
      { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
      { href: "https://example.test/?room=A", replace },
      { readyState: "complete", getElementById: () => root },
    );
    const gone = { target: { tagName: "SCRIPT", src: "https://example.test/assets/index-old.js" } };
    handlers.error(gone);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0][0].searchParams.get("room")).toBe("A");
    handlers.error(gone);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(root.innerHTML).toContain("Try again");
  });

  it("picks a cheap tier for software rendering and lowers sharpness when slow", () => {
    expect(chooseGraphicsTier({ rendererName: "SwiftShader" }).name).toBe("low");
    expect(chooseGraphicsTier({ coarsePointer: true }).name).toBe("medium");
    const apply = vi.fn();
    const governor = createResolutionGovernor({ initial: 1, apply });
    for (let i = 0; i < 60; i += 1) governor.sample(0.04);
    expect(governor.ratio).toBeLessThan(1);
    expect(apply).toHaveBeenCalled();
  });

  it("opens a crater over time and settles at its final shape", () => {
    const dynamics = { formationS: 1, slump: 0.5, melt: 0 };
    expect(evaluateUlgCraterFormation(dynamics, 0).depth).toBe(0);
    expect(evaluateUlgCraterFormation(dynamics, 1).depth).toBeGreaterThan(1);
    expect(evaluateUlgCraterFormation(dynamics, 9)).toEqual({ depth: 1, rim: 1, settled: true });
  });

  it("cools and lifts hot gas in air, at the same rate for any frame time", () => {
    const make = () => ({ ageS: 0, tempK: 6000, riseM: 0, riseMS: 0, radiusM: 2, fullRadiusM: 6, sizeM: 6, unburned: 0 });
    const [a, b] = [make(), make()];
    for (let i = 0; i < 60; i += 1) stepUlgBlastPlume(a, 1 / 60);
    for (let i = 0; i < 120; i += 1) stepUlgBlastPlume(b, 1 / 120);
    expect(a.tempK).toBeLessThan(4000);
    expect(a.riseM).toBeGreaterThan(0.5);
    expect(Math.abs(a.tempK - b.tempK) / a.tempK).toBeLessThan(0.1);
  });

  it("keeps the CPU debris path when there is no GPU device", async () => {
    expect(await createGpuDebris(null, { planetRadiusM: 20 })).toBeNull();
  });

  it("only calls ULG GPU functions that exist, so WebGPU cannot fail silently", () => {
    const source = fs.readFileSync("src/engine/ulgWebGpuAccelerator.js", "utf8");
    const used = new Set(source.match(/ulg_gpu_\w+/g));
    const runtime = fs.readFileSync("vendor/ulg/ulg-core/runtime/gpuHandles.js", "utf8");
    expect(used.size).toBeGreaterThan(5);
    for (const name of used) expect(runtime).toMatch(new RegExp(`\\b${name}\\(`));
  });

  it("cuts a building model into cells without losing any of its surface", () => {
    const engine = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 5 });
    const b = engine.getBuildings()[0];
    const visual = createDestructibleBuildingVisual(b);
    const area = (group) => {
      let sum = 0;
      group.traverse((mesh) => {
        const p = mesh.geometry?.attributes.position;
        if (!p) return;
        const [u, v, w] = [0, 1, 2].map(() => new THREE.Vector3());
        for (let i = 0; i < p.count; i += 3) {
          u.fromBufferAttribute(p, i); v.fromBufferAttribute(p, i + 1); w.fromBufferAttribute(p, i + 2);
          sum += v.sub(u).cross(w.sub(u)).length() / 2;
        }
      });
      return sum;
    };
    const all = Array.from(b.cells, (_, i) => i);
    const parts = all.reduce((sum, i) => sum + area(visual.cellMeshes([i])), 0);
    expect(parts).toBeCloseTo(area(visual.cellMeshes(all)), 1);
    expect(parts).toBeGreaterThan(b.width * b.floors * b.floorHeight);
    visual.dispose();
  });
});
