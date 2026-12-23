# Summary log

Concise reverse-chronological record of durable progress, architectural
decisions, and pivots for **Go Ballistic**. Detailed per-branch histories live
under `plan/log/detail/`.

## 2026-12-22 — Living planets (`feature/living-planets`)

- Planets grew from 20 m to 44 m radius, with plate tectonics, erupting
  volcanoes, simulated rivers and lakes, woods that burn, farmland and towns.
- The gun follows the mouse and left click fires. Fuel is 400 L. Bots lose by
  broken machinery instead of hit points. Loose and molten debris clings to tanks.
- Fixed crater debris freezing in the air: the GPU grid did not reach the crust.
- The renderer is still WebGL. The WebGPU renderer port is open work.
- Detail log: `plan/log/detail/feature--living-planets.md`.

## 2026-12-22 — Graphics overhaul, real destruction and tank machinery (`feature/graphics-overhaul`)

- Rebuilt the look of all eight worlds, tanks, buildings, munitions and blasts.
- Replaced scripted collapses with bonded ULG cells, shell energy with real
  reactions, and the hull bar alone with eight breakable tank parts.
- Found that WebGPU had never run: the accelerator called a ULG function that
  does not exist and a silent `catch` hid it. Added an MLS-MPM debris solver.
- Fixed the white bar (a platform widget iframe over the HUD), pages stuck on a
  removed release, ghosts after reload, late joiners losing the world, and shots
  ignored while debris settled.
- Decision: destruction that affects play stays on the CPU. See `plan/arch/stack.md`.
- Detail log: `plan/log/detail/feature--graphics-overhaul.md`.

## 2026-12-22 — Click/tap-to-aim on ULG, world-stable camera, analog drive & touch polish (`feature/arena-controls`)

- Added pure read-only ULG click/tap-to-aim solver (`src/engine/ulgAimSolver.js`)
  using `predictTrajectory()` with world-stable tangent coordinates, 3D wind
  compensation, laser line-of-sight aiming, and strict `getMaxVelocityCap()`
  enforcement without auto-firing.
- Added `src/renderer/arenaInputController.js` and updated
  `src/renderer/ObliterateArenaScene.js` so orbiting/zooming never shifts aimed
  trajectories, spherical follow-cam parallel-transports `camera.up`, and
  single-pointer clicks/taps cleanly separate from orbit drags and pinch zoom.
- Upgraded `src/App.jsx` + `src/App.css` with pointer-capture analog joystick
  driving, blur/pause release safety, Arrow/`+/-` aim keys (`Shift` fine,
  `Ctrl` coarse), focus-safe deliberate `Space` firing, `aria-live` aim lock
  announcements, and overlap-free 390×844 phone layout.
- Added `tests/unit/engine/ulgAimSolver.test.js` (9/9 test files, 87/87 tests),
  extended `scripts/verify-multiplayer-e2e.mjs` for desktop + phone touch
  controls, rebuilt `docs/`, passed all 5 gates and 7/7 ICC completion oracle,
  and merged/deployed on `master`.
- Detail log: `plan/log/detail/feature--arena-controls.md`.

## 2026-12-22 — Verified `/docs` GitHub Pages build & deployment closeout (`feature/gh-pages-build`)

- Rebuilt static GitHub Pages output in `docs/` (`npm run build`), confirming
  a byte-for-byte match with the `master` bundle (`index-B2rFAstW.js`,
  `index-CuWjHPOX.css`, `materials.ulgmb01`, `relay-config.json`, `.nojekyll`,
  and local artwork/fonts).
- Re-verified all five project completion gates (`verify:submodules`,
  `test:run` 80/80, `lint`, `build`, two-tab headless Chrome `test:e2e`), plus
  the ICC source constraints (`gb-structure`), behavioral architecture model
  (`go-ballistic-ulg`), and 7/7 strict completion oracle (`orbital-art-ulg`).
- Archived `plan/todo/orbital-art.md` to `plan/todo/done/orbital-art.md`,
  merged to `master`, and confirmed live GitHub Pages deployment at
  `https://tsotchke-corporation.github.io/go-ballistic/`.
- Detail log: `plan/log/detail/feature--gh-pages-build.md`.

## 2026-12-22 — Orbital graphics and ULG motion (`feature/orbital-art`)

- Replaced the splash with the illustrated menu, updated the combat HUD
  and added terrain, sea and sky detail across eight worlds.
- Unified the aiming preview and live flight. Tanks, shells, sliding
  weapons and debris now use the pinned ULG N-body step.
- Registered the game with ICC and added a model and completion oracle.
  The [branch log](detail/feature--orbital-art.md) records the five local
  checks and pending ICC change review.

## 2026-12-22 — Full ULG 2.0 first-principles physics, explosions, fracture, materials & ViewFrame rebuild (`feature/full-ulg2-physics-rebuild`)

- Rebuilt all explosion, crater, shockwave, laser-matter ablation, building
  fracture, tank impulse, debris, and thermal radiation mechanics directly on
  pinned `vendor/ulg` (`ulg2`, `a5854a0`) first-principles operators:
  - Upgraded `src/engine/ulgMaterialCatalog.js` to load full `ULGMB01`
    material bundles per planet (crust, building structure, ocean/lava sea,
    `B4C` tank armor, `REBCO` shield coils, and `Fe`/`UO2`/`TungstenFilament`/
    `FLiBe`/`Ballast` warheads) with derived Mie–Grüneisen Hugoniot parameters.
  - Created `src/engine/ulgMpmBlastEngine.js` implementing impedance-matched
    Rankine–Hugoniot impacts (`evaluateMieGruneisenImpactShock`),
    Phase-Segregated Helmholtz EOS (`evaluateHelmholtzPhaseEosF64`), Eshkol
    Kirchhoff stress (`eshkolIsoPressure`), conservative Stefan thermal/melt
    inversion (`stefanTemperature`/`stefanMeltFraction`), optical Drude-Lorentz
    & Cauchy laser ablation (`evaluateOpticalRefractiveIndex`), structural
    yield/spall building fracture & tank shock impulse, Planck blackbody
    emission (`radiationClosure.js`), and a dormant-zero active-zone 3D
    quadratic B-spline (`bsplineWeights`) MLS-MPM P2G→Grid→G2P continuum blast,
    rubble, and ocean-quench steam solver with `sf64` coordinates.
  - Upgraded `src/engine/ulgWebGpuAccelerator.js` to upload packed `ULGMB01`
    materials (`packSf64MaterialTable`) and execute ULG's
    `MIE_GRUNEISEN_WGSL_SNIPPET` compute pass on WebGPU with clean CPU fallback.
  - Wired `src/engine/ulgPlanetaryPhysics.js`, `src/renderer/ObliterateArenaScene.js`,
    and `src/App.jsx` so particles and expanding shock fronts render strictly
    from validated read-only `ViewFrameDescriptor` snapshots
    (`getInternalViewSnapshots`) with Planck crater glow and live GPa/K/MPM HUD
    telemetry.
- Added `tests/unit/engine/ulgMpmBlastEngine.test.js`, extended
  `scripts/verify-multiplayer-e2e.mjs`, visually inspected mid-blast headless
  Chrome frames on `metro-city` (`36.6 GPa`, `5195 K`, `74 MPM`) and
  `europa-ice` (`9.0 GPa`, `693 K`, `60 MPM`), and passed all 5 verification
  gates (`7/7` test files, `74/74` tests, 0 lint errors, `/docs` built, E2E pass).
- Detail log: `plan/log/detail/feature--full-ulg2-physics-rebuild.md`.

## 2026-12-22 — Full 360° miniature-globe tiny planets across all 8 worlds (`feature/full-tiny-planets`)

- Converted all 8 worlds (including Neo-Metropolis, Alpine Citadel, and Orbital
  Foundry) to full 360° tiny spherical planets (`topology: "sphere"`) with
  seamless 3D spherical terrain relief (`sampleBaseSphereRadius`), concentric
  spherical ocean and molten-slag sea shells, and 14–24 flush radial buildings
  standing strictly perpendicular around the entire globe.
- Added radial building rooftop/collision support, radial falling with
  automatic parachute deployment, spherical ocean/lava hazards, orbital
  follow-cam, zoomed-out miniature-globe framing (`64m`), improved metallic
  lighting, and a soft BackSide Fresnel atmosphere horizon halo.
- Updated War Room Lobby, Armory, HUD, unit tests, and two-tab E2E, rebuilt
  `/docs`, and passed all 5 verification gates (68/68 unit tests, 0 lint
  errors, E2E pass).
- Detail log: `plan/log/detail/feature--full-tiny-planets.md`.

## 2026-12-22 — Spherical planet building alignment & music mute controls (`feature/planet-buildings-and-music-mute`)

- Fixed spherical planet buildings so foundations seat flush into the curved
  crust (curvature sagitta compensation + structural plinth), align strictly
  perpendicular to the planet surface and deformed crater normals via a
  right-handed orthonormal basis, spawn with consistent `floors`/`intactFloors`,
  re-sync on round resets, and render without mid-wall cornice seams while
  keeping terrain city/fortress buildings vertical.
- Fixed `MusicComposer` / `AudioManager` gain & `AudioContext` persistence
  across track changes and added a persisted music-only mute toggle
  (`MusicMuteButton`, Settings Audio toggle, and `M` shortcut) keeping SFX
  audible.
- Added unit tests (`tests/unit/audio/musicMute.test.jsx`, expanded
  `ulgPlanetaryPhysics.test.js`), enabled `*.test.jsx` in `vite.config.js`,
  extended `scripts/verify-multiplayer-e2e.mjs`, rebuilt `/docs`, and passed
  all five verification gates (68/68 unit tests, 0 lint errors, E2E pass).
- Detail log: `plan/log/detail/feature--planet-buildings-and-music-mute.md`.

## 2026-12-22 — Initial Go Ballistic bootstrap on `master`

- Created the standalone **Go Ballistic** repository on trunk `master` with the
  complete 3D multi-world *Scorched Earth × Worms 3D* artillery engine.
- Pinned submodules `vendor/ulg` to branch `ulg2` (`a5854a0`) and
  `vendor/peercompute` to branch `main` (`96ee9d6`), enforced via
  `vite.config.js` (`pinPeerComputeCorePlugin`) and `npm run verify:submodules`.
- Promoted and adapted the `vibe-plan` planning workspace (`AGENTS.md`,
  `CLAUDE.md`, `plan/`) to **Go Ballistic** on `master`.
- Rebranded UI copy, package metadata, local storage / OPFS keys, PeerCompute
  game/channel IDs, and `README.md` to **Go Ballistic**.
- Built static GitHub Pages output to `/docs` and verified all five completion
  gates (`verify:submodules`, `test:run`, `lint`, `build`, and two-tab headless
  Chrome `test:e2e`).
- Detail log: `plan/log/detail/master.md`.
