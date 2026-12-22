# Go Ballistic — Project Plan

## Purpose

Build **Go Ballistic**, a browser-native 3D multiplayer artillery warfare game
combining classic *Scorched Earth* tactics and between-round arms economy with
*Worms 3D* destructible cities, islands, and spherical planets. Simulation runs
on **ULG 2.0** (`vendor/ulg`, branch `ulg2`) conservative continuum physics and
multiplayer runs peer-to-peer on **PeerCompute** (`vendor/peercompute`, branch
`main`) with zero mandatory game server.

## Scope

### In scope

- **Multi-world 3D arenas (8 worlds):**
  - 3 destructible 3D terrain cities & islands (`metro-city` Neo-Metropolis,
    `alpine-fortress` Alpine Citadel, `orbital-foundry` Orbital Foundry)
    featuring procedural skyscrapers/towers with per-floor structural collapse,
    elevated ridges, animated ocean/slag seas, and dynamic 3D wind.
  - 5 spherical 360° orbital planets (`obsidian-iron` Obsidian Iron,
    `mars-ferrite` Ferric Mars, `europa-ice` Cryo-Ice Europa, `volcanic-io`
    Volcanic Io, `lunar-ballast` Lunar Regolith) with true spherical gravity
    and 3D ballistic orbits.
- **Classic Scorched Earth gameplay parity:**
  - 16 weapons across Explosives & Nukes, Cluster & Chaos, Rollers/Napalm/Lasers,
    and Earth-Moving categories (Baby Missile, Missile, Baby Nuke, Thermonuclear
    Warhead, MIRV, Death's Head, Funky Bomb, Leapfrog, Roller, Heavy Roller,
    Napalm, Hot Napalm, Plasma Laser, Digger, Dirt Ball, Riot Blast).
  - 9 accessories & defenses (Parachute, Energy Shield, Heavy Shield, Mag
    Deflector, Auto-Defense, Battery Pack, Fuel Canister, Tracer Optics, Heat
    Guidance).
  - Between-round **Armory & Black Market** with compound bank interest (12%),
    kill/damage/demolition bounties, and multi-round world rotation.
  - 3 firing modes (`turn-based`, `synchronous` volley, `realtime`), 3D wind
    dynamics, Talking Tanks quips, and 5 AI commander personalities.
- **Peer-to-peer multiplayer:**
  - PeerCompute `NodeKernel` (libp2p Gossipsub + Circuit Relay v2 + WebRTC),
    Yjs CRDT `StateManager` for room config/craters/buildings, and
    `SpatialTileLeaseBroker` for epoch-fenced host authority failover and spawn
    slots.
  - Instant local multi-tab testing via `BroadcastChannel` and shareable invite
    links.
- **Overhauled 3D presentation & GitHub Pages distribution:**
  - Three.js PBR materials, shadow mapping, procedural textures, sky/atmosphere
    shaders, `EffectComposer` + `UnrealBloomPass`, and static production output
    to `/docs` (with `.nojekyll`, `materials.ulgmb01`, and `relay-config.json`).

### Out of scope

- Centralized authoritative matchmaking servers or paid cloud game backends.
- Modifying upstream `ulg` or `peercompute` branches from inside this repository
  (pinned submodules only; upstream changes happen in their own repos).
- Pay-to-win monetization or real-money economies.

## Success criteria

- `npm run verify:submodules` confirms `vendor/ulg` (`ulg2`) and
  `vendor/peercompute` (`main`) with all required runtime modules present.
- All unit and deterministic multiplayer suites pass (`npm run test:run`) and
  ESLint reports zero errors (`npm run lint`).
- `npm run build` produces a self-contained static `/docs` GitHub Pages bundle
  loading verified `materials.ulgmb01` (SHA-256 verified at runtime).
- Headless two-tab browser E2E (`npm run test:e2e`) verifies live peer
  discovery, `ULGMB01` verification, Armory purchase, Energy Shield activation,
  synchronized crater + skyscraper demolition across tabs, and room chat with
  zero uncaught console or page errors.

## Constraints

- **Trunk branch:** `master` is the trunk and must remain releasable.
- **Pinned submodules:** `vendor/ulg` tracks `ulg2` and `vendor/peercompute`
  tracks `main`. Vite aliases must strictly resolve `@peercompute/core` to
  `vendor/peercompute/peercompute/src/peercompute/core.js`.
- **Physics / view separation:** Simulation state emits validated ULG 2.0
  `ViewFrameDescriptor` frames (`@ulg-view/renderContract`); Three.js rendering
  remains decoupled from physical truth.
- **Static hosting:** Production builds must work directly from GitHub Pages
  `/docs` over relative paths (`base: "./"`).

## References

- [ULG 2.0, PeerCompute, and Scorched Earth reference](refs/ulg2-and-peercompute.md)
