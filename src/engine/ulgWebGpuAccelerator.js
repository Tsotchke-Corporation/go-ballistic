/**
 * Optional ULG 2.0 + PeerCompute WebGPU Crater Shockwave Accelerator
 *
 * Uses PeerCompute's `GPUHubManager` (`@peercompute/gpu-hub`) and capability
 * probing (`probeCapabilities`, `inferHardwareTier` from `@peercompute/core`)
 * together with ULG 2.0's synchronous opaque GPU handle runtime
 * (`createUlgGpuHandleRuntime` from `@ulg-core/runtime/gpuHandles.js`).
 *
 * Runs a zero-CAS `@workgroup_size(64)` WGSL spherical shockwave & thermal
 * impulse pass whenever WebGPU is available, and falls back gracefully to the
 * deterministic CPU path with zero errors when WebGPU is unavailable.
 */

import { GPUHubManager } from "@peercompute/gpu-hub";
import { inferHardwareTier, probeCapabilities } from "@peercompute/core";
import { createUlgGpuHandleRuntime } from "@ulg-core/runtime/gpuHandles.js";

const GPU_USAGE = {
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
};

export const SHOCKWAVE_WGSL = /* wgsl */ `
struct ShockParams {
  impact_dir: vec4<f32>,
  radius_depth_temp_dt: vec4<f32>,
  count_pad: vec4<u32>,
};

@group(0) @binding(0) var<uniform> params: ShockParams;
@group(0) @binding(1) var<storage, read_write> sector_energy: array<vec4<f32>>;

@compute @workgroup_size(64)
fn shockwave_step(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = params.count_pad.x;
  if (idx >= total) {
    return;
  }
  let cur = sector_energy[idx];
  let dt = params.radius_depth_temp_dt.w;
  let cool = exp(-0.08 * dt);
  let sector_dir = normalize(vec3<f32>(
    select(-1.0, 1.0, (idx & 1u) != 0u),
    select(-1.0, 1.0, (idx & 2u) != 0u),
    select(-1.0, 1.0, (idx & 4u) != 0u)
  ));
  let align = max(0.0, dot(sector_dir, normalize(params.impact_dir.xyz)));
  let boost = align * params.radius_depth_temp_dt.y * 0.25;
  sector_energy[idx] = vec4<f32>(
    cur.x * cool + boost,
    max(295.0, cur.y * cool + align * params.radius_depth_temp_dt.z * 0.15),
    clamp(cur.z * cool + align * 0.35, 0.0, 1.0),
    cur.w + dt
  );
}
`;

function withTimeout(promise, ms, fallbackValue = null) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallbackValue), ms);
    }),
  ]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

export async function createUlgWebGpuAccelerator() {
  let capabilityProfile = null;
  let hardwareTier = "cpu-fallback";
  try {
    capabilityProfile = await withTimeout(probeCapabilities({ timeoutMs: 1200 }), 1500, null);
    if (capabilityProfile) {
      const inferred = inferHardwareTier(capabilityProfile);
      hardwareTier = String(inferred?.tier || inferred || "medium");
    }
  } catch {
    hardwareTier = "cpu-fallback";
  }

  const gpuHub = new GPUHubManager();
  let device = null;
  let gpuHandles = null;
  let pipelineH = null;
  let paramsH = null;
  let sectorsH = null;
  let bindGroupH = null;
  let dispatches = 0;

  if (typeof globalThis.navigator !== "undefined" && globalThis.navigator?.gpu?.requestAdapter) {
    try {
      const adapter = await withTimeout(
        globalThis.navigator.gpu.requestAdapter({
          powerPreference: "high-performance",
        }),
        1500,
        null,
      );
      if (adapter) {
        device = await withTimeout(adapter.requestDevice(), 1500, null);
        if (!device) {
          throw new Error("WebGPU requestDevice timed out");
        }
        if (typeof gpuHub.initialize === "function") {
          await gpuHub.initialize({ device }).catch(() => {});
        }
        gpuHandles = createUlgGpuHandleRuntime(device, { hub: gpuHub });
        paramsH = gpuHandles.ulg_gpu_arena_alloc(
          48,
          GPU_USAGE.UNIFORM | GPU_USAGE.COPY_DST,
          "go-ballistic-shock-params",
        );
        sectorsH = gpuHandles.ulg_gpu_arena_alloc(
          64 * 16,
          GPU_USAGE.STORAGE | GPU_USAGE.COPY_DST,
          "go-ballistic-sector-energy",
        );
        pipelineH = gpuHandles.ulg_gpu_pipeline_create(
          SHOCKWAVE_WGSL,
          "shockwave_step",
          "go-ballistic-shockwave-pipeline",
        );
        bindGroupH = gpuHandles.ulg_gpu_bind_group_create(pipelineH, [
          [0, paramsH],
          [1, sectorsH],
        ]);
      }
    } catch {
      device = null;
      gpuHandles = null;
    }
  }

  function dispatchImpactShockwave(crater, dtS = 1 / 60) {
    if (!device || !gpuHandles || !pipelineH || !bindGroupH) {
      return false;
    }
    try {
      const buf = new ArrayBuffer(48);
      const f32 = new Float32Array(buf);
      const u32 = new Uint32Array(buf);
      const dir = crater?.dir || [0, 1, 0];
      f32[0] = dir[0];
      f32[1] = dir[1];
      f32[2] = dir[2];
      f32[3] = 0;
      f32[4] = Number(crater?.radiusM) || 5;
      f32[5] = Number(crater?.depthM) || 1.8;
      f32[6] = Number(crater?.tempK) || 1600;
      f32[7] = Number(dtS) || 1 / 60;
      u32[8] = 64;
      u32[9] = 0;
      u32[10] = 0;
      u32[11] = 0;

      device.queue.writeBuffer(gpuHandles.ulg_gpu_arena_get(paramsH), 0, buf);
      const encH = gpuHandles.ulg_gpu_encoder_begin("go-ballistic-shockwave");
      const enc = gpuHandles.ulg_gpu_encoder_get(encH);
      const pass = enc.beginComputePass();
      pass.setPipeline(gpuHandles.ulg_gpu_pipeline_get(pipelineH));
      pass.setBindGroup(0, gpuHandles.ulg_gpu_bind_group_get(bindGroupH));
      pass.dispatchWorkgroups(1);
      pass.end();
      device.queue.submit([enc.finish()]);
      gpuHandles.ulg_gpu_encoder_release(encH);
      dispatches += 1;
      return true;
    } catch {
      return false;
    }
  }

  function destroy() {
    try {
      gpuHandles?.ulg_gpu_dispose_all?.();
    } catch {
      // ignore cleanup failures
    }
    device = null;
    gpuHandles = null;
    pipelineH = null;
    bindGroupH = null;
  }

  return {
    available: Boolean(device),
    hardwareTier,
    capabilityProfile,
    gpuHub,
    dispatchImpactShockwave,
    getStats: () => ({
      available: Boolean(device),
      hardwareTier,
      dispatches,
      mode: device ? "webgpu+ulg2-handles" : "cpu-deterministic",
    }),
    destroy,
  };
}
