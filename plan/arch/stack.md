# Stack and Architecture

## Core stack

| Layer | Technology | Role |
| --- | --- | --- |
| UI & App Shell | React 19, Vite 7, Zustand 5 | Menus, War Room lobby, Armory Shop, tactical HUD, persistent settings/progress |
| 3D Rendering | Three.js `0.180` + `EffectComposer` / `UnrealBloomPass` | WebGL renderer: crust and sea shaders per world, sliced building models, ray-marched plumes, bloom, shock refraction, shadows, three quality tiers |
| Physics & Materials | ULG 2.0 (`vendor/ulg`, branch `ulg2`) | Conservative continuum operators, DBSP Z-Set crater indexing, binary `ULGMB01` material bank, `renderContract` view frames, optional WebGPU shockwave and MLS-MPM debris compute |
| P2P Multiplayer | PeerCompute (`vendor/peercompute`, branch `main`) | `NodeKernel` (libp2p Gossipsub, WebRTC, Circuit Relay v2), Yjs CRDT `StateManager`, `SpatialTileLeaseBroker` authority failover & spawn leases |
| Audio | Web Audio API (`src/components/audio/AudioManager.js`) | Procedural artillery SFX, explosion synthesis, and ambient music |
| Verification | Vitest 3, ESLint 9, Playwright + Chrome | Unit tests, deterministic multi-peer harness, lint, and two-tab headless E2E on `/docs` |
| Deployment | GitHub Pages (`/docs`) | Static bundle built with `base: "./"`, `.nojekyll`, `materials.ulgmb01`, and `relay-config.json` |

## System overview

```mermaid
flowchart LR
  UI["React HUD, Lobby & Armory"] --> Store["Zustand Game Store"]
  Store --> Arena["Arena Scene Controller (Three.js PBR + Bloom)"]
  Arena --> Physics["Dual-Topology Physics (src/engine/ulgPlanetaryPhysics.js)"]
  Physics --> ULG["ULG 2.0 Core (vendor/ulg @ ulg2)"]
  ULG --> Bank["materials.ulgmb01 (SHA-256 Verified)"]
  Physics --> Contract["ViewFrameDescriptor (@ulg-view/renderContract)"]
  Contract --> Arena
  Physics --> GPU["WebGPU shockwave and debris (optional, visual only)"]
  Arena --> Net["Multiplayer Runtime (src/net/ObliterateMultiplayer.js)"]
  Net --> PC["PeerCompute Core (vendor/peercompute @ main)"]
  Net --> BC["BroadcastChannel / Optional WS Relay"]
```

## Key architectural decisions

### 1. Strict submodule pinning (`ulg@ulg2` + `peercompute@main`)

- `vite.config.js` maps `@ulg-src`, `@ulg-core`, `@ulg-view`, `@ulg-runtime`, and
  `@peercompute/core` explicitly to the submodule paths under `vendor/`.
- A custom Vite plugin (`pinPeerComputeCorePlugin`) intercepts any relative
  import inside `vendor/ulg` that references `peercompute/src/peercompute/core.js`
  and redirects it to `vendor/peercompute/peercompute/src/peercompute/core.js`.
  This guarantees a single canonical PeerCompute runtime in every dev, test, and
  production build.

### 2. Dual-topology multi-world physics (`src/engine/ulgPlanetaryPhysics.js`)

- All eight playable worlds are spheres. The engine also supports a heightfield.
  Terrain, roofs and contact heights come from the engine in both cases.
- `src/engine/ulgMotion.js` runs the pinned ULG interleaved N-body reference
  for shells, tank motion, sliding weapons, fire pools and post-grid blast
  debris. The adapter supplies the planet's GM, controls, wind, shield and
  guidance forces, friction and surface constraints. The reference advances
  float32 positions and velocities. The projectile export also encodes
  positions with ULG's double-single helper.
- The sight reuses the launch, flight and collision functions through the
  first contact or split. Other tanks are held at their current positions
  during prediction. Laser targeting and live beams share one ray query.
- Every impact updates ULG 2.0 conservative continuum operators (`eshkol-sse1`),
  records incremental DBSP Z-Set deltas for hot crater sectors, and produces an
  auditable RLVR conservation receipt.
- `OpfsMaterialBank` verifies `public/materials.ulgmb01` via full header,
  payload, and per-chunk SHA-256 checks (`crypto.subtle`) over immutable
  in-memory slice backing (`opfsRoot: {}`) so concurrent browser tabs never hit
  OPFS `createWritable()` lock contention or `File`-handle invalidation.

### 3. Peer-to-peer combat synchronization (`src/net/ObliterateMultiplayer.js`)

- Uses PeerCompute `NodeKernel` + `StateManager` (Yjs CRDT scoped under the
  room namespace) for durable match configuration, crater ledger, and building
  damage state, alongside 20 Hz pose snapshots and reliable event delivery
  (shots, craters, shields, turn advances, sync volley locks, Armory ready
  gates, chat, and Talking Tanks quips).
- `SpatialTileLeaseBroker` + `ReservationLedger` handle epoch-fenced match
  authority election and automatic failover if the host disconnects, plus
  non-overlapping spawn slot claims.
- `BroadcastChannel` mirrors packets across tabs in the same browser profile
  for zero-latency local multiplayer and headless E2E testing.

### 4. Rendering & performance budget

- `ObliterateArenaScene.js` runs fixed physics substeps (`1/60s`, clamped
  at `0.14s` frame delta) so ballistic arcs and crater impacts remain consistent
  across both high-refresh GPUs and software WebGL (SwiftShader in CI/E2E).
- The renderer samples the deformed crust for mesh vertices. Material shaders
  add surface detail, water and molten seas. A single cubemap bake provides
  stars, cloud bands and a distant moon. Only the GPU materials animate
  those details. Gameplay uses the engine surfaces and validated ULG frames.
- The main menu replaces the separate start screen. Its original artwork,
  SVG title and Barlow Condensed fonts are bundled locally. Vite copies the
  font license from `public/` into the Pages output.

## References

- [ULG 2.0, PeerCompute, and Scorched Earth reference](../refs/ulg2-and-peercompute.md)

## Destruction: what runs where

- **CPU, authoritative and shared over the network:** craters, which structural
  cells are left (`ulgStructures.js`), falling rigid pieces, tank machinery
  (`ulgTankMechanics.js`) and all damage. Every device needs the same answer, so
  none of this may depend on a GPU.
- **WebGPU compute, visual only:** up to 40,960 debris grains
  (`ulgGpuDebris.js`), read back asynchronously. ULG's own GPU rigid-body session
  assumes flat ground and uniform gravity, so it cannot run on a round world.
- **Drawing stays WebGL.** Moving to `WebGPURenderer` means porting every GLSL
  shader and post pass to TSL. That has not been done.
- Buildings are 3×3 ULG material cells per story with bonds. Blast pressure cuts
  bonds, overload cuts more, unsupported cells fall. Peers exchange the
  remaining cells as hex and merge them, so damage only ever adds up.
- Shell energy comes from reactions (`ulgEnergetics.js`). ULG marks its octane
  data as provisional.

## Living planets

- `ulgTectonics.js` builds the ground from rigid plates that turn about Euler
  poles. Where the blended velocity converges mountains rise, where it parts a
  rift opens. `ulgVolcanism.js` schedules eruptions from a shared clock.
- `ulgHydrology.js` plans rivers with a priority flood and cuts their valleys
  into the ground. Valleys are part of the shared terrain. The water in them is a
  shallow-water simulation on the CPU (55,298 cells, only wet cells cost time,
  about 0.4 ms per step). Like GPU debris it is for the eye and never decides a hit.
- A crater rim inside a river bed is washed away. A dirt mound is not, so it dams.
- `ulgGroundCover.js` decides where towns, woods and banks are. Placement of
  buildings, trees and ground paint all read it.
- The GPU debris grid is a 60 m window that moves to the newest blast. Grains
  outside it fly under gravity only.
- Bots lose by broken machinery (`frame`, lost gun and drive), not hit points.
