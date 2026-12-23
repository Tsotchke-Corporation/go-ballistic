# Detailed development log: `feature/full-ulg2-physics-rebuild`

- **Branch:** `feature/full-ulg2-physics-rebuild`
- **Started:** 2026-12-22

Maintain a chronological record of prompts, responses, strategies, attempts,
failures, and pivots for this branch.

## 2026-12-22 — Full ULG 2.0 Physics, Explosions, Fracture, Materials & ViewFrame Rebuild

### Prompt

User asked whether ULG is used for all physics, explosions, and materials, and
instructed: "build merge deploy and then get started rebuilding EVERYTHING using ulg".

### Response and strategy

1. **Full tiny planets deployed first:**
   - Committed `feature/full-tiny-planets` (`05bd641`), fast-forward merged into
     `master`, pushed to `origin/master`, deleted the merged branch, and
     confirmed GitHub Pages build `1494297552` reached `status: "built"`.
2. **Audit of `vendor/ulg` (`ulg2`) modules:**
   - Verified 145 SHA-256-authenticated materials in `materials.ulgmb01`
     (`Concrete`, `Ballast`, `SerpentiniteSteel`, `Fe97Ni3`, `Fe70Cr19Ni11`,
     `Fe2O3_enamel`, `H2O`, `Firebrick`, `B4C`, `Ti`, `W`, `Fe`, `U`, `UO2`,
     `FLiBe`, `REBCO`, etc.).
   - Verified lightweight, zero-bloat ULG 2.0 physics/radiation modules ready
     for browser & Vitest use:
     - `@ulg-core/pkg/operators.js` (`eshkolIsoPressure`, `eshkolIsoPressureDerivJ`,
       `bsplineWeights`, `stefanTemperature`, `stefanMeltFraction`,
       `createContinuumOperator`)
     - `@ulg-core/operators/mpmFullSf64Gpu.js` (`splitF64ToDs`, `packSf64MaterialTable`)
     - `@ulg-core/operators/helmholtzPhaseEosGpu.js` (`evaluateHelmholtzPhaseEosF64`)
     - `@ulg-src/runtime/material/gruneisenEos.js` (`deriveMieGruneisenShockParams`,
       `evaluateMieGruneisenImpactShock`, `evaluateMieGruneisenShockPressure`,
       `densityAtTemperature`, `MIE_GRUNEISEN_WGSL_SNIPPET`)
     - `@ulg-src/runtime/material/radiationClosure.js` (`blackbodyColorSrgb`,
       `incandescenceFactor`, `INCANDESCENCE_THRESHOLD_K`)
     - `@ulg-core/runtime/dbspLawDag.js`, `@ulg-core/runtime/gpuHandles.js`,
       `@ulg-src/runtime/astrophysics/surfaceCraterTileStore.js`,
       `@ulg-view/renderContract.js` (`createViewFrameDescriptor`,
       `validateViewFrameDescriptor`, `getInternalViewSnapshots`,
       `evaluateOpticalRefractiveIndex`, `evaluateOpticalRgbBands`, `ULG_PHASE_CODES`).
3. **Architecture of the full ULG 2.0 rebuild:**
   - **Multi-material ULG catalog (`src/engine/ulgMaterialCatalog.js`):**
     Resolve real `ULGMB01` rows + Mie–Grüneisen Hugoniot parameters + optical
     dispersion for planet crusts, building structures, ocean/lava seas, tank
     armor (`B4C`), Mag Deflector (`REBCO`), and every weapon's warhead material
     (`W`, `Fe`, `U`, `UO2`, `FLiBe`, `Ballast`).
   - **Active-zone ULG MLS-MPM Blast & Fracture Engine (`src/engine/ulgMpmBlastEngine.js`):**
     Impedance-matched Rankine–Hugoniot impact solver + Phase-Segregated
     Helmholtz EOS blast pressure/sound speed + optical Drude-Lorentz/Cauchy
     laser-matter ablation + yield/spall structural building fracture + true
     3D quadratic B-spline (`bsplineWeights`) P2G→Grid→G2P MLS-MPM continuum
     blast/rubble/ejecta/steam/plasma particle solver with `sf64` coordinates,
     Stefan phase transitions, sea-quenching steam plumes, and Planck blackbody
     incandescence.
   - **WebGPU Mie–Grüneisen Shockwave Accelerator (`src/engine/ulgWebGpuAccelerator.js`):**
     Packs real `ULGMB01` material rows via `packSf64MaterialTable` and runs
     ULG's `MIE_GRUNEISEN_WGSL_SNIPPET` across 64 spherical sectors via ULG GPU
     handles + PeerCompute `GPUHubManager`.
   - **Strict Read-Only ViewFrame Renderer (`src/renderer/ObliterateArenaScene.js`):**
     Renders all continuum particles (ejecta, fractured building rubble, molten
     slag, steam, nuclear plasma) and expanding Helmholtz shock fronts directly
     from the validated read-only `ViewFrameDescriptor` via
     `getInternalViewSnapshots` and ULG Planck blackbody colors.

### Implementation, failures, and pivots

1. **Calibrated `ULGMB01` warhead & alloy selection (real-data catch):**
   - Initial unit test (`solveUlgExplosionMechanics`) revealed that pure-element
     rows `U` (`rho0 = 845 kg/m³`, `kVol = 2.06 GPa`), `W` (`kVol = 2.76 GPa`),
     and `Ti` (`kVol = 3.4 GPa`) in `materials.ulgmb01` carry uncalibrated
     periodic-table fallback elastic moduli, causing a Uranium nuke on Concrete
     to compute only `2.34–9.03 GPa` vs `33.8 GPa` for an Iron missile on iron.
   - Inspected curated condensed-matter alloys in `materials.ulgmb01` and
     switched warhead/hull assignments to real curated ULG 2.0 entries:
     - `UO2` (`rho0 = 11,245 kg/m³`, `kVol = 103.8 GPa`, `tMelt = 3048 K`) for
       nuclear warheads (`nuke`, `baby-nuke`, `deaths-head`),
     - `TungstenFilament` (`rho0 = 17,622 kg/m³`, `kVol = 245.4 GPa`) for
       kinetic/penetrator shells (`mirv`, `heavy-roller`, `laser`, `digger`, `riot`),
     - `Zr97_5Nb2_5` (`rho0 = 6,804 kg/m³`, `kVol = 110.8 GPa`) for Lunar outposts,
     - `Fe70Cr19Ni11` (`304` stainless steel), `B4C` (Boron Carbide tank armor),
       `FLiBe` (molten-salt napalm/magma), `REBCO` (Mag-Deflector coils).
   - Also updated specific blast energy coupling in `solveUlgExplosionMechanics`
     to combine yield and `enthalpyBoostJKg`, producing physically ordered
     Rankine–Hugoniot shock pressures (`~36.6 GPa` `UO2→Concrete` Nuke,
     `~23.1 GPa` Baby Nuke, `~9.0 GPa` `UO2→H2O` Ice Baby Nuke).
2. **`ViewFrameDescriptor` metadata contract:**
   - Verified `vendor/ulg/ulg-view/renderContract.js` intentionally freezes
     `descriptor.metadata` to `{ sourceApp, engine, coordinateUnits }`.
   - `buildReadOnlyViewFrame` now returns `{ descriptor, validation, mpmSlice }`
     with `soundSpeedMS` and `frameIndex` embedded in the descriptor and
     `mpmSlice = { offset, count }` indexing the MPM continuum particles inside
     `getInternalViewSnapshots(descriptor)` with zero physics mutation authority.
3. **Avoided 3 MB bundle bloat:**
   - Avoided importing `canonicalMaterialLookup.js` (which statically pulls
     `foundation-polytope-atlas.json` at 3.0 MB); instead wired optical
     laser-matter ablation directly via `evaluateOpticalRefractiveIndex`
     (`@ulg-view/renderContract.js`) + `ULGMB01` rows + `stefanTemperature` /
     `stefanMeltFraction`. Built `docs/assets/index-*.js` remained `4,544 kB`.

### Verification

- `npm run verify:submodules` — PASS (`ulg@ulg2` `a5854a0`, `peercompute@main` `96ee9d6`)
- `npm run test:run` — PASS (**7/7 test files, 74/74 tests**, including new
  `tests/unit/engine/ulgMpmBlastEngine.test.js`)
- `npm run lint` — PASS (0 errors, 0 warnings)
- `npm run build` — PASS (`docs/` bundle built cleanly in 22.6s)
- `npm run test:e2e` — PASS (two-tab headless Chrome on `metro-city`:
  `Concrete/Concrete`, `fromUlgmb01: true`, `viewFrameValid: true`,
  `peakShockGPa: 23.09`, `mpmParticlesSpawned: 56` synced on both tabs,
  `soundSpeedMS: 1629`, `rlvrPass: true`, chat delivered, 0 console/page errors)
- Headless Chrome visual inspection verified live mid-blast frames on:
  - `metro-city` (Nuke): `36.6 GPa`, `5195 K`, `c_s = 2444 m/s`, `74` active
    ULG MLS-MPM particles, `23/24` buildings (1 skyscraper shattered into
    concrete rubble), glowing Planck blackbody fireball & shockwave.
  - `europa-ice` (Baby Nuke): `8.97 GPa`, `693 K` (buffered by `H2O`
    `cp = 4186` & `dhFus`), `c_s = 393 m/s`, `60` active MPM ice/steam/plasma
    particles, `13/14` buildings.
