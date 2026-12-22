# WebGPU instanced debris & MPM shockwave visuals

## Outcome

Upgrade blast effects on WebGPU-capable browsers by feeding ULG 2.0 WebGPU
shockwave & MPM sector telemetry (`src/engine/ulgWebGpuAccelerator.js`) into
GPU-instanced rubble, thermal glow rings, and smoke plumes while preserving the
WebGL fallback cleanly for all other browsers.

## Context

`ulgWebGpuAccelerator.js` currently allocates ULG 2.0 GPU handle arenas and
dispatches shockwave compute steps when `navigator.gpu` is available, while the
Three.js scene renders CPU-managed ejecta particles.

## Acceptance checks

- [ ] Read back or map shockwave sector energy into visible blast rings and higher-density instanced debris on WebGPU devices without stalling the render loop.
- [ ] Keep frame pacing smooth on both hardware GPU and SwiftShader WebGL fallback (no regressions in `npm run test:e2e`).
- [ ] Add unit coverage verifying fallback behavior when `navigator.gpu` is absent or adapter acquisition fails.
- [ ] All five project verification gates in `plan/test/test.md` pass.
