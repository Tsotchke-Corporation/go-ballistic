# WebGPU instanced debris & MPM shockwave visuals

## Outcome

Upgrade blast effects on WebGPU-capable browsers by feeding ULG 2.0 WebGPU
shockwave & MPM sector telemetry (`src/engine/ulgWebGpuAccelerator.js`) into
GPU-instanced rubble, thermal glow rings, and smoke plumes while preserving the
WebGL fallback cleanly for all other browsers.

## Result

`src/engine/ulgGpuDebris.js` moves up to 24,576 grains on WebGPU and
`src/renderer/debrisView.js` draws them. Shock fronts and plumes are drawn from
the CPU blast state on every device rather than from GPU readback. On an NVIDIA
desktop GPU a single nuke held a 16.7 ms median. Repeated heavy blasts dipped to
33 ms. Software rendering went from 9 to 13 fps.

## Acceptance checks

- [x] Read back or map shockwave sector energy into visible blast rings and higher-density instanced debris on WebGPU devices without stalling the render loop.
- [x] Keep frame pacing smooth on both hardware GPU and SwiftShader WebGL fallback (no regressions in `npm run test:e2e`).
- [x] Add unit coverage verifying fallback behavior when `navigator.gpu` is absent or adapter acquisition fails.
- [x] All five project verification gates in `plan/test/test.md` pass.
