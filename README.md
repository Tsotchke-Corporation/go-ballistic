# Go Ballistic

**Go Ballistic** is a browser-native 3D multiplayer artillery warfare game
blending classic *Scorched Earth* tactics and between-round arms trading with
*Worms 3D* destructible cities, islands, and spherical planets — powered by
**ULG 2.0** (`vendor/ulg`, branch `ulg2`) continuum physics and **PeerCompute**
(`vendor/peercompute`, branch `main`) peer-to-peer networking.

## Highlights

- **8 Destructible Multi-World Arenas:**
  - Every arena is a round planet with a 44 m radius, shaped by plate tectonics:
    mountain belts, rifts, trenches and volcanoes that erupt.
  - *Living worlds:* **Neo-Metropolis** (`metro-city`, city districts between
    farmland and woods) and **Alpine Citadel** (`alpine-fortress`).
  - Rivers and lakes are simulated. They fill craters, spill over, and reroute
    around dirt dams. Woods burn and fall.
  - *Other worlds:* **Orbital Foundry** (`orbital-foundry`), **Obsidian Iron** (`obsidian-iron`), **Ferric Mars**
    (`mars-ferrite`), **Cryo-Ice Europa** (`europa-ice`), **Volcanic Io**
    (`volcanic-io`), and **Lunar Regolith** (`lunar-ballast`, true vacuum).
- **Complete Classic *Scorched Earth* Arsenal & Economy:**
  - **16 Weapons:** Baby Missile (∞), Missile, Baby Nuke, Thermonuclear Warhead,
    MIRV, Death's Head, Funky Bomb, Leapfrog, Roller, Heavy Roller, Napalm, Hot
    Napalm, Plasma Laser, Digger, Dirt Ball, and Riot Blast.
  - **9 Accessories & Defenses:** Parachute, Energy Shield, Heavy Shield, Mag
    Deflector, Auto-Defense, Battery Pack, Fuel Canister, Tracer Optics, and
    Heat Guidance.
  - **Between-Round Armory & Black Market:** 12% compound bank interest,
    damage/kill/demolition bounties, and optional multi-world tournament
    rotation.
  - **3 Firing Modes:** Turn-Based, Synchronous Volley, and Real-Time, plus 3D
    wind, damage-capped firing power, Talking Tanks quips, and 5 AI commander
    personalities (`Shooter`, `Poolshark`, `Cyborg`, `Tosser`, `Moron`).
- **Serverless P2P Multiplayer (PeerCompute `main`):**
  - PeerCompute `NodeKernel` (libp2p Gossipsub, WebRTC, Circuit Relay v2),
    Yjs CRDT `StateManager` for shared craters/buildings/match state, and
    `SpatialTileLeaseBroker` for epoch-fenced host authority failover and spawn
    slots.
  - Shareable invite links plus zero-latency multi-tab play via
    `BroadcastChannel`.
- **ULG 2.0 Continuum Physics & Overhauled 3D Presentation:**
  - SHA-256 verified binary `materials.ulgmb01` bank (`OpfsMaterialBank`),
    conservative `eshkol-sse1` continuum operators, DBSP Z-Set crater tracking,
    `@ulg-view/renderContract` view frames, optional WebGPU shockwave and debris compute,
    Three.js PBR materials, shadow mapping, and half-resolution `UnrealBloomPass`.

## Quick start

```bash
git clone --recursive git@github.com:Tsotchke-Corporation/go-ballistic.git
cd go-ballistic
npm install
npm run verify:submodules
npm run dev
```

If you cloned without `--recursive`, initialize the pinned submodules first:

```bash
git submodule update --init --recursive
```

## Controls

| Input | Action |
| --- | --- |
| Mouse | The turret and gun follow the pointer; left click fires, drag orbits |
| Tap Battlefield (touch) | Aim at the tapped point via ULG preview. FIRE shoots |
| Mouse Drag + Wheel / 1-Finger Drag + Pinch | Orbit & zoom 3D battlefield without shifting aim |
| Hold `W` `A` `S` `D` / Analog Stick | Drive tank across terrain, roofs, and spherical planets (release stops) |
| `Q` / `E` or `←` / `→` | Turret azimuth (`Shift` fine, `Ctrl` coarse) |
| `R` / `F` or `↑` / `↓` | Barrel elevation (`Shift` fine, `Ctrl` coarse) |
| `T` / `G` or `+` / `-` | Firing power (`Shift` fine, `Ctrl` coarse) |
| `1`–`9` or `[` / `]` | Switch weapons |
| `Space` / Fire Button | Deliberate fire / Lock synchronous volley shot |
| `V` | Activate owned shield |
| `B` | Use Battery Pack (+40 HP) |
| `C` | Center camera on your tank |
| `Tab` | PeerCompute mesh roster & scoreboard |
| `M` | Mute / unmute music |
| `H` / `Esc` | Controls help / Close overlay or Pause menu |

## Verification & GitHub Pages build (`/docs`)

Production builds target `/docs` with relative paths (`base: "./"`),
`.nojekyll`, `materials.ulgmb01`, and `relay-config.json` so GitHub Pages can
serve directly from `master:/docs`.

```bash
npm run verify:submodules   # Verify vendor/ulg@ulg2 and vendor/peercompute@main
npm run test:run            # Vitest unit & deterministic multiplayer suites
npm run lint                # ESLint across src/, scripts/, tests/
npm run build               # Build static GitHub Pages bundle into docs/
npm run test:e2e            # Two-tab headless Chrome multiplayer E2E on docs/
```

## Planning & workspace layout

This repository uses the structured planning workspace under [`plan/`](plan/README.md)
(see [`AGENTS.md`](AGENTS.md) / [`CLAUDE.md`](CLAUDE.md) for agent operating rules):

- `plan/plan.md` — scope, goals, success criteria, and constraints
- `plan/arch/` — stack, architecture diagram, and engineering standards
- `plan/test/test.md` — test strategy and completion gates
- `plan/todo/` — prioritized task queue (`priority.md`) and completed archives
- `plan/workflow/` — development loop and `master` trunk-based Git workflow
- `plan/log/` — summary log and branch-scoped detailed development logs (`detail/master.md`)
- `plan/refs/` — pinned submodule and Scorched Earth parity references
