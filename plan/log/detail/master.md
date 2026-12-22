# Detailed development log: `master`

- **Branch:** `master`
- **Started:** 2026-12-22

Maintain a chronological record of prompts, responses, strategies, attempts,
failures, and pivots for this branch.

## 2026-12-22 — Bootstrap Go Ballistic repository and initial commit on `master`

### Prompt

Move the rebuilt 3D multi-world *Scorched Earth × Worms 3D* artillery game
(ULG 2.0 `ulg2` + PeerCompute `main` + P2P multiplayer + overhauled 3D graphics
+ `/docs` GitHub Pages build) into `/home/cos/projects/go-ballistic`, adopt the
copied `vibe-plan` directory structure with verbiage adapted for **Go Ballistic**,
and make an initial commit on `master`.

### Response and strategy

1. **Repository & submodule initialization:**
   - Switched unborn `HEAD` to `master` (`git symbolic-ref HEAD refs/heads/master`).
   - Promoted `vibe-plan/AGENTS.md`, `vibe-plan/CLAUDE.md`, and `vibe-plan/plan/`
     to repository root and removed the `vibe-plan/` wrapper directory.
   - Copied application source, tests, scripts, public assets (`materials.ulgmb01`,
     `relay-config.json`, `.nojekyll`), and Vite/ESLint configs.
   - Registered `vendor/ulg` pinned to branch `ulg2` (`a5854a0aadd5951141e7c377e51f00714426a6e4`)
     and `vendor/peercompute` pinned to branch `main` (`96ee9d677b82f07da4ca03b8f401624bddad7a6a`).
     *(Lesson preserved: shallow-cloning a local repo whose HEAD is on another
     branch requires `git clone --depth 1 --branch <target> --single-branch`
     followed by resetting origin to the GitHub HTTPS URL before `git submodule add`.)*
2. **Planning workspace adaptation:**
   - Rewrote `plan/plan.md`, `plan/arch/stack.md`, `plan/arch/best-practices.md`,
     `plan/test/test.md`, `plan/workflow/version-control.md` (trunk `master`),
     `plan/todo/priority.md`, `plan/log/log-summary.md`, and
     `plan/refs/ulg2-and-peercompute.md` for **Go Ballistic**.
   - Replaced leftover template files (`plan/log/detail/main.md`,
     `plan/refs/_example.md`) with `plan/log/detail/master.md` and real project
     references.
   - Recorded completed foundation work in
     `plan/todo/done/initial-go-ballistic-foundation.md` and queued two concrete
     next tasks (`relay-cross-network-soak.md`, `webgpu-mpm-debris-renderer.md`).
3. **Go Ballistic rebranding:**
   - Updated `package.json`, `index.html`, `README.md`, Splash/MainMenu/Lobby/
     Armory/Credits/Defeat/HUD modals, storage/OPFS keys, PeerCompute game &
     `BroadcastChannel` IDs, ULG telemetry metadata, and E2E script log output
     while keeping exported module symbols backwards-compatible for unit tests.
4. **Multi-tab startup race fixes surfaced during E2E:**
   - Opening two tabs concurrently on the same origin caused Chromium OPFS
     `createWritable()` lock contention and `File`-handle invalidation in
     `OpfsMaterialBank`, and sequential `createUlgWebGpuAccelerator()` probing
     delayed background-tab `multiplayer.connect()` under SwiftShader.
   - Fixed `src/engine/ulgMaterialCatalog.js` to open fetched `ULGMB01` bytes
     with `opfsRoot: {}` (preserving full header/payload/per-chunk SHA-256
     verification without cross-tab OPFS lock races), bounded WebGPU adapter
     probing timeouts in `src/engine/ulgWebGpuAccelerator.js`, and decoupled
     WebGPU initialization from PeerCompute room connection in
     `src/renderer/ObliterateArenaScene.js`.
5. **Verification & initial commit:**
   - Ran all five gates cleanly:
     - `npm run verify:submodules` — PASS (`ulg@ulg2` `a5854a0`, `peercompute@main` `96ee9d6`)
     - `npm run test:run` — PASS (5 files, 65/65 tests)
     - `npm run lint` — PASS (0 errors)
     - `npm run build` — PASS (`docs/` bundle with `.nojekyll`, `materials.ulgmb01`, `relay-config.json`)
     - `npm run test:e2e` — PASS (2-tab Chrome discovery, `ULGMB01` SHA-256 `e265e44e9da1b982`, Baby Nuke purchase, Energy Shield, synced skyscraper demolition `21/21 → 20/21`, chat delivery, 0 errors)
   - Created the initial commit on `master`.
