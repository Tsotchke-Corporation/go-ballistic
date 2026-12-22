# Reference: ULG 2.0, PeerCompute, and Scorched Earth Parity

## Pinned upstream submodules

| Submodule | Path | Remote | Branch | Key modules consumed |
| --- | --- | --- | --- | --- |
| ULG 2.0 | `vendor/ulg` | `https://github.com/Tsotchke-Corporation/ulg.git` | `ulg2` | `ulg-core/pkg/operators.js`, `ulg-core/pkg/opfsMaterialBank.js`, `ulg-core/pkg/materials.ulgmb01`, `ulg-core/runtime/dbspLawDag.js`, `ulg-core/runtime/gpuHandles.js`, `ulg-core/operators/mpmFullSf64Gpu.js`, `ulg-view/renderContract.js`, `src/runtime/astrophysics/surfaceCraterTileStore.js` |
| PeerCompute | `vendor/peercompute` | `https://github.com/MetaverseJS/peercompute.git` | `main` | `peercompute/src/peercompute/core.js`, `NodeKernel.js`, `StateManager.js`, `SpatialTileLeaseBroker.js`, `GPUHubManager.js` |

### Clone / bootstrap commands

```bash
git clone --recursive git@github.com:Tsotchke-Corporation/go-ballistic.git
# or after a non-recursive clone:
git submodule update --init --recursive
npm install
npm run verify:submodules
```

### Material bank integrity (`materials.ulgmb01`)

- `public/materials.ulgmb01` (copied from `vendor/ulg/ulg-core/pkg/materials.ulgmb01`)
  is verified via SHA-256 at runtime by `OpfsMaterialBank.open()`.
- Multi-tab OPFS lock safety: `src/engine/ulgMaterialCatalog.js` opens the
  fetched 22 KB bank through `OpfsMaterialBank.open({ bytes, opfsRoot: {},
  verifyIntegrity: true })`, preserving full header, payload, and per-chunk
  SHA-256 verification while eliminating cross-tab OPFS write-lock invalidation.

## Scorched Earth v1.50 feature parity checklist

- **16 Weapons (`src/engine/scorchedArsenal.js`):**
  - *Explosives & Nukes:* Baby Missile (∞), Missile, Baby Nuke, Thermonuclear Warhead (`nuke`).
  - *Cluster & Chaos:* MIRV, Death's Head, Funky Bomb, Leapfrog.
  - *Rollers, Napalm & Lasers:* Roller, Heavy Roller, Napalm, Hot Napalm, Plasma Laser.
  - *Earth-Moving:* Digger, Dirt Ball, Riot Blast.
- **9 Accessories & Defenses:** Parachute, Energy Shield, Heavy Shield, Mag
  Deflector, Auto-Defense, Battery Pack (+40 HP), Fuel Canister (+60 Fuel),
  Tracer Optics, and Heat Guidance (thermal homing).
- **Economy & Tournament Loop:** Starting cash ($3,500), compound bank interest
  (12% per round), damage & kill bounties, building collapse bonuses,
  self-destruct penalty, between-round Armory Shop, and optional multi-world
  rotation across all 8 worlds (`WORLD_ROTATION_ORDER`).
- **Tactical Mechanics:** 3 firing modes (`turn-based`, `synchronous` volley,
  `realtime`), damage-capped max firing velocity, dynamic 3D wind vector,
  Talking Tanks quips, and 5 classic AI personalities (`Shooter`, `Poolshark`,
  `Cyborg`, `Tosser`, `Moron`).
