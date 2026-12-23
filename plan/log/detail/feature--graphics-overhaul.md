# Detailed development log: `feature/graphics-overhaul`

- **Branch:** `feature/graphics-overhaul`
- **Started:** 2026-12-22

## 2026-12-22 — Graphics, destruction and bug hunt

### Prompt

- Make the game look as good as possible with detailed 3D models and effects,
  lean on ULG for explosions and deformable terrain, use ICC, and find bugs such
  as the white bar across the top and the occasional failure to reload.
- Follow-ups: build buildings from ULG materials and destroy them with real
  physics; use ULG's exothermic reactions; give tanks engines, transmissions and
  other parts that break and hinder them; use WebGPU rather than only WebGL.

### Response and strategy

- "Failure to reload" could mean the page or the gun. Both had faults and both
  were fixed.
- Buildings: 3×3 cells per story with bonds. The visible model is cut along the
  same planes, so a falling piece is the piece that broke.
- Tanks: engine, cooling, gearbox, two tracks, gun, fuel tank and ammunition.
  A parked crew patches the worst part, never back to new.
- WebGPU does the fine debris. Anything that affects play stays on the CPU so
  that every peer agrees.

### Bugs found

- White bar: the Open Game widget is a full-width iframe over the HUD. Turned off
  with `usePointsWidget: false`.
- WebGPU never ran: `ulg_gpu_pipeline_create`, `ulg_gpu_encoder_get` and
  `ulg_gpu_dispose_all` do not exist in ULG. The errors were swallowed. The reason is now in `gpuStats.fallbackReason`, and a test checks
  the names.
- A cached page could ask for a bundle that a newer release had removed. It now
  fetches a fresh page once, then offers a retry button.
- A failed material download was cached for the session. A dropped GPU context
  left a black arena. A failed room connection stopped the arena starting.
- Reloading left a ghost tank. A newcomer that won the host election overwrote
  the room with an empty world.
- Shots were ignored while debris settled. The wait is now capped and shown.
- In solo, any fall damage was fatal because the "own shell is fatal" rule also
  matched falls. Falls, fire and debris now do their own damage.

- No input after "Try Again": saving points makes the platform SDK stretch a
  transparent frame over the page. It is now hidden outside the results screens.
- Keys were ignored after touching a slider, Space re-pressed the last clicked
  button, a lost finger lift broke taps, and the camera library claimed A, S, D.
- A live shot echoed through the shared state was applied as old damage, so its
  blast was sometimes skipped. Synced craters now wait three seconds.

### Attempts that failed

- Plumes first cooled from 12,000 K to 2,500 K in 0.12 s and looked dull red. The
  radiation factor is now set from measured fireball lifetimes.
- The first version ran at 4 fps without a GPU, against 9 before, and the
  resolution control ignored frames over 120 ms. The low tier now draws without
  full-screen passes and reaches 13 fps.
- Craters first undermined a building before the blast reached it, so nothing was
  crushed. Footings are now checked one step later.

### Remaining

- Drawing is still WebGL. A `WebGPURenderer` port is possible future work.
- Not tried on a physical phone or over a real network.
