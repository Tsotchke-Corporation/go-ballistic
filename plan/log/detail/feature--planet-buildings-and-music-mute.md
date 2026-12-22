# Detailed development log: `feature/planet-buildings-and-music-mute`

- **Branch:** `feature/planet-buildings-and-music-mute`
- **Started:** 2026-12-22

Maintain a chronological record of prompts, responses, strategies, attempts,
failures, and pivots for this branch.

## 2026-12-22 — Spherical planet building alignment & music mute controls

### Prompt

User requested two improvements on Go Ballistic:
1. Make buildings perpendicular to the planets (clarified: fix spherical planet
   buildings so foundations seat flush into the curved crust, stay perpendicular
   to the planet and deformed crater surface normals after craters/resets, fix
   the mismatched floor/roof spawn bug and mid-wall cornice seam, while keeping
   terrain city/fortress buildings vertical).
2. Add a mute button for the music (music-only mute keeping SFX audible).

### Response and strategy

1. **Branching:** Branched `feature/planet-buildings-and-music-mute` from
   `master` per `plan/workflow/version-control.md`.
2. **Spherical building physics & rendering (`ulgPlanetaryPhysics.js`,
   `proceduralVisuals.js`, `ObliterateArenaScene.js`):**
   - Added `sampleSurfaceNormalAtDirection` and `computeSphereBuildingSeat` to
     compute each spherical outpost's outward surface normal (radial on intact
     crust, aligned to deformed surface normal after craters) and curvature-
     compensated `baseRadius` across all 4 footprint corners.
   - Fixed the duplicate RNG roll where `floors` and `intactFloors` could differ
     at spawn on spherical planets.
   - Refreshed spherical building seats & normals on crater stamps so local and
     networked craters keep outposts flush and perpendicular.
   - Built an explicit right-handed orthonormal basis (`makeBasis`) in
     `createDestructibleBuildingVisual`, added a foundation plinth for sphere
     outposts, removed the repeating mid-wall cornice stripe from facade wall
     tiles, and added `syncTransform` + geometry-change recreation in
     `syncBuildingVisuals` and `resetArenaRound`.
3. **Audio engine & music mute controls (`settingsStore.js`, `MusicComposer.js`,
   `AudioManager.js`, `useAudio.js`, `SplashScreen.jsx`, `MusicMuteButton.jsx`,
   `App.jsx`, `MultiplayerLobby.jsx`, `ArmoryShop.jsx`, `PauseMenu.jsx`,
   `SettingsMenu.jsx`, `keys.js`):**
   - Added persisted `musicMuted` state + `setMusicMuted` / `toggleMusicMute`
     actions to `useSettingsStore`.
   - Fixed `MusicComposer` so `baseNoteVolume` (`0.15`) is separated from
     `musicGain` (removing the previous `volume / 0.15` double-multiplication),
     `stop()` cancels active oscillators without tearing down the shared
     `AudioContext` or resetting gains on track changes, and `setMusicMuted(true)`
     immediately silences music while keeping SFX active and remembering
     `currentTrack` for instant resume on unmute.
   - Added reusable `MusicMuteButton` across the in-game HUD status strip,
     War Room lobby header, Armory header, Pause menu, and floating top-right
     on Main Menu / Defeat / Credits, plus a `Mute Music` toggle in Settings
     and global `M` hotkey.
4. **Tests, Vitest config & verification:**
   - Enabled `*.test.jsx` in `vite.config.js` (`include: ["tests/**/*.test.{js,jsx,mjs}"]`)
     after noticing the new React component test file needed `.jsx` inclusion.
   - Added spherical building flush-seating, radial/crater-normal alignment,
     and vertical-terrain regression tests in
     `tests/unit/engine/ulgPlanetaryPhysics.test.js`.
   - Added `tests/unit/audio/musicMute.test.jsx` covering `MusicComposer`
     music-only mute, SFX/context preservation, track resume, and
     `MusicMuteButton` UI toggle.
   - Extended `scripts/verify-multiplayer-e2e.mjs` to assert HUD music mute
     toggling and `obsidian-iron` spherical building perpendicularity
     (`alignmentDot >= 0.999`, `intactFloors === floors`).
   - Verified all 5 gates (`verify:submodules`, `test:run` 6 files / 68 tests,
     `lint`, `build`, `test:e2e`) and visually inspected headless Chrome
     screenshots of `obsidian-iron`, `mars-ferrite`, `lunar-ballast`,
     `metro-city`, Main Menu, and Settings.
