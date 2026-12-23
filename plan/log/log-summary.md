# Summary log

Concise reverse-chronological record of durable progress, architectural
decisions, and pivots for **Go Ballistic**. Detailed per-branch histories live
under `plan/log/detail/`.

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
