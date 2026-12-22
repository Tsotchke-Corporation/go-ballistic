# Best Practices

SEPARATION OF CONCERNS!

Create separate components with clean interfaces that can be easily tested,
swapped out, and reasoned about independently.

Use the LTS (best supported release version) of libraries wherever possible.

Use dependencies that are still actively supported.

Unless specified otherwise, prefer battle-tested dependencies over custom
one-offs.

When making changes, consider how they fit into the overall architecture.

Do not take shortcuts to add functionality.

Application design should be fractal: common patterns and style should repeat
consistently across modules, UI panels, physics engines, and network handlers.

Performance matters. Choose algorithms and concurrency models that leverage the
available hardware — for example, prefer parallel GPU compute passes over
sequential CPU loops when scaling particle or shockwave workloads.

## Go Ballistic engineering standards

- **Physics vs. presentation boundary:** Keep simulation truth in `src/engine/`
  and validate renderer-facing frames through ULG 2.0 `@ulg-view/renderContract`.
  Never derive authoritative damage, craters, or building collapse state from
  Three.js mesh positions.
- **Material integrity:** Load physical material properties (density, yield
  strength, melt temperature) from the SHA-256-verified `materials.ulgmb01` bank
  rather than inventing ad-hoc constants.
- **Idempotent P2P events:** Every networked combat event (shots, impacts,
  craters, building damage, shield updates, turn advances, volley locks) must
  carry a unique event ID and deduplicate cleanly across PeerCompute Gossipsub,
  Yjs CRDT sync, and `BroadcastChannel`.
- **Pinned submodules:** Never patch `vendor/ulg` or `vendor/peercompute`
  locally as a shortcut; respect `ulg@ulg2` and `peercompute@main` boundaries
  and enforce them with `npm run verify:submodules`.

## Branch-scoped development history

Maintain one detailed development log per Git branch under `plan/log/detail/`.
Replace `/` in the full branch name with `--` for the filename so parallel
branches do not edit the same log. Each branch updates only its own log; keep
the shared summary concise and retain branch logs after merge as history.
