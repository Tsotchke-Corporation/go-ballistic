# Testing and Verification Strategy

Every substantive change to **Go Ballistic** must pass the five project-wide
gates below before integration into `master`.

## Required completion gates

| Gate | Command | What it proves |
| --- | --- | --- |
| 1. Submodule pinning | `npm run verify:submodules` | `vendor/ulg` (`ulg2`) and `vendor/peercompute` (`main`) match `.gitmodules` and expose all required ULG 2.0 and PeerCompute modules |
| 2. Unit & deterministic P2P tests | `npm run test:run` | Scorched Earth arsenal/economy, ULG 2.0 `ULGMB01` bank & dual-topology physics, PeerCompute multi-peer sync/failover, Zustand store, and combat/physics math |
| 3. Lint | `npm run lint` | Clean ESLint pass across `src/`, `scripts/`, and `tests/` with zero errors |
| 4. Production build | `npm run build` | Self-contained GitHub Pages bundle in `docs/` (`index.html`, `.nojekyll`, `materials.ulgmb01`, `relay-config.json`, `assets/`) |
| 5. Two-tab browser E2E | `npm run test:e2e` | Real headless Chrome two-tab session against `docs/` verifying 3D WebGL render, `ULGMB01` SHA-256 integrity, 2-pilot discovery, desktop gun following the mouse, left click firing, orbit/zoom/keyboard/drive-release/focus-safe fire, Armory purchase, shield activation, radial building alignment, synchronized Baby Nuke crater and debris, 390×844 phone touch tap-to-aim/analog stick/shielded HUD layout, rejoining after a page reload without a ghost player, an uncovered top HUD, menu navigation, chat delivery, and zero console/page errors |

## Test suites (`tests/unit/`)

- `tests/unit/engine/ulgAimSolver.test.js` — world-stable tangent round-trips,
  ULG wind/gravity click-to-aim vs live flight parity without state mutation,
  damage-capped power enforcement, Plasma Laser line-of-sight aiming, tap vs
  drag/pinch gesture classification, deadzoned analog stick clamping, and
  pole-crossing camera `up` parallel transport.
- `tests/unit/engine/ulgMotion.test.js` checks the ULG reference step, live
  flight against the sight, laser contact without side effects, surface
  contact for rollers and napalm, knockback and parachute deployment.
- `tests/unit/engine/ulgMpmBlastEngine.test.js` — ULG 2.0 impedance-matched
  Mie–Grüneisen Rankine–Hugoniot impacts, Helmholtz Phase EOS sound speed,
  optical complex-refractive-index laser ablation, structural yield/spall
  building fracture, `B4C` tank shock impulse, dormant-zero 3D quadratic
  B-spline MLS-MPM P2G→Grid→G2P continuum stepping, ocean-quench steam plumes,
  Planck blackbody incandescence, read-only `ViewFrameDescriptor` MPM particle
  streaming, and WebGPU CPU fallback.
- `tests/unit/engine/ulgPlanetaryPhysics.test.js` — `ULGMB01` binary catalog
  integrity across all 8 worlds, 16 Scorched Earth weapons & 9 accessories,
  economy payouts, 360° tiny-planet cratering & building collapse, 3D wind,
  RLVR conservation receipts, and `ViewFrameDescriptor` validation.
- `tests/unit/engine/ulgTectonics.test.js` checks plates, continuous ground, dry
  land, eruptions and that nothing is built on a volcano.
- `tests/unit/engine/ulgHydrology.test.js` checks that rivers are the same for
  every peer, keep their volume, fill craters and back up behind dirt dams.
- `tests/unit/engine/ulgStructures.test.js` checks collapse, resting debris,
  undermined footings, material ranking and cell replication between peers.
- `tests/unit/engine/ulgTankMechanics.test.js` checks how each broken part
  changes driving and aiming, network encoding, and reaction energies.
- `tests/unit/engine/graphicsSupport.test.jsx` covers stale-release recovery,
  the platform widget option, quality tiers, crater and plume timing, GPU
  fallback, ULG GPU function names, and cutting models into cells.
- `tests/unit/net/obliterateMultiplayer.test.js` — Deterministic in-memory bus
  multi-peer synchronization, `SpatialTileLeaseBroker` authority failover, turn
  and synchronous volley coordination, crater/building ledger replication, and
  late-joiner catch-up.
- `tests/unit/stores/gameStore.test.js` — Zustand match state, Armory
  transactions, shield activation, and round progression.
- `tests/unit/audio/musicMute.test.jsx` — `MusicComposer` music-only mute,
  SFX/AudioContext preservation, track resume, `useSettingsStore` persistence,
  and `MusicMuteButton` UI toggle.
- `tests/unit/constants/constants.test.js` & `tests/unit/utils/math.test.js` —
  Core game constants, trajectory, targeting, and spherical math utilities.

## Headless E2E environment notes

- `scripts/verify-multiplayer-e2e.mjs` serves `docs/` over `127.0.0.1` and
  launches two tabs with `?e2e=1` (disabling remote third-party OGP/Privy
  iframes so offline/local runs stay deterministic and free of external network
  noise).
- Chrome is auto-detected from `CHROME_EXECUTABLE_PATH`, `/usr/bin/google-chrome`,
  `/usr/bin/chromium`, or `/snap/bin/chromium` using SwiftShader WebGL fallback
  in headless mode.
- That path always uses the `low` graphics tier. Check the other tiers and the
  WebGPU debris in a browser with a real GPU. `?gfx=low|medium|high` forces one.
- Playwright is resolved from local `node_modules` or sibling workspace checkouts
  (`../peercompute`, `../ulg`).

## Writing new tests

- Keep physics and networking logic pure enough to test deterministically under
  Vitest without requiring a browser.
- Reset Zustand store slices (`resetGame`, `resetTournament`, weapon config,
  mode) in `beforeEach` so unit tests never leak state across cases.
- When adding new gameplay mechanics synced over PeerCompute, add both a
  deterministic multi-peer unit test and an assertion in
  `scripts/verify-multiplayer-e2e.mjs` if it affects the end-to-end match loop.

## ICC checks

`.icc/architecture-model.yaml` checks simulation, rendering and network
dependencies. Run `architecture-verify` with `--emit-trace`. For the
`orbital-art-ulg` completion oracle, use `test-execution-oracle` to bind
the five commands above to `gb-submodules`, `gb-unit`, `gb-lint`, `gb-build`
and `gb-browser` in that order. A dirty checkout provides development
feedback. Release evidence requires a matching clean source revision.

For the additional `gb-structure` receipt, run `node scripts/verify-architecture.mjs`
with the ICC CLI on PATH or set `ICC_BIN` to its absolute path. This checks
the seven original source constraints in `.icc/architecture-source.yaml` and
rejects missing checks, drift and uncheckable results. Run the behavioral
model with `--emit-trace` **after** the test receipts. Its exercise checks
cover the same seven boundaries through unit and headless browser tests.
The strict completion oracle requires both evidence sources.
