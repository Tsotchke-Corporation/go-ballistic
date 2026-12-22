# Cross-network PeerCompute relay & TURN soak test

## Outcome

Verify reliable 2–6 player **Go Ballistic** matches across separate browsers and
NAT-separated networks over PeerCompute Circuit Relay v2 + WebRTC, and surface
actionable ICE/relay connection diagnostics in the War Room lobby and Tab
roster.

## Context

Local multi-tab `BroadcastChannel` and deterministic in-memory PeerCompute bus
tests already pass. Public multi-device play depends on `public/relay-config.json`
bootstrap relays and ICE/STUN/TURN negotiation surviving mobile and strict NAT
firewalls.

## Acceptance checks

- [ ] Document and automate a repeatable multi-peer relay soak script (or live checklist) testing room discovery, host migration (`SpatialTileLeaseBroker`), late-joiner crater/building sync, and between-round Armory ready synchronization across two distinct browser profiles over a relay.
- [ ] Surface relay dial state, connected WebRTC vs. relayed peer transport badge, and RTT estimate in the War Room lobby and in-match Tab roster.
- [ ] Confirm graceful reconnect when a relay drops mid-round without duplicating craters or skipping turns.
- [ ] All five project verification gates in `plan/test/test.md` pass.
