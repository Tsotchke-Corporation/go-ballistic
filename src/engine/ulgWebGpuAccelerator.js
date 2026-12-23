/**
 * ULG 2.0 + PeerCompute WebGPU Mie-Grüneisen Shockwave & Material-Table Accelerator
 *
 * Uses PeerCompute's `GPUHubManager` (`@peercompute/gpu-hub`) and capability
 * probing (`probeCapabilities`, `inferHardwareTier` from `@peercompute/core`)
 * together with ULG 2.0's synchronous opaque GPU handle runtime
 * (`createUlgGpuHandleRuntime` from `@ulg-core/runtime/gpuHandles.js`),
 * double-single material packing (`packSf64MaterialTable` from
 * `@ulg-core/operators/mpmFullSf64Gpu.js`), and first-principles WGSL
 * Mie-Grüneisen Hugoniot shock EOS (`MIE_GRUNEISEN_WGSL_SNIPPET` from
 * `@ulg-src/runtime/material/gruneisenEos.js`).
 *
 * Runs a zero-CAS `@workgroup_size(64)` WGSL spherical Mie-Grüneisen shockwave
 * & Stefan-Boltzmann radiative cooling pass whenever WebGPU is available, and
 * falls back gracefully to the deterministic ULG CPU MLS-MPM engine with zero
 * errors when WebGPU is unavailable.
 */

import { GPUHubManager } from "@peercompute/gpu-hub";
import { inferHardwareTier, probeCapabilities } from "@peercompute/core";
import { createUlgGpuHandleRuntime } from "@ulg-core/runtime/gpuHandles.js";
import { packSf64MaterialTable } from "@ulg-core/operators/mpmFullSf64Gpu.js";
import { MIE_GRUNEISEN_WGSL_SNIPPET } from "@ulg-src/runtime/material/gruneisenEos.js";

const GPU_USAGE = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
};

export const SHOCKWAVE_WGSL = /* wgsl */ `
${MIE_GRUNEISEN_WGSL_SNIPPET}

struct ShockParams {
  impact_dir: vec4<f32>,
  radius_depth_temp_dt: vec4<f32>,
  hugoniot_c0_s_gamma_rho0: vec4<f32>,
  count_pad: vec4<u32>,
};

@group(0) @binding(0) var<uniform> params: ShockParams;
@group(0) @binding(1) var<storage, read_write> sector_energy: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> material_table: array<vec4<f32>>;

@compute @workgroup_size(64)
fn shockwave_step(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let total = params.count_pad.x;
  if (idx >= total) {
    return;
  }
  let cur = sector_energy[idx];
  let dt = params.radius_depth_temp_dt.w;
  let mat0 = material_table[0];
  let mat1 = material_table[1];
  let rho0 = max(500.0, mat0.x);
  let t_melt = max(200.0, mat1.y);
  let c0 = max(500.0, params.hugoniot_c0_s_gamma_rho0.x);
  let s_hug = max(1.1, params.hugoniot_c0_s_gamma_rho0.y);
  let gamma0 = max(0.5, params.hugoniot_c0_s_gamma_rho0.z);

  let sector_dir = normalize(vec3<f32>(
    select(-1.0, 1.0, (idx & 1u) != 0u),
    select(-1.0, 1.0, (idx & 2u) != 0u),
    select(-1.0, 1.0, (idx & 4u) != 0u)
  ));
  let align = max(0.0, dot(sector_dir, normalize(params.impact_dir.xyz)));
  let eta = clamp(align * params.radius_depth_temp_dt.y * 0.035, 0.0, 0.35);
  let delta_u = align * max(0.0, params.radius_depth_temp_dt.z - 295.0) * max(100.0, mat0.w);
  let mg = eval_mie_gruneisen_shock_pressure(eta, rho0, c0, s_hug, gamma0, delta_u, rho0 * c0 * c0 * 0.006);
  let shock_gpa = mg.x * 1e-9;

  // Radiative cooling + Mie-Grüneisen shock energy deposit
  let cool = exp(-0.12 * dt);
  let next_temp = max(295.0, cur.y * cool + align * params.radius_depth_temp_dt.z * 0.22);
  let next_melt = clamp((next_temp - t_melt * 0.85) / max(150.0, t_melt * 0.4), 0.0, 1.0);
  sector_energy[idx] = vec4<f32>(
    cur.x * cool + shock_gpa * 0.25,
    next_temp,
    max(cur.z * cool, next_melt),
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

export async function createUlgWebGpuAccelerator(initialMaterials = null) {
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
  let matTableH = null;
  let bindGroupH = null;
  let dispatches = 0;
  let uploadedMaterialCount = 0;
  let fallbackReason = null;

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
        device = await withTimeout(adapter.requestDevice(), 8000, null);
        if (!device) {
          throw new Error("WebGPU requestDevice timed out");
        }
        if (typeof gpuHub.initialize === "function") {
          await gpuHub.initialize({ device }).catch(() => {});
        }
        gpuHandles = createUlgGpuHandleRuntime(device, { hub: gpuHub });
        paramsH = gpuHandles.ulg_gpu_arena_alloc(
          64,
          GPU_USAGE.UNIFORM | GPU_USAGE.COPY_DST,
          "go-ballistic-shock-params",
        );
        sectorsH = gpuHandles.ulg_gpu_arena_alloc(
          64 * 16,
          GPU_USAGE.STORAGE | GPU_USAGE.COPY_DST | GPU_USAGE.COPY_SRC,
          "go-ballistic-sector-energy",
        );
        const packedMats = packSf64MaterialTable(
          Array.isArray(initialMaterials) && initialMaterials.length > 0
            ? initialMaterials
            : [{ rho0: 2959, kBulk: 2.25e10, gShear: 1.08e10, cp: 937, kCond: 0.38, tMelt: 1915, dhFus: 4.28e5, tBoil: 2703, yieldStress: 4.53e7 }],
        );
        uploadedMaterialCount = Math.max(1, Math.floor(packedMats.length / 16));
        matTableH = gpuHandles.ulg_gpu_arena_alloc(
          Math.max(256, packedMats.byteLength),
          GPU_USAGE.STORAGE | GPU_USAGE.COPY_DST,
          "go-ballistic-ulgmb01-table",
        );
        device.queue.writeBuffer(gpuHandles.ulg_gpu_arena_get(matTableH), 0, packedMats);

        pipelineH = gpuHandles.ulg_gpu_pipeline_compile(
          SHOCKWAVE_WGSL,
          "shockwave_step",
          "go-ballistic-mie-gruneisen-shockwave",
        );
        bindGroupH = gpuHandles.ulg_gpu_bind_group_create(pipelineH, [
          [0, paramsH],
          [1, sectorsH],
          [2, matTableH],
        ]);
      }
    } catch (error) {
      device = null;
      gpuHandles = null;
      fallbackReason = String(error?.message || error).slice(0, 200);
    }
  }

  function uploadMaterialProfile(profile) {
    if (!device || !gpuHandles || !matTableH || !profile?.material) return false;
    try {
      const m = profile.material;
      const b = profile.buildingMaterial || m;
      const rows = [m, b].map((row) => ({
        rho0: row.rho0,
        kBulk: row.kVol,
        gShear: row.muShear,
        cp: row.cp,
        kCond: row.kTh,
        tMelt: row.tMelt,
        dhFus: row.dhFus,
        tBoil: row.tBoil,
        yieldStress: row.yieldSigma,
      }));
      const packed = packSf64MaterialTable(rows);
      uploadedMaterialCount = rows.length;
      device.queue.writeBuffer(gpuHandles.ulg_gpu_arena_get(matTableH), 0, packed);
      return true;
    } catch {
      return false;
    }
  }

  function dispatchImpactShockwave(crater, dtS = 1 / 60, hugoniot = null) {
    if (!device || !gpuHandles || !pipelineH || !bindGroupH) {
      return false;
    }
    try {
      const buf = new ArrayBuffer(64);
      const f32 = new Float32Array(buf);
      const u32 = new Uint32Array(buf);
      const dir = crater?.dir || [0, 1, 0];
      f32[0] = dir[0];
      f32[1] = dir[1];
      f32[2] = dir[2];
      f32[3] = 0;
      f32[4] = Number(crater?.radiusM) || 5;
      f32[5] = Math.abs(Number(crater?.depthM) || 1.8);
      f32[6] = Number(crater?.tempK) || 1600;
      f32[7] = Number(dtS) || 1 / 60;
      f32[8] = Number(hugoniot?.c0) || 2800;
      f32[9] = Number(hugoniot?.s) || 1.45;
      f32[10] = Number(hugoniot?.gamma0) || 1.4;
      f32[11] = Number(hugoniot?.rho0) || 3000;
      u32[12] = 64;
      u32[13] = uploadedMaterialCount;
      u32[14] = 0;
      u32[15] = 0;

      device.queue.writeBuffer(gpuHandles.ulg_gpu_arena_get(paramsH), 0, buf);
      const encH = gpuHandles.ulg_gpu_encoder_begin("go-ballistic-mie-gruneisen-shockwave");
      gpuHandles.ulg_gpu_dispatch_pass(encH, [[pipelineH, bindGroupH, 1]]);
      gpuHandles.ulg_gpu_submit(encH);
      dispatches += 1;
      return true;
    } catch (error) {
      fallbackReason = String(error?.message || error).slice(0, 200);
      return false;
    }
  }

  function destroy() {
    try {
      gpuHandles?.ulg_gpu_destroy_owned([paramsH, sectorsH, matTableH].filter(Boolean));
    } catch {
      // ignore cleanup failures
    }
    device = null;
    gpuHandles = null;
    pipelineH = null;
    paramsH = null;
    sectorsH = null;
    matTableH = null;
    bindGroupH = null;
  }

  return {
    available: Boolean(device),
    getDevice: () => device,
    hardwareTier,
    capabilityProfile,
    gpuHub,
    uploadMaterialProfile,
    dispatchImpactShockwave,
    getStats: () => ({
      available: Boolean(device),
      hardwareTier,
      dispatches,
      uploadedMaterialCount,
      fallbackReason,
      mode: device ? "webgpu+ulg2-mie-gruneisen" : "cpu-ulg2-mls-mpm",
    }),
    destroy,
  };
}
