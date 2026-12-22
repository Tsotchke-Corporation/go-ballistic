# Initial Go Ballistic foundation

## Outcome

Establish **Go Ballistic** as a standalone repository on trunk `master` with the
complete 3D multi-world *Scorched Earth × Worms 3D* artillery game, pinned
`ulg@ulg2` and `peercompute@main` submodules, adapted `vibe-plan` workspace
documentation, clean Go Ballistic branding, static GitHub Pages `/docs` output,
and full green test/lint/E2E verification.

## Acceptance checks

- [x] `vendor/ulg` pinned to branch `ulg2` and `vendor/peercompute` pinned to branch `main` (`npm run verify:submodules` passes).
- [x] `vibe-plan` structure (`AGENTS.md`, `CLAUDE.md`, `plan/`) promoted to repository root and adapted to **Go Ballistic** on trunk `master`.
- [x] Application metadata, UI screens, storage keys, PeerCompute game/channel identifiers, and `README.md` branded cleanly for **Go Ballistic**.
- [x] All unit & deterministic multiplayer suites pass (`npm run test:run`).
- [x] ESLint passes with zero errors (`npm run lint`).
- [x] Production static build outputs to `/docs` with `.nojekyll`, `materials.ulgmb01`, and `relay-config.json` (`npm run build`).
- [x] Two-tab headless Chrome E2E (`npm run test:e2e`) passes with zero console/page errors, verifying 2-pilot discovery, `ULGMB01` SHA-256 verification, Armory purchase, shield activation, synced crater/building demolition, and room chat.
- [x] Initial commit created cleanly on `master`.
