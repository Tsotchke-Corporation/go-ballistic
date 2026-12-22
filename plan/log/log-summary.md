# Summary log

Concise reverse-chronological record of durable progress, architectural
decisions, and pivots for **Go Ballistic**. Detailed per-branch histories live
under `plan/log/detail/`.

## 2026-12-22 — Initial Go Ballistic bootstrap on `master`

- Created the standalone **Go Ballistic** repository on trunk `master` with the
  complete 3D multi-world *Scorched Earth × Worms 3D* artillery engine.
- Pinned submodules `vendor/ulg` to branch `ulg2` (`a5854a0`) and
  `vendor/peercompute` to branch `main` (`96ee9d6`), enforced via
  `vite.config.js` (`pinPeerComputeCorePlugin`) and `npm run verify:submodules`.
- Promoted and adapted the `vibe-plan` planning workspace (`AGENTS.md`,
  `CLAUDE.md`, `plan/`) to **Go Ballistic** on `master`.
- Rebranded UI copy, package metadata, local storage / OPFS keys, PeerCompute
  game/channel IDs, and `README.md` to **Go Ballistic**.
- Built static GitHub Pages output to `/docs` and verified all five completion
  gates (`verify:submodules`, `test:run`, `lint`, `build`, and two-tab headless
  Chrome `test:e2e`).
- Detail log: `plan/log/detail/master.md`.
