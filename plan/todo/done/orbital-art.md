# Orbital art and ULG simulation

## Outcome

Refresh the title, menus and combat HUD alongside all eight playable worlds.
Use the pinned ULG engine for motion, aiming and destruction.

## Acceptance checks

- [x] Check desktop and narrow screens, launch a match and inspect each world.
- [x] Compare motion to ULG and exercise live flight, prediction, surface contacts and tank dynamics.
- [x] Run submodule, unit, lint, production and multiplayer browser checks.
- [x] Review the ICC change guard and document the release decision.
- [x] Confirm the strict completion oracle on a clean revision before merging.

## Notes

The [branch log](../../log/detail/feature--orbital-art.md) records visual decisions,
the physics adapter, tests and ICC review. Merged into `master` (`d002641`), rebuilt
and verified in `docs/`, and confirmed live on GitHub Pages (`master:/docs`).
