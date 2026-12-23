# Orbital art and ULG simulation

- **Branch** `feature/orbital-art`
- **Started** 2026-12-22

## Request

> I'd like you to do a graphics update on this game. make everything look fantastic. make sure you are using ULG for all physics
>
> you should register this with ICC and make full use of it

## Approach

Registered the previously unmatched checkout as `go-ballistic` with both pinned submodule dependencies. Started ICC task `orbital-art-ulg` from master 868998b. Preflight, discovery and edit lease succeeded. The initial production audit flagged backend detection and missing runtime evidence.

Headless inspection showed a near-black globe, saturated roof slabs and a nameplate covering the local tank. The preview used a different launch offset and integration scheme from live shells. The renderer also simulated player and bot falls. Use the pinned ULG N-body reference for both flight and tank motion, with shared contact queries, and render only engine results.

## 2026-12-22 — Graphics, simulation and verification

- Made the illustrated title menu the first screen. Bundled Barlow Condensed,
  vector icons and an original wordmark. Updated the War Room, shop, settings,
  results, pause overlays and combat controls with the same visual system.
- Detailed the tanks, pickups and city roofs. Sampled the physical crust on a
  finer mesh. Added atmospheric scattering, coast, lava and sea shaders.
  After reviewing all eight worlds, reduced metal glare and adjusted the fill
  to keep the commander's tank visible. Baked the sky and moon once per match.
- Routed shells, tanks, sliding ordnance, napalm and MPM particle motion
  through the ULG interleaved reference. The game still provides specialized
  controls, contacts and weapon effects. Prediction shares live launch and
  flight, stops at the first contact or split and leaves world state alone.
- Initial headless runs missed the crater deadline and then the chat receipt.
  Profiling isolated a CSS uppercase mismatch on the Comms button. Preserved
  all deadlines, corrected the label and added a shielded 390 × 844 layout
  check plus pause, title and lobby navigation. Checked tablet, portrait
  and landscape captures. Menu-only previews blocked external SDK requests.
- All five project commands passed locally, including 80 unit tests. A Chrome
  software-rendering run showed one crater, 23 of 24 buildings intact, 95 MPM
  particles per tab, a valid ULG frame and a positive conservation receipt.
  Hardware WebGPU performance and cross-device networking remain unmeasured.
- Registered the model and completion criteria in `.icc/`. The seven static
  invariants had evidence with no failures. The default ICC change guard
  flags deleted lines and files including the regenerated hashed Pages bundle
  and retired splash. Keep these changes local for review. Development receipts
  from this worktree cannot satisfy the clean-source release checks.
- The production audit identified two existing oversized files. Documented
  the shared match state and GPU resource ownership in the ICC modularity
  record, along with the extracted motion and shader modules and the next
  boundaries for review. Bound each test criterion to ICC's test schema,
  contract and lane. No deletion thresholds or source policies were relaxed.

### Original background generation prompt

Built-in ImageGen, saved as `src/assets/orbital-war.webp` after WebP encoding.

```text
Use case: stylized-concept
Asset: full-bleed 16:9 widescreen illustrated key art background for an original high-end orbital artillery videogame. No text or UI.
A single iconic powerful futurist tracked tank in the RIGHT HALF with bold amber-orange and ivory enamel armor, charcoal black tracks, cyan headlights, scuffed plates, a long single banded cannon angled up diagonally towards the upper LEFT, thin whip aerials. Three-quarter dynamic heroic low angle view, turret near x=73% y=49%, turret catches warm rim light. Tracks grounded on a jagged rocky moon ridge in the bottom right, loose stones glowing at edges. Dramatic foreshortening. Distinct readable silhouette backlit by a huge luminous blue planet with fine atmospheric rim curving through the center right, white swirling clouds, and a small satellite moon. Middle distance a tiny futuristic city rises from a curved horizon, an orange artillery blast and 2 graceful arcing fine fiery tracer trails against electric cerulean blue space with scattered brilliant stars and wisps of nebula. A few sharp pieces of floating rocky debris. Beautiful cinematic scale. LEFT 38 PERCENT is negative space, deep inky midnight navy star-speckled space, dark all the way down for game logo and controls added later, no important content there. Art directed premium hand painted game cover illustration, graphic hard edged forms, confident crisp ink edge details, painterly textured cel shading, saturated luminous cool blues and punchy warm amber and vermilion oranges. Exciting, adventurous, polished and uncluttered. Full bleed color artwork to every edge. NO text, NO lettering, NO logo, NO border, NO UI, NO people.
```

## 2026-12-22 — Release request

> merge deploy and then can you improve the controls?

The user requested merge and deployment after reviewing the graphics result
and change-guard warning. The proposed index matched the reviewed build.
Its three deleted files are the two obsolete splash files, whose menu and
audio flow are now covered by browser tests, and the old hashed stylesheet,
replaced by the production build. The bulk of the source line removals
replace duplicate motion and UI logic. Retain the full change-guard finding
and check the committed snapshot with the strict oracle before merging.
Treat the input improvements as a separate change.

On 33688fb the five project receipts passed on clean source. Static architecture
matches alone could not demonstrate behavior. Kept all seven original source
rules as a separately required ICC execution check and paired their IDs with
the corresponding runtime suites. The oracle still requires the model verdict
and each exact clean test receipt.
