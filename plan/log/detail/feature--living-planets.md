# Detailed development log: `feature/living-planets`

- **Branch:** `feature/living-planets`
- **Started:** 2026-12-22

## 2026-12-22 — Bigger planets, tectonics, volcanoes

### Prompt

Second graphics pass: planets at least twice the radius, plate tectonics and
volcanoes, more WebGPU, bots with real physics instead of HP, four times the
fuel, turret and gun always following the mouse.

### Response and strategy

- Radius 20 m to 44 m. Fuel 400 L. Bots die when their machine is lost.
- `trackUlgAim` follows the pointer at about 30 Hz, and the full solver runs once
  when the pointer rests and the quick answer misses.
- A port of the renderer to Three's `WebGPURenderer` and TSL was started and set
  aside to fix the problems below. It is not part of this branch.

## 2026-12-22 — Debris froze, explosions looked worse

### Prompt

"the explosions and debris looked a lot better before", "the debris from a crater
always freezes in mid air", "left click should fire too".

### Response and strategy

- Cause: the GPU grid was centered on the planet and reached 30 m, so on a 44 m
  world the crust was outside it and grains read zero velocity. In a control
  build with the old grid up to 84% of grains hung still. With the fix 0 to 1.2%.
- The grid now follows the newest blast. Grains outside it fly under gravity.
- Grains also stuck to walls. Now they rest on roofs and slide down walls.
- More grains, burning gas, larger CPU chunks. Left click fires. Touch still aims
  on tap and fires with the button.

## 2026-12-22 — Rivers, lakes, forests, farmland, clinging debris

### Prompt

More varied ground cover than city everywhere; trees, forests, lakes, and flowing
rivers that fill craters and get diverted. Some debris should stick to the tank.

### Response and strategy

- Added hydrology, ground cover, flora with spreading fire, and grime on tanks.
- First try: the raised crater rim dammed the river and the bowl stayed dry. The
  rim is now washed out inside a river bed.
- Lower reaches cut below sea level were treated as open sea and drained. Sea is
  now judged by the ground before the valley was cut.
- Eruptions, bombs, ash, vent glow, lava flows and rift cracks are drawn.
- The browser test caught a real bug: with frames over 160 ms apart, a new mouse
  position could be mistaken for a resting pointer and dropped.
- Software rendering fell from 13.3 to 7.5 fps. Models behind the horizon are now
  skipped, and low-tier shadows refresh every second frame: 9.2 fps. Still slower
  than before, because there is much more to draw.
