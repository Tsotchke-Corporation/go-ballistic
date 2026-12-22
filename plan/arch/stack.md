# Stack and Architecture

## Core stack

| Layer | Technology | Role |
| --- | --- | --- |
| UI & App Shell | React 19, Vite 7, Zustand 5 | Menus, War Room lobby, Armory Shop, tactical HUD, persistent settings/progress |
| 3D Rendering | Three.js `0.180` + `EffectComposer` / `UnrealBloomPass` | PBR multi-world terrain & planets, destructible buildings, procedural textures, bloom, shadows |
| Physics & Materials | ULG 2.0 (`vendor/ulg`, branch `ulg2`) | Conservative continuum operators, DBSP Z-Set crater indexing, binary `ULGMB01` material bank, `renderContract` view frames, optional WebGPU shockwave compute |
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
  Physics --> GPU["WebGPU Shockwave Accel (optional)"]
  Arena --> Net["Multiplayer Runtime (src/net/ObliterateMultiplayer.js)"]
  Net --> PC["PeerCompute Core (vendor/peercompute @ main)"]
  Net --> BC["BroadcastChannel / Optional WS Relay"]
```

## Key architectural decisions

### 1. Strict submodule pinning (`ulg@ulg2` + `peercompute@main`)

- `vite.config.js` maps `@ulg-core`, `@ulg-view`, `@ulg-runtime`, and
  `@peercompute/core` explicitly to the submodule paths under `vendor/`.
- A custom Vite plugin (`pinPeerComputeCorePlugin`) intercepts any relative
  import inside `vendor/ulg` that references `peercompute/src/peercompute/core.js`
  and redirects it to `vendor/peercompute/peercompute/src/peercompute/core.js`.
  This guarantees a single canonical PeerCompute runtime in every dev, test, and
  production build.

### 2. Dual-topology multi-world physics (`src/engine/ulgPlanetaryPhysics.js`)

- **Terrain worlds (`topology: "terrain"`):** Heightfield islands/cities with
  parametric skyscraper/tower layouts (`buildings`), floor-by-floor damage and
  collapse, water hazard elevation, and dynamic 3D wind.
- **Spherical worlds (`topology: "sphere"`):** 360° planetary shell with
  Fibonacci tank spawn distribution, radial surface gravity, and orbital
  projectile trajectories.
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

- `ObliterateArenaScene.js` runs fixed physics substeps (`<= 0.025s`, clamped
  at `0.14s` frame delta) so ballistic arcs and crater impacts remain consistent
  across both high-refresh GPUs and software WebGL (SwiftShader in CI/E2E).
- `UnrealBloomPass` operates at half resolution to keep frame times responsive.

## References

- [ULG 2.0, PeerCompute, and Scorched Earth reference](../refs/ulg2-and-peercompute.md)
