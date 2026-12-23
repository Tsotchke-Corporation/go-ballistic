# Detailed development log: `feature/full-tiny-planets`

- **Branch:** `feature/full-tiny-planets`
- **Started:** 2026-12-22

Maintain a chronological record of prompts, responses, strategies, attempts,
failures, and pivots for this branch.

## 2026-12-22 — Convert all 8 worlds to full 360° miniature-globe tiny planets

### Prompt

User requested: "we need full planets whole tiny planets", and clarified:
1. Convert ALL 8 worlds (including Neo-Metropolis, Alpine Citadel, and Orbital
   Foundry) into full 360° tiny spherical planets with radial buildings,
   spherical terrain relief, and spherical ocean/lava shells.
2. Target miniature-globe proportions (*Little Prince* / *Super Mario Galaxy*
   feel): full sphere framed cleanly in view, 360° continents/mountains/seas,
   and dense radial buildings (14–24) standing perpendicular all around.

### Response and strategy

1. **All-sphere world catalog (`src/engine/ulgMaterialCatalog.js`):**
   - Switch `metro-city`, `alpine-fortress`, and `orbital-foundry` to
     `topology: "sphere"`, assign miniature-globe `category` (`"urban"` vs
     `"orbital"`), add `seaRadius` for oceanic/lava/cryo-sea worlds, and set
     `buildingCount` to 14–24 across all 8 planets.
   - Brighten `obsidian-iron` base/rim palette slightly so the metallic globe
     reads crisply with faceted relief instead of appearing pitch black.
2. **Seamless 3D spherical relief & radial buildings (`src/engine/ulgPlanetaryPhysics.js`):**
   - Add 3D value noise / fBm (`sampleBaseSphereRadius`) on the unit sphere so
     all 8 planets feature seamless 360° continents, peaks, canyons, terraced
     cyber-blocks, and ocean/slag basins.
   - Support radial building rooftop/volume collision in
     `sampleSurfaceAtDirection(dir, { includeBuildings })`, laser raycasts, and
     ballistic impacts so tanks can perch on radial skyscrapers and shots can
     strike tall towers wrapping around the sphere.
   - Place 14–24 non-overlapping radial buildings on dry land all around 360°
     with curvature-compensated flush seating and exact surface normals.
3. **Miniature-globe renderer, seas, atmosphere & radial falling (`src/renderer/ObliterateArenaScene.js`, `src/renderer/proceduralVisuals.js`):**
   - Pull sphere camera framing back (~64m) so the whole tiny planet + full
     360° skyline + looping orbital arcs stay cleanly framed in view.
   - Render concentric spherical ocean / molten-slag sea shells whenever
     `preset.seaRadius` is present.
   - Fix the BackSide Fresnel atmosphere shader so it renders a soft glowing
     atmospheric horizon halo instead of a hard opaque ring.
   - Add radial falling + automatic parachute deployment + sea/lava splash
     hazards on spherical planets, plus orbital follow-cam.
4. **UI, tests & verification:**
   - Updated War Room Lobby (`MultiplayerLobby.jsx`), Armory (`ArmoryShop.jsx`),
     and HUD (`App.jsx`) to group and label all 8 worlds as full 360° tiny
     planets (3 Urban/Citadel + 5 Deep-Space).
   - Fixed intact spherical building normals in `sampleSurfaceNormalAtDirection`
     so intact buildings stand strictly radially perpendicular (`dot === 1.0`,
     plumb to planetary gravity) even on steep mountain/coastal relief while
     deepening the spherical plinth (`height = 1.8`) and letting blast craters
     tilt the local normal into crater walls.
   - Updated `ulgPlanetaryPhysics.test.js`, `obliterateMultiplayer.test.js`,
     and `scripts/verify-multiplayer-e2e.mjs` to assert all 8 worlds are
     spherical (`topology === "sphere"`), have 360° relief and 14–24 flush
     perpendicular buildings, and pass all 5 verification gates (`6/6` unit
     test files, `68/68` tests, 0 lint errors, `/docs` build, two-tab E2E).
