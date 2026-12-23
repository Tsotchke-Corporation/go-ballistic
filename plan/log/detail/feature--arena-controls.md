# Detailed development log: `feature/arena-controls`

- **Branch:** `feature/arena-controls`
- **Started:** 2026-12-22

Maintain a chronological record of prompts, responses, strategies, attempts,
failures, and pivots for this branch. Preserve enough detail to avoid repeating
work, but link to large artifacts instead of duplicating them.

## 2026-12-22 — Click/tap-to-aim on ULG, world-stable camera, analog drive, keyboard & touch polish

### Prompt

> Improve aiming, driving and camera for mouse, keyboard and touch. Click or tap to aim at the selected point using ULG, drag to orbit, hold to drive and keep firing deliberate. Verify desktop and phone controls and multiplayer.
>
> when you're done build merge to master and deploy please

### Response and strategy

1. **ULG click/tap-to-aim solver (`src/engine/ulgAimSolver.js`):**
   - Added `getWorldTangentFrame` and `directionToAimAngles` matching
     `computeLaunchDirection(..., null, topology)` identically across spheres
     (including near poles) and terrain heightfields.
   - Added read-only `solveUlgAimForTarget()` using `engine.predictTrajectory()`
     (shared ULG N-body flight law, 3D wind, Heat Guidance, Mag Deflector,
     buildings/craters) with coarse-to-fine coordinate refinement and exact
     integer HUD slider locking strictly bounded by `getMaxVelocityCap()`.
   - Handled Plasma Laser direct line-of-sight aiming and damage-cap (`capped`)
     feedback without ever mutating simulation state or auto-firing.
2. **Pointer gesture separation & spherical camera stability (`src/renderer/arenaInputController.js`, `src/renderer/ObliterateArenaScene.js`):**
   - Switched local barrel orientation, aim preview, and shot firing to the
     world-stable local tangent frame (`basis = null`) so dragging/orbiting the
     camera never shifts an aimed trajectory or spins the grounded tank.
   - Configured smooth `TrackballControls` damping (`staticMoving = false`,
     `dynamicDampingFactor = 0.16`, `zoomSpeed = 1.15`), suppressed camera
     auto-follow while the user is actively orbiting, and added
     `parallelTransportCameraUp()` so driving and follow-cam transitions on
     360° spheres never snap or roll the horizon.
   - Added `createArenaPointerController()` with strict click/tap vs drag vs
     multi-touch pinch separation, canvas `pointerdown` focus blur, raycast
     picking prioritizing enemy tanks/targets then buildings/crust/sea, and a
     cyan target-lock surface reticle distinct from the amber ULG landing ring.
   - Added `camera.updateMatrixWorld(true)` in camera framing, zoom, raycast,
     and screen-projection helpers after headless phone E2E caught a stale
     pre-render `matrixWorldInverse` immediately after spawn.
3. **Unified analog drive, keyboard & accessibility (`src/App.jsx`, `src/App.css`, `README.md`):**
   - Replaced split mouse/touch binary joystick handlers with unified Pointer
     Events + `setPointerCapture` driving deadzoned analog `(analogX, analogY)`
     vectors, resetting immediately on release, pointer cancel, blur,
     visibility change, or pause.
   - Added Arrow key azimuth/elevation (`Shift` fine, `Ctrl` coarse) and `+/-`
     / `PageUp`/`PageDown` power controls, `Esc` overlay-first dismissal,
     `event.repeat` guard on `Space`, focus-safe `Space` handling so focused HUD
     buttons never accidentally fire weapons, and an `aria-live="polite"` aim
     lock status announcer while keeping the 390×844 shielded phone layout
     completely overlap-free.
4. **Verification:**
   - Added `tests/unit/engine/ulgAimSolver.test.js` (7 unit tests covering
     tangent round-trip, curved wind ULG solve vs live flight parity, damage
     power cap, laser aim, gesture classification, analog stick deadzone/clamp,
     and pole-crossing camera parallel transport).
   - Extended `scripts/verify-multiplayer-e2e.mjs` with headless Chrome desktop
     (click-to-aim without firing, drag-to-orbit aim stability, wheel zoom,
     keyboard fine/normal aim, hold-to-drive release, focus-safe `Space`) and
     390×844 mobile touch (`touchscreen.tap` aim lock, analog joystick hold &
     release, shielded 6-panel non-overlap) checks.
   - Passed all five project gates (`verify:submodules`, `test:run` 9/9 files
     87/87 tests, `lint` 0 errors, `build` into `docs/`, and `test:e2e`) plus
     all six ICC clean-source `test-execution-oracle` receipts,
     `architecture-verify` (7/7 PASS), `completion-oracle` (7/7 PASS),
     `gate-semantics-audit`, and `pre-commit-check`.
   - ICC `guard-diff` review: source changes have `0` deleted files and `123`
     policy-deleted lines (`src/App.jsx` 84, `src/renderer/ObliterateArenaScene.js`
     27, `README.md` 7, `scripts/verify-multiplayer-e2e.mjs` 3, `plan/test/test.md`
     1, `src/App.css` 1); the flagged deletions (`3,730` lines across 4 old hashed
     files under `docs/assets/`) are solely Vite's regenerated GitHub Pages bundle
     (`index-B2rFAstW.js` → `index-9uCsDm8t.js`, `index-CuWjHPOX.css` →
     `index-CzCb0R9i.css`, and refreshed worker/chunk hashes). No guard policy
     thresholds were relaxed.
