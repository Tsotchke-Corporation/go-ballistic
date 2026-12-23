/**
 * Go Ballistic PeerCompute Multiplayer Runtime
 *
 * Built directly on the pinned `main` branch of PeerCompute (`@peercompute/core`):
 *  - `NodeKernel` (libp2p Gossipsub + Circuit Relay v2 + WebRTC + STUN/TURN)
 *  - `NetworkManager` + `NetworkScheduler` (20 Hz pose snapshots + reliable combat/turn events)
 *  - `StateManager` (Yjs CRDT scoped state for room config, crater ledger, and buildings)
 *  - `SpatialTileLeaseBroker` + `ReservationLedger` (epoch-fenced match-authority failover,
 *    non-overlapping spawn slots, and spherical/terrain sector leases)
 *  - `probeCapabilities` + `inferHardwareTier` (live peer hardware telemetry)
 *
 * Supports ALL 3 Scorched Earth firing modes (`turn-based`, `synchronous`, `realtime`),
 * between-round Armory Shop ready-sync, synchronized 3D wind vectors, multi-world
 * rotation, destructible building collapses, shield states, and Talking Tanks quips!
 */

import { FUEL_START } from "../constants/gameplay.js";
import {
  NodeKernel,
  ReservationLedger,
  SpatialTileLeaseBroker,
  StateManager,
  inferHardwareTier,
  probeCapabilities,
} from "@peercompute/core";
import {
  PLANET_RADIUS_M,
  getFibonacciSpawnDirection,
} from "../engine/ulgPlanetaryPhysics.js";
import { FIRING_MODES } from "../engine/scorchedArsenal.js";

export const OBLITERATE_GAME_ID = "go-ballistic";
export const GO_BALLISTIC_GAME_ID = OBLITERATE_GAME_ID;
export const OBLITERATE_NET_SCHEMA = "peercompute.go-ballistic.multiplayer.v1";
export const OBLITERATE_NAMESPACE = "go-ballistic";
export const MATCH_AUTHORITY_TILE_ID = "match:authority";

const PEER_STALE_MS = 14_000;
const HEARTBEAT_INTERVAL_MS = 1_500;
const POSE_BROADCAST_MS = 50; // 20 Hz
const MAX_SEEN_EVENT_IDS = 1536;
const MAX_CRATER_LEDGER = 220;

const NO_FATAL_TRANSPORT_MANAGER = Object.freeze({ faultTolerance: "no-fatal" });

const PEERCOMPUTE_SCHEDULER_PROFILE = Object.freeze({
  snapshotHz: 20,
  keepaliveMs: 1500,
  snapshotsRequireAuthority: false,
  reliableEventTypes: [
    "shot-fired",
    "impact-crater",
    "building-damage",
    "player-damage",
    "player-respawn",
    "shield-update",
    "target-destroyed",
    "fuel-pickup",
    "turn-advance",
    "volley-lock",
    "volley-execute",
    "phase-change",
    "shop-ready",
    "tank-quip",
    "match-config",
    "match-reset",
    "sync-request",
    "sync-state",
    "chat-message",
    "peer-leave",
  ],
});

export const TANK_PALETTE = Object.freeze([
  "#00ff88", // Emerald
  "#00d4ff", // Cyan
  "#ffaa00", // Amber
  "#ff4081", // Magenta
  "#b388ff", // Violet
  "#eeff41", // Lime
  "#ff6e40", // Coral
  "#64ffda", // Mint
]);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function hashString32(str) {
  const s = String(str || "");
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function cloneJsonSafe(val) {
  if (val === null || val === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return null;
  }
}

export function normalizeRoomCode(raw = "BALLISTIC-1") {
  const cleaned = String(raw || "BALLISTIC-1")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return cleaned || "BALLISTIC-1";
}

export function generateRoomCode() {
  const words = ["BALLISTIC", "SCORCH", "METRO", "ORBIT", "CRATER", "NUKE", "ALPINE", "APEX", "FOUNDRY"];
  const w = words[Math.floor(Math.random() * words.length)];
  const n = Math.floor(10 + Math.random() * 89);
  return `${w}-${n}`;
}

export function parseMultiplayerUrlParams(search = "") {
  const sp = new URLSearchParams(
    search || (typeof globalThis.location === "object" ? globalThis.location.search : ""),
  );
  const rawRoom = sp.get("room");
  const rawPlanet = sp.get("planet") || sp.get("world");
  const rawMode = sp.get("mode");
  const rawFire = sp.get("firing") || sp.get("turnMode");
  const rawName = sp.get("name") || sp.get("callsign");
  const rawRelay = sp.get("relay");
  const rawBot = sp.get("bot") || sp.get("bots");
  const rawRounds = sp.get("rounds");
  return {
    roomId: rawRoom ? normalizeRoomCode(rawRoom) : null,
    planetId: rawPlanet ? String(rawPlanet).trim().toLowerCase() : null,
    mode:
      rawMode && ["pvp", "coop", "solo"].includes(rawMode.toLowerCase())
        ? rawMode.toLowerCase()
        : null,
    firingMode:
      rawFire && Object.values(FIRING_MODES).includes(rawFire.toLowerCase())
        ? rawFire.toLowerCase()
        : null,
    callsign: rawName ? String(rawName).trim().slice(0, 20) : null,
    relayUrl: rawRelay ? String(rawRelay).trim() : null,
    autoJoin: Boolean(rawRoom) || sp.get("autojoin") === "1",
    isTestMode: sp.get("e2e") === "1",
    botCount: rawBot ? clamp(Number(rawBot) || 0, 0, 5) : 0,
    totalRounds: rawRounds ? clamp(Number(rawRounds) || 5, 1, 10) : null,
  };
}

export function buildInviteUrl({ roomId, planetId, mode, firingMode } = {}) {
  if (typeof globalThis.location !== "object") {
    return `?room=${encodeURIComponent(normalizeRoomCode(roomId))}`;
  }
  const url = new URL(globalThis.location.href);
  url.searchParams.set("room", normalizeRoomCode(roomId));
  if (planetId) url.searchParams.set("planet", planetId);
  if (mode) url.searchParams.set("mode", mode);
  if (firingMode) url.searchParams.set("firing", firingMode);
  return url.toString();
}

function getPeerIdFromAddr(addr) {
  const s = String(addr || "");
  const idx = s.lastIndexOf("/p2p/");
  return idx >= 0 ? s.slice(idx + 5).split("/")[0] : "";
}

function rewriteLoopbackBootstrap(addr) {
  if (typeof addr !== "string") return "";
  let out = addr.trim();
  if (!out) return "";
  if (typeof globalThis.location === "object") {
    const host = globalThis.location.hostname || "localhost";
    const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
    if (!isLoopback) {
      const prefix = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? `/ip4/${host}` : `/dns4/${host}`;
      out = out
        .replace("/ip4/127.0.0.1", prefix)
        .replace("/ip6/::1", prefix)
        .replace("/dns4/localhost", prefix);
    }
    if (globalThis.location.protocol === "https:") {
      out = out.replace("/ws/", "/wss/");
    }
  }
  return out;
}

async function loadRelayConfig(explicitUrl = "") {
  const candidates = explicitUrl
    ? [explicitUrl, "./relay-config.json"]
    : ["./relay-config.json"];
  if (typeof globalThis.fetch === "function") {
    for (const url of candidates) {
      try {
        const ctrl = typeof AbortController === "function" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
        try {
          const resp = await globalThis.fetch(url, {
            cache: "no-store",
            ...(ctrl ? { signal: ctrl.signal } : {}),
          });
          if (resp.ok) {
            const parsed = await resp.json();
            if (parsed && typeof parsed === "object") return parsed;
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      } catch {
        // fall back cleanly
      }
    }
  }
  return {
    bootstrapPeers: [],
    pubsubType: "gossipsub",
    webrtc: {
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      preferDirect: true,
    },
  };
}

function createWsRelayClient(wsUrl, roomId, selfId, onMessage) {
  if (!wsUrl || typeof globalThis.WebSocket !== "function") return null;
  let ws = null;
  let open = false;
  let closed = false;
  const queue = [];

  try {
    ws = new globalThis.WebSocket(wsUrl);
    ws.addEventListener("open", () => {
      open = true;
      try {
        ws.send(JSON.stringify({ type: "join", roomId, peerId: selfId }));
      } catch {
        // ignore
      }
      while (queue.length > 0 && open) {
        try {
          ws.send(queue.shift());
        } catch {
          break;
        }
      }
    });
    ws.addEventListener("message", (ev) => {
      try {
        const parsed = typeof ev.data === "string" ? JSON.parse(ev.data) : null;
        if (parsed) onMessage(parsed);
      } catch {
        // ignore
      }
    });
    ws.addEventListener("close", () => {
      open = false;
    });
    ws.addEventListener("error", () => {
      open = false;
    });
  } catch {
    return null;
  }

  return {
    send(payload) {
      if (closed) return false;
      const wire = JSON.stringify(payload);
      if (open && ws && ws.readyState === 1) {
        try {
          ws.send(wire);
          return true;
        } catch {
          return false;
        }
      }
      if (queue.length < 64) queue.push(wire);
      return false;
    },
    isOpen: () => open,
    close() {
      closed = true;
      open = false;
      try {
        ws?.close?.();
      } catch {
        // ignore
      }
    },
  };
}

/**
 * Deterministic in-memory multi-peer loopback bus for automated testing.
 */
export function createInMemoryObliterateBus() {
  const rooms = new Map();
  return {
    subscribe(roomId, peerId, handler) {
      const key = normalizeRoomCode(roomId);
      if (!rooms.has(key)) rooms.set(key, new Map());
      rooms.get(key).set(peerId, handler);
      return () => {
        rooms.get(key)?.delete(peerId);
        if (rooms.get(key)?.size === 0) rooms.delete(key);
      };
    },
    publish(roomId, fromPeerId, envelope) {
      const key = normalizeRoomCode(roomId);
      const room = rooms.get(key);
      if (!room) return 0;
      let count = 0;
      for (const [pid, handler] of room.entries()) {
        if (pid === fromPeerId) continue;
        try {
          handler(cloneJsonSafe(envelope));
          count += 1;
        } catch {
          // isolate handler errors
        }
      }
      return count;
    },
    getRoomPeerIds(roomId) {
      const room = rooms.get(normalizeRoomCode(roomId));
      return room ? [...room.keys()] : [];
    },
  };
}

/**
 * Create a PeerCompute Multiplayer session controller for Obliterate 2.
 */
export function createObliterateMultiplayer({
  peerId = null,
  callsign = null,
  colorHex = null,
  enableNodeKernel = true,
  enableBroadcastChannel = true,
  testBus = null,
  onRemotePose = null,
  onShotFired = null,
  onImpactCrater = null,
  onBuildingDamage = null,
  onPlayerDamage = null,
  onPlayerRespawn = null,
  onShieldUpdate = null,
  onTargetDestroyed = null,
  onFuelPickup = null,
  onTurnAdvance = null,
  onVolleyLock = null,
  onVolleyExecute = null,
  onPhaseChange = null,
  onShopReady = null,
  onTankQuip = null,
  onMatchConfig = null,
  onMatchReset = null,
  onSyncState = null,
  onChatMessage = null,
  onPeerJoin = null,
  onPeerLeave = null,
  onStatusChange = null,
  getExportedCraters = null,
  getExportedBuildings = null,
  getExportedTargets = null,
  getExportedWind = null,
} = {}) {
  const selfId = String(
    peerId || `tank-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`,
  );
  const slotSeed = hashString32(selfId);
  let selfCallsign = String(callsign || `Pilot-${selfId.slice(-4).toUpperCase()}`).slice(0, 20);
  let selfColorHex = colorHex || TANK_PALETTE[slotSeed % TANK_PALETTE.length];

  // Official PeerCompute Core Authorities
  const localStateManager = new StateManager(null, {
    enablePersistence: false,
    disableBroadcast: true,
  });
  const reservationLedger = new ReservationLedger({
    name: `go-ballistic-reservations:${selfId}`,
    defaultLeaseMs: 25_000,
    maxKeys: 64,
  });
  const leaseBroker = new SpatialTileLeaseBroker({
    name: `go-ballistic-sectors:${selfId}`,
    ledger: reservationLedger,
    stateManager: localStateManager,
    defaultTtlMs: 25_000,
    maxTiles: 64,
  });

  let roomId = "BALLISTIC-1";
  let connected = false;
  let connectSeq = 0;
  let eventSeq = 1;
  let hardwareTier = "medium";

  // Transports
  let pcNode = null;
  let pcNet = null;
  let pcState = null;
  let pcPeerId = null;
  let pcStatus = "offline";
  let pcRelayConnected = false;
  let pcDirectPeers = 0;
  let pcRelayPeerIds = [];
  let bc = null;
  let wsClient = null;
  let testBusUnsub = null;

  // Timers
  let heartbeatTimer = null;
  let poseTimer = null;

  // Authoritative Match & Tournament State
  let authorityLease = null;
  let spawnLease = null;
  let spawnSlotIndex = slotSeed % 8;
  let matchConfig = {
    roomId: "BALLISTIC-1",
    planetId: "metro-city",
    mode: "pvp",
    firingMode: FIRING_MODES.TURN_BASED,
    worldRotation: true,
    talkingTanks: true,
    totalRounds: 5,
    roundNumber: 1,
    matchPhase: "playing",
    activeTurnPeerId: selfId,
    turnIndex: 0,
    turnDeadlineMs: Date.now() + 25_000,
    windVec: [0, 0, 0],
    seed: 20261222,
    fragLimit: 5,
    hostPeerId: selfId,
    authorityEpoch: 1,
    updatedAtMs: Date.now(),
  };

  let localPose = {
    peerId: selfId,
    callsign: selfCallsign,
    colorHex: selfColorHex,
    position: [0, 6, PLANET_RADIUS_M + 1.15],
    normal: [0, 1, 0],
    angle: 45,
    heading: 0,
    velocity: 50,
    weaponId: "baby-missile",
    hp: 100,
    maxHp: 100,
    shieldType: "none",
    shieldHp: 0,
    maxShieldHp: 0,
    parachuteOpen: false,
    alive: true,
    fuel: FUEL_START,
    cash: 3500,
    kills: 0,
    deaths: 0,
    shots: 0,
    score: 0,
    roundWins: 0,
    ready: true,
    shopReady: false,
    volleyLocked: false,
    hardwareTier,
    spawnSlotIndex,
    updatedAtMs: Date.now(),
  };

  const peers = new Map();
  const shopReadyMap = new Map();
  const volleyOrders = new Map();
  const seenEventIds = new Set();
  const seenEventQueue = [];
  const chatLog = [];
  const killFeed = [];
  let messagesSent = 0;
  let messagesReceived = 0;

  (async () => {
    try {
      const caps = await probeCapabilities();
      const tier = inferHardwareTier(caps);
      hardwareTier = String(tier?.tier || tier || "medium");
      localPose.hardwareTier = hardwareTier;
    } catch {
      hardwareTier = "medium";
    }
  })();

  function getActiveStateManager() {
    return pcState || localStateManager;
  }

  function rememberEventId(eventId) {
    if (!eventId) return true;
    if (seenEventIds.has(eventId)) return false;
    seenEventIds.add(eventId);
    seenEventQueue.push(eventId);
    if (seenEventQueue.length > MAX_SEEN_EVENT_IDS) {
      const oldest = seenEventQueue.shift();
      if (oldest) seenEventIds.delete(oldest);
    }
    return true;
  }

  function nextEventId(prefix = "evt") {
    eventSeq += 1;
    return `${prefix}:${selfId}:${eventSeq}:${Date.now().toString(36)}`;
  }

  function emitStatus() {
    if (typeof onStatusChange === "function") {
      try {
        onStatusChange(getStatus());
      } catch {
        // isolate UI errors
      }
    }
  }

  function reconcileMatchAuthority() {
    const activeIds = [selfId, ...peers.keys()].sort();
    const electedHost = activeIds[0] || selfId;
    const prevHost = matchConfig.hostPeerId;

    if (electedHost === selfId) {
      if (authorityLease && authorityLease.peerId === selfId) {
        const renewed = leaseBroker.renewTile(authorityLease, { ttlMs: 25_000 });
        if (renewed?.ok && renewed.lease) authorityLease = renewed.lease;
      } else {
        if (authorityLease && authorityLease.peerId !== selfId) {
          try {
            leaseBroker.releaseTile(authorityLease, { reason: "host-failover" });
          } catch {
            // ignore
          }
          authorityLease = null;
        }
        const acq = leaseBroker.acquireTile({
          tileId: MATCH_AUTHORITY_TILE_ID,
          peerId: selfId,
          ttlMs: 25_000,
          metadata: { roomId, role: "match-host" },
        });
        if (acq?.ok && acq.lease) authorityLease = acq.lease;
      }
    } else if (authorityLease && authorityLease.peerId === selfId) {
      try {
        leaseBroker.releaseTile(authorityLease, { reason: "yielded-authority" });
      } catch {
        // ignore
      }
      authorityLease = null;
    }

    const fence = leaseBroker.fence(MATCH_AUTHORITY_TILE_ID);
    const nextEpoch = Math.max(matchConfig.authorityEpoch || 1, fence.epoch || 1);
    const changed = prevHost !== electedHost || nextEpoch !== matchConfig.authorityEpoch;
    matchConfig = {
      ...matchConfig,
      hostPeerId: electedHost,
      authorityEpoch: nextEpoch,
    };

    try {
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "matchConfig", matchConfig);
    } catch {
      // ignore
    }

    if (changed) emitStatus();
    return matchConfig;
  }

  function claimSpawnSlot(preferredSlot = null) {
    const occupied = new Set();
    for (const p of peers.values()) {
      if (Number.isInteger(p.spawnSlotIndex)) occupied.add(p.spawnSlotIndex);
    }
    const baseSlot = Number.isInteger(preferredSlot)
      ? ((preferredSlot % 8) + 8) % 8
      : slotSeed % 8;
    let chosen = baseSlot;
    for (let offset = 0; offset < 8; offset += 1) {
      const candidate = (baseSlot + offset) % 8;
      if (!occupied.has(candidate)) {
        chosen = candidate;
        break;
      }
    }

    if (spawnLease) {
      try {
        leaseBroker.releaseTile(spawnLease, { reason: "reclaim-spawn" });
      } catch {
        // ignore
      }
      spawnLease = null;
    }

    const acq = leaseBroker.acquireTile({
      tileId: `spawn:slot-${chosen}`,
      peerId: selfId,
      ttlMs: 30_000,
      metadata: { roomId, slotIndex: chosen },
    });
    if (acq?.ok && acq.lease) spawnLease = acq.lease;
    spawnSlotIndex = chosen;
    localPose.spawnSlotIndex = chosen;
    return { slotIndex: chosen, dir: getFibonacciSpawnDirection(chosen, 8), lease: spawnLease };
  }

  function leaseImpactSector(sectorId) {
    if (!sectorId) return null;
    const fence = leaseBroker.fence(sectorId);
    if (fence.ownerPeerId === selfId) return fence;
    const acq = leaseBroker.acquireTile({
      tileId: sectorId,
      peerId: selfId,
      ttlMs: 12_000,
      metadata: { roomId, kind: "crater-sector" },
    });
    return acq?.ok ? acq.lease : fence;
  }

  function sendPacket(packet, { reliable = true } = {}) {
    if (!connected || !roomId) return false;
    const envelope = {
      schema: OBLITERATE_NET_SCHEMA,
      ...packet,
      eventId: packet.eventId || nextEventId(packet.type || "msg"),
      from: selfId,
      roomId,
      sentAtMs: Date.now(),
    };
    rememberEventId(envelope.eventId);

    let sent = false;
    if (testBus) {
      try {
        testBus.publish(roomId, selfId, envelope);
        sent = true;
      } catch {
        // ignore
      }
    }
    if (bc) {
      try {
        bc.postMessage(envelope);
        sent = true;
      } catch {
        // ignore
      }
    }
    if (wsClient) {
      try {
        if (wsClient.send(envelope)) sent = true;
      } catch {
        // ignore
      }
    }
    if (pcNet) {
      try {
        pcNet.queueEvent?.(envelope, { reliable: Boolean(reliable) });
        sent = true;
      } catch {
        // ignore
      }
    }
    if (sent) messagesSent += 1;
    return sent;
  }

  function upsertRemotePeer(fromId, incomingPose) {
    if (!fromId || fromId === selfId) return null;
    const isNew = !peers.has(fromId);
    const prev = peers.get(fromId) || {};
    const merged = {
      peerId: fromId,
      callsign: String(incomingPose.callsign || prev.callsign || `Pilot-${fromId.slice(-4).toUpperCase()}`).slice(0, 20),
      colorHex: incomingPose.colorHex || prev.colorHex || TANK_PALETTE[hashString32(fromId) % TANK_PALETTE.length],
      position: Array.isArray(incomingPose.position) && incomingPose.position.length === 3
        ? [...incomingPose.position]
        : prev.position || [0, PLANET_RADIUS_M + 1.15, 0],
      normal: Array.isArray(incomingPose.normal) && incomingPose.normal.length === 3
        ? [...incomingPose.normal]
        : prev.normal || [0, 1, 0],
      angle: Number.isFinite(incomingPose.angle) ? incomingPose.angle : (prev.angle ?? 45),
      heading: Number.isFinite(incomingPose.heading) ? incomingPose.heading : (prev.heading ?? 0),
      velocity: Number.isFinite(incomingPose.velocity) ? incomingPose.velocity : (prev.velocity ?? 50),
      weaponId: incomingPose.weaponId || prev.weaponId || "baby-missile",
      hp: Number.isFinite(incomingPose.hp) ? incomingPose.hp : (prev.hp ?? 100),
      maxHp: Number.isFinite(incomingPose.maxHp) ? incomingPose.maxHp : (prev.maxHp ?? 100),
      shieldType: incomingPose.shieldType || prev.shieldType || "none",
      shieldHp: Number.isFinite(incomingPose.shieldHp) ? incomingPose.shieldHp : (prev.shieldHp ?? 0),
      maxShieldHp: Number.isFinite(incomingPose.maxShieldHp) ? incomingPose.maxShieldHp : (prev.maxShieldHp ?? 0),
      parachuteOpen: incomingPose.parachuteOpen !== undefined ? Boolean(incomingPose.parachuteOpen) : Boolean(prev.parachuteOpen),
      alive: incomingPose.alive !== undefined ? Boolean(incomingPose.alive) : (prev.alive ?? true),
      fuel: Number.isFinite(incomingPose.fuel) ? incomingPose.fuel : (prev.fuel ?? FUEL_START),
      cash: Number.isFinite(incomingPose.cash) ? incomingPose.cash : (prev.cash ?? 3500),
      kills: Number.isFinite(incomingPose.kills) ? incomingPose.kills : (prev.kills ?? 0),
      deaths: Number.isFinite(incomingPose.deaths) ? incomingPose.deaths : (prev.deaths ?? 0),
      shots: Number.isFinite(incomingPose.shots) ? incomingPose.shots : (prev.shots ?? 0),
      score: Number.isFinite(incomingPose.score) ? incomingPose.score : (prev.score ?? 0),
      roundWins: Number.isFinite(incomingPose.roundWins) ? incomingPose.roundWins : (prev.roundWins ?? 0),
      mechanics: typeof incomingPose.mechanics === "string" ? incomingPose.mechanics.slice(0, 16) : prev.mechanics,
      ready: incomingPose.ready !== undefined ? Boolean(incomingPose.ready) : (prev.ready ?? true),
      shopReady: incomingPose.shopReady !== undefined ? Boolean(incomingPose.shopReady) : Boolean(prev.shopReady),
      volleyLocked: incomingPose.volleyLocked !== undefined ? Boolean(incomingPose.volleyLocked) : Boolean(prev.volleyLocked),
      hardwareTier: incomingPose.hardwareTier || prev.hardwareTier || "medium",
      spawnSlotIndex: Number.isInteger(incomingPose.spawnSlotIndex)
        ? incomingPose.spawnSlotIndex
        : (prev.spawnSlotIndex ?? (hashString32(fromId) % 8)),
      lastSeenMs: Date.now(),
    };
    peers.set(fromId, merged);

    if (isNew) {
      reconcileMatchAuthority();
      if (typeof onPeerJoin === "function") {
        try {
          onPeerJoin(merged);
        } catch {
          // isolate
        }
      }
      if (matchConfig.hostPeerId === selfId) {
        sendFullSyncState(fromId);
      }
      emitStatus();
    }
    return merged;
  }

  function removeRemotePeer(peerIdToRemove, reason = "left") {
    const existing = peers.get(peerIdToRemove);
    if (!existing) return false;
    peers.delete(peerIdToRemove);
    shopReadyMap.delete(peerIdToRemove);
    volleyOrders.delete(peerIdToRemove);
    reconcileMatchAuthority();
    if (typeof onPeerLeave === "function") {
      try {
        onPeerLeave({ peer: existing, reason });
      } catch {
        // isolate
      }
    }
    emitStatus();
    return true;
  }

  function sendFullSyncState(targetPeerId = null) {
    const craters = typeof getExportedCraters === "function" ? getExportedCraters() : [];
    const buildings = typeof getExportedBuildings === "function" ? getExportedBuildings() : [];
    const targets = typeof getExportedTargets === "function" ? getExportedTargets() : [];
    const wind = typeof getExportedWind === "function" ? getExportedWind() : matchConfig.windVec;
    const boundedCraters = Array.isArray(craters) ? craters.slice(-MAX_CRATER_LEDGER) : [];

    matchConfig = { ...matchConfig, windVec: Array.isArray(wind) ? [...wind] : [0, 0, 0] };
    try {
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "craters", boundedCraters);
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "buildings", buildings);
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "matchConfig", matchConfig);
    } catch {
      // ignore
    }

    sendPacket(
      {
        type: "sync-state",
        targetPeerId,
        matchConfig,
        craters: boundedCraters,
        buildings,
        targets,
        windVec: matchConfig.windVec,
        senderPose: localPose,
      },
      { reliable: true },
    );
  }

  function handleIncomingPacket(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.roomId && normalizeRoomCode(msg.roomId) !== roomId) return;
    const fromId = String(msg.from || msg.peerId || "");
    if (!fromId || fromId === selfId) return;
    if (msg.eventId && !rememberEventId(msg.eventId)) return;

    messagesReceived += 1;
    const type = msg.type;

    if (type === "pose" || type === "heartbeat") {
      const peer = upsertRemotePeer(fromId, msg.pose || msg);
      if (peer && typeof onRemotePose === "function") onRemotePose(peer);
      return;
    }

    if (type === "sync-request") {
      // The newcomer may win the host election with an empty world. Whoever
      // was hosting before it arrived still has the state it needs.
      const wasHost = matchConfig.hostPeerId === selfId;
      upsertRemotePeer(fromId, msg.pose || {});
      if (wasHost || matchConfig.hostPeerId === selfId) {
        sendFullSyncState(fromId);
      } else {
        sendPacket({ type: "pose", pose: localPose }, { reliable: false });
      }
      return;
    }

    if (type === "sync-state") {
      if (msg.targetPeerId && msg.targetPeerId !== selfId) return;
      if (msg.senderPose) upsertRemotePeer(fromId, msg.senderPose);
      if (msg.matchConfig && typeof msg.matchConfig === "object") {
        const incomingEpoch = Number(msg.matchConfig.authorityEpoch) || 1;
        if (incomingEpoch >= (matchConfig.authorityEpoch || 1)) {
          matchConfig = { ...matchConfig, ...msg.matchConfig, roomId };
        }
      }
      if (typeof onSyncState === "function") {
        onSyncState({
          matchConfig,
          craters: Array.isArray(msg.craters) ? msg.craters : [],
          buildings: Array.isArray(msg.buildings) ? msg.buildings : [],
          targets: Array.isArray(msg.targets) ? msg.targets : [],
          windVec: Array.isArray(msg.windVec) ? msg.windVec : matchConfig.windVec,
          fromPeerId: fromId,
        });
      }
      emitStatus();
      return;
    }

    if (type === "shot-fired") {
      if (msg.shooterPose) upsertRemotePeer(fromId, msg.shooterPose);
      if (typeof onShotFired === "function") onShotFired({ ...msg, fromPeerId: fromId });
      return;
    }

    if (type === "impact-crater") {
      if (msg.crater?.sectorId) leaseImpactSector(msg.crater.sectorId);
      if (typeof onImpactCrater === "function") onImpactCrater({ ...msg, fromPeerId: fromId });
      return;
    }

    if (type === "building-damage") {
      if (typeof onBuildingDamage === "function") onBuildingDamage({ ...msg, fromPeerId: fromId });
      return;
    }

    if (type === "shield-update") {
      upsertRemotePeer(fromId, {
        shieldType: msg.shieldType,
        shieldHp: msg.shieldHp,
        maxShieldHp: msg.maxShieldHp,
      });
      if (typeof onShieldUpdate === "function") onShieldUpdate({ ...msg, fromPeerId: fromId });
      emitStatus();
      return;
    }

    if (type === "player-damage") {
      if (msg.lethal) {
        pushKillFeed({
          attackerId: msg.attackerId,
          attackerName: msg.attackerName || resolveCallsign(msg.attackerId),
          victimId: msg.victimId,
          victimName: msg.victimName || resolveCallsign(msg.victimId),
          weaponId: msg.weaponId || "missile",
          suicide: Boolean(msg.suicide),
          atMs: Date.now(),
        });
      }
      if (typeof onPlayerDamage === "function") onPlayerDamage({ ...msg, fromPeerId: fromId });
      emitStatus();
      return;
    }

    if (type === "player-respawn") {
      upsertRemotePeer(fromId, {
        position: msg.position,
        normal: msg.normal,
        hp: msg.hp ?? 100,
        fuel: msg.fuel ?? FUEL_START,
        alive: true,
        spawnSlotIndex: msg.spawnSlotIndex,
      });
      if (typeof onPlayerRespawn === "function") onPlayerRespawn({ ...msg, fromPeerId: fromId });
      return;
    }

    if (type === "target-destroyed") {
      if (typeof onTargetDestroyed === "function") onTargetDestroyed({ ...msg, fromPeerId: fromId });
      return;
    }

    if (type === "fuel-pickup") {
      if (typeof onFuelPickup === "function") onFuelPickup({ ...msg, fromPeerId: fromId });
      return;
    }

    if (type === "turn-advance") {
      matchConfig = {
        ...matchConfig,
        activeTurnPeerId: msg.activeTurnPeerId || matchConfig.activeTurnPeerId,
        turnIndex: Number.isFinite(msg.turnIndex) ? msg.turnIndex : matchConfig.turnIndex,
        turnDeadlineMs: Number(msg.turnDeadlineMs) || (Date.now() + 25_000),
        windVec: Array.isArray(msg.windVec) ? [...msg.windVec] : matchConfig.windVec,
      };
      if (typeof onTurnAdvance === "function") onTurnAdvance({ ...msg, fromPeerId: fromId });
      emitStatus();
      return;
    }

    if (type === "volley-lock") {
      volleyOrders.set(fromId, msg.order);
      upsertRemotePeer(fromId, { volleyLocked: true });
      if (typeof onVolleyLock === "function") onVolleyLock({ peerId: fromId, order: msg.order });
      emitStatus();
      return;
    }

    if (type === "volley-execute") {
      volleyOrders.clear();
      localPose.volleyLocked = false;
      for (const p of peers.values()) p.volleyLocked = false;
      if (typeof onVolleyExecute === "function") {
        onVolleyExecute({ orders: Array.isArray(msg.orders) ? msg.orders : [], windVec: msg.windVec });
      }
      emitStatus();
      return;
    }

    if (type === "phase-change") {
      shopReadyMap.clear();
      volleyOrders.clear();
      matchConfig = {
        ...matchConfig,
        matchPhase: msg.phase || matchConfig.matchPhase,
        planetId: msg.planetId || matchConfig.planetId,
        mode: msg.mode || matchConfig.mode,
        firingMode: msg.firingMode || matchConfig.firingMode,
        roundNumber: Number(msg.roundNumber) || matchConfig.roundNumber,
        totalRounds: Number(msg.totalRounds) || matchConfig.totalRounds,
        seed: Number(msg.seed) || matchConfig.seed,
        windVec: Array.isArray(msg.windVec) ? [...msg.windVec] : matchConfig.windVec,
        activeTurnPeerId: msg.activeTurnPeerId || matchConfig.activeTurnPeerId,
        updatedAtMs: Date.now(),
      };
      if (typeof onPhaseChange === "function") onPhaseChange(matchConfig);
      emitStatus();
      return;
    }

    if (type === "shop-ready") {
      shopReadyMap.set(fromId, Boolean(msg.ready));
      upsertRemotePeer(fromId, { shopReady: Boolean(msg.ready) });
      if (typeof onShopReady === "function") onShopReady({ peerId: fromId, ready: Boolean(msg.ready) });
      emitStatus();
      return;
    }

    if (type === "tank-quip") {
      if (typeof onTankQuip === "function") {
        onTankQuip({
          peerId: msg.peerId || fromId,
          callsign: msg.callsign || resolveCallsign(fromId),
          text: String(msg.text || "").slice(0, 80),
          kind: msg.kind || "fire",
        });
      }
      return;
    }

    if (type === "match-config") {
      const incomingEpoch = Number(msg.authorityEpoch) || 1;
      if (incomingEpoch >= (matchConfig.authorityEpoch || 1)) {
        matchConfig = {
          ...matchConfig,
          planetId: msg.planetId || matchConfig.planetId,
          mode: msg.mode || matchConfig.mode,
          firingMode: msg.firingMode || matchConfig.firingMode,
          worldRotation: msg.worldRotation !== undefined ? Boolean(msg.worldRotation) : matchConfig.worldRotation,
          talkingTanks: msg.talkingTanks !== undefined ? Boolean(msg.talkingTanks) : matchConfig.talkingTanks,
          totalRounds: Number(msg.totalRounds) || matchConfig.totalRounds,
          seed: Number(msg.seed) || matchConfig.seed,
          fragLimit: Number(msg.fragLimit) || matchConfig.fragLimit,
          authorityEpoch: incomingEpoch,
          updatedAtMs: Date.now(),
        };
        if (typeof onMatchConfig === "function") onMatchConfig(matchConfig);
        emitStatus();
      }
      return;
    }

    if (type === "match-reset") {
      matchConfig = {
        ...matchConfig,
        planetId: msg.planetId || matchConfig.planetId,
        mode: msg.mode || matchConfig.mode,
        firingMode: msg.firingMode || matchConfig.firingMode,
        seed: Number(msg.seed) || matchConfig.seed,
        windVec: Array.isArray(msg.windVec) ? [...msg.windVec] : matchConfig.windVec,
        roundNumber: Number(msg.roundNumber) || (matchConfig.roundNumber + 1),
        activeTurnPeerId: msg.activeTurnPeerId || matchConfig.activeTurnPeerId,
        updatedAtMs: Date.now(),
      };
      if (typeof onMatchReset === "function") onMatchReset(matchConfig);
      emitStatus();
      return;
    }

    if (type === "chat-message") {
      const entry = {
        id: msg.eventId,
        peerId: fromId,
        callsign: String(msg.callsign || resolveCallsign(fromId)).slice(0, 20),
        text: String(msg.text || "").slice(0, 140),
        sentAtMs: msg.sentAtMs || Date.now(),
      };
      if (entry.text) {
        chatLog.push(entry);
        if (chatLog.length > 36) chatLog.shift();
        if (typeof onChatMessage === "function") onChatMessage(entry);
        emitStatus();
      }
      return;
    }

    if (type === "peer-leave") {
      removeRemotePeer(fromId, "graceful-leave");
    }
  }

  function resolveCallsign(pid) {
    if (!pid) return "Unknown";
    if (pid === selfId) return localPose.callsign;
    return peers.get(pid)?.callsign || `Pilot-${String(pid).slice(-4).toUpperCase()}`;
  }

  function pushKillFeed(entry) {
    killFeed.unshift(entry);
    if (killFeed.length > 8) killFeed.pop();
  }

  function pruneStalePeers() {
    const now = Date.now();
    leaseBroker.expireLeases(now);
    for (const [pid, peer] of [...peers.entries()]) {
      if (now - (peer.lastSeenMs || 0) > PEER_STALE_MS) {
        removeRemotePeer(pid, "timeout");
      }
    }
    reconcileMatchAuthority();
  }

  async function initPeerComputeKernel(targetRoom, relayConfigUrl, myToken) {
    if (!enableNodeKernel || typeof NodeKernel !== "function") {
      pcStatus = "local-only";
      emitStatus();
      return;
    }
    pcStatus = "connecting";
    emitStatus();

    try {
      const cfg = await loadRelayConfig(relayConfigUrl);
      const bootstrapPeers = (cfg.bootstrapPeers || [])
        .map(rewriteLoopbackBootstrap)
        .filter(Boolean);
      pcRelayPeerIds = bootstrapPeers.map(getPeerIdFromAddr).filter(Boolean);

      const node = new NodeKernel({
        bootstrapPeers,
        enablePersistence: false,
        gameId: OBLITERATE_GAME_ID,
        roomId: targetRoom,
        transportManager: NO_FATAL_TRANSPORT_MANAGER,
        ...(cfg.pubsubType ? { pubsubType: cfg.pubsubType } : {}),
        ...(cfg.gossipsub ? { gossipsub: cfg.gossipsub } : {}),
        ...(cfg.webrtc ? { webrtc: cfg.webrtc } : {}),
      });

      await node.initialize();
      if (myToken !== connectSeq) {
        await node.stop?.().catch(() => {});
        return;
      }
      await node.start();
      if (myToken !== connectSeq) {
        await node.stop?.().catch(() => {});
        return;
      }

      pcNode = node;
      pcNet = node.getNetworkManager?.() || null;
      pcState = node.getStateManager?.() || null;
      pcPeerId = node.getStatus?.()?.network?.peerId || null;

      const libp2p = pcNet?.getLibp2pNode?.() || null;
      if (libp2p && typeof libp2p.addEventListener === "function") {
        libp2p.addEventListener("connection:open", (evt) => {
          const remote = evt.detail?.remotePeer?.toString?.() || "";
          if (!remote) return;
          if (pcRelayPeerIds.includes(remote)) pcRelayConnected = true;
          else pcDirectPeers += 1;
          sendPacket({ type: "sync-request", pose: localPose }, { reliable: true });
          emitStatus();
        });
        libp2p.addEventListener("connection:close", (evt) => {
          const remote = evt.detail?.remotePeer?.toString?.() || "";
          if (!remote) return;
          if (pcRelayPeerIds.includes(remote)) pcRelayConnected = false;
          else pcDirectPeers = Math.max(0, pcDirectPeers - 1);
          emitStatus();
        });
      }

      pcNet?.configureScheduler?.(PEERCOMPUTE_SCHEDULER_PROFILE);
      pcNet?.registerStateProvider?.(() => ({
        schema: OBLITERATE_NET_SCHEMA,
        type: "pose",
        from: selfId,
        roomId: targetRoom,
        pose: localPose,
      }));
      pcNet?.addSnapshotHandler?.((_peerId, message) => {
        const payload = message?.payload || message;
        if (payload && typeof payload === "object") handleIncomingPacket(payload);
      });
      pcNet?.addEventHandler?.((_peerId, message) => {
        const payload = message?.payload || message;
        if (payload && typeof payload === "object") handleIncomingPacket(payload);
      });

      pcState?.observeNamespace?.(OBLITERATE_NAMESPACE, (value, key) => {
        if (key === "matchConfig" && value && typeof value === "object") {
          const incomingEpoch = Number(value.authorityEpoch) || 1;
          if (incomingEpoch > (matchConfig.authorityEpoch || 1)) {
            matchConfig = { ...matchConfig, ...value, roomId: targetRoom };
            if (typeof onMatchConfig === "function") onMatchConfig(matchConfig);
            emitStatus();
          }
        } else if (key === "craters" && Array.isArray(value) && value.length > 0) {
          if (typeof onSyncState === "function") {
            onSyncState({ matchConfig, craters: value, buildings: [], targets: [], fromPeerId: "yjs-crdt" });
          }
        }
      });

      pcStatus = "connected";
      sendPacket({ type: "sync-request", pose: localPose }, { reliable: true });
      emitStatus();
    } catch {
      pcStatus = "fallback";
      emitStatus();
    }
  }

  async function connect({
    roomId: targetRoom = "SCORCH-1",
    planetId = "metro-city",
    mode = "pvp",
    firingMode = FIRING_MODES.TURN_BASED,
    totalRounds = 5,
    worldRotation = true,
    talkingTanks = true,
    seed = null,
    callsign: nextCallsign = null,
    colorHex: nextColor = null,
    relayUrl = "",
    relayConfigUrl = "",
  } = {}) {
    await disconnect();
    connectSeq += 1;
    const myToken = connectSeq;

    roomId = normalizeRoomCode(targetRoom);
    if (nextCallsign) {
      selfCallsign = String(nextCallsign).trim().slice(0, 20) || selfCallsign;
      localPose.callsign = selfCallsign;
    }
    if (nextColor) {
      selfColorHex = nextColor;
      localPose.colorHex = selfColorHex;
    }

    matchConfig = {
      roomId,
      planetId: planetId || "metro-city",
      mode: mode || "pvp",
      firingMode: firingMode || FIRING_MODES.TURN_BASED,
      worldRotation: Boolean(worldRotation),
      talkingTanks: Boolean(talkingTanks),
      totalRounds: clamp(Number(totalRounds) || 5, 1, 10),
      roundNumber: 1,
      matchPhase: "playing",
      activeTurnPeerId: selfId,
      turnIndex: 0,
      turnDeadlineMs: Date.now() + 25_000,
      windVec: [0, 0, 0],
      seed: Number(seed) || hashString32(`${roomId}:${planetId}`),
      fragLimit: 5,
      hostPeerId: selfId,
      authorityEpoch: 1,
      updatedAtMs: Date.now(),
    };

    connected = true;
    const spawn = claimSpawnSlot();
    reconcileMatchAuthority();

    if (testBus && typeof testBus.subscribe === "function") {
      testBusUnsub = testBus.subscribe(roomId, selfId, handleIncomingPacket);
    }
    if (enableBroadcastChannel && typeof globalThis.BroadcastChannel === "function") {
      try {
        bc = new globalThis.BroadcastChannel(`go-ballistic:${roomId}`);
        bc.onmessage = (ev) => {
          if (ev?.data) handleIncomingPacket(ev.data);
        };
      } catch {
        bc = null;
      }
    }
    if (relayUrl) {
      wsClient = createWsRelayClient(relayUrl, roomId, selfId, handleIncomingPacket);
    }

    heartbeatTimer = setInterval(() => {
      pruneStalePeers();
      sendPacket({ type: "heartbeat", pose: localPose }, { reliable: false });
    }, HEARTBEAT_INTERVAL_MS);

    poseTimer = setInterval(() => {
      if (connected) {
        sendPacket({ type: "pose", pose: localPose }, { reliable: false });
      }
    }, POSE_BROADCAST_MS);

    sendPacket({ type: "sync-request", pose: localPose }, { reliable: true });

    if (enableNodeKernel) {
      initPeerComputeKernel(roomId, relayConfigUrl, myToken).catch(() => {});
    } else {
      pcStatus = testBus ? "test-bus" : "broadcast-channel";
    }

    emitStatus();
    return {
      peerId: selfId,
      roomId,
      spawnSlotIndex: spawn.slotIndex,
      spawnDir: spawn.dir,
      matchConfig,
    };
  }

  async function disconnect() {
    if (connected) {
      sendPacket({ type: "peer-leave", peerId: selfId }, { reliable: true });
    }
    connected = false;
    connectSeq += 1;
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (poseTimer) { clearInterval(poseTimer); poseTimer = null; }
    if (testBusUnsub) { try { testBusUnsub(); } catch { /* ignore */ } testBusUnsub = null; }
    if (bc) { try { bc.close(); } catch { /* ignore */ } bc = null; }
    if (wsClient) { wsClient.close(); wsClient = null; }
    if (authorityLease) {
      try { leaseBroker.releaseTile(authorityLease, { reason: "disconnect" }); } catch { /* ignore */ }
      authorityLease = null;
    }
    if (spawnLease) {
      try { leaseBroker.releaseTile(spawnLease, { reason: "disconnect" }); } catch { /* ignore */ }
      spawnLease = null;
    }
    const nodeToStop = pcNode;
    pcNode = null; pcNet = null; pcState = null; pcPeerId = null;
    pcStatus = "offline"; pcRelayConnected = false; pcDirectPeers = 0;
    peers.clear();
    shopReadyMap.clear();
    volleyOrders.clear();

    if (nodeToStop && typeof nodeToStop.stop === "function") {
      try { await nodeToStop.stop(); } catch { /* ignore */ }
    }
    emitStatus();
  }

  function updateLocalPose(partial) {
    if (!partial || typeof partial !== "object") return;
    localPose = { ...localPose, ...partial, peerId: selfId, updatedAtMs: Date.now() };
  }

  function broadcastShot({
    projectileId,
    weaponId,
    origin,
    direction,
    angleDeg,
    headingDeg,
    velocityPct,
    homing = false,
  }) {
    return sendPacket(
      {
        type: "shot-fired",
        projectileId,
        shooterId: selfId,
        weaponId,
        origin: [...origin],
        direction: [...direction],
        angleDeg,
        headingDeg,
        velocityPct,
        homing: Boolean(homing),
        shooterPose: localPose,
      },
      { reliable: true },
    );
  }

  function broadcastImpactCrater({ crater, destroyedTargets = [], collapsedBuildings = [], weaponId, position }) {
    if (crater?.sectorId) leaseImpactSector(crater.sectorId);
    return sendPacket(
      {
        type: "impact-crater",
        shooterId: selfId,
        weaponId,
        position: Array.isArray(position) ? [...position] : null,
        destroyedTargets,
        collapsedBuildings,
        crater: cloneJsonSafe(crater),
      },
      { reliable: true },
    );
  }

  function broadcastBuildingDamage(collapsedBuildings = []) {
    if (!Array.isArray(collapsedBuildings) || collapsedBuildings.length === 0) return false;
    return sendPacket({ type: "building-damage", collapsedBuildings }, { reliable: true });
  }

  function broadcastShieldUpdate({ shieldType, shieldHp, maxShieldHp }) {
    updateLocalPose({ shieldType, shieldHp, maxShieldHp });
    return sendPacket(
      { type: "shield-update", peerId: selfId, shieldType, shieldHp, maxShieldHp },
      { reliable: true },
    );
  }

  function broadcastPlayerDamage({
    victimId,
    attackerId = selfId,
    damage,
    weaponId = "missile",
    newHp,
    lethal = false,
    suicide = false,
    knockback = [0, 0, 0],
  }) {
    if (lethal) {
      pushKillFeed({
        attackerId,
        attackerName: resolveCallsign(attackerId),
        victimId,
        victimName: resolveCallsign(victimId),
        weaponId,
        suicide: Boolean(suicide),
        atMs: Date.now(),
      });
      emitStatus();
    }
    return sendPacket(
      {
        type: "player-damage",
        victimId,
        victimName: resolveCallsign(victimId),
        attackerId,
        attackerName: resolveCallsign(attackerId),
        damage,
        weaponId,
        newHp,
        lethal: Boolean(lethal),
        suicide: Boolean(suicide),
        knockback: [...knockback],
      },
      { reliable: true },
    );
  }

  function broadcastRespawn({ position, normal, hp = 100, fuel = FUEL_START, slotIndex = spawnSlotIndex }) {
    updateLocalPose({ position, normal, hp, fuel, alive: true, spawnSlotIndex: slotIndex });
    return sendPacket(
      {
        type: "player-respawn",
        peerId: selfId,
        position: [...position],
        normal: [...normal],
        hp,
        fuel,
        spawnSlotIndex: slotIndex,
      },
      { reliable: true },
    );
  }

  function broadcastTargetDestroyed({ targetId, shooterId = selfId }) {
    return sendPacket({ type: "target-destroyed", targetId, shooterId }, { reliable: true });
  }

  function broadcastFuelPickup({ podId, playerId = selfId, fuelAmount = 140 }) {
    return sendPacket({ type: "fuel-pickup", podId, playerId, fuelAmount }, { reliable: true });
  }

  function broadcastTurnAdvance({ activeTurnPeerId, turnIndex, windVec, turnDurationMs = 25_000 }) {
    const turnDeadlineMs = Date.now() + turnDurationMs;
    matchConfig = {
      ...matchConfig,
      activeTurnPeerId,
      turnIndex,
      turnDeadlineMs,
      windVec: Array.isArray(windVec) ? [...windVec] : matchConfig.windVec,
    };
    sendPacket(
      { type: "turn-advance", activeTurnPeerId, turnIndex, turnDeadlineMs, windVec: matchConfig.windVec },
      { reliable: true },
    );
    emitStatus();
    return matchConfig;
  }

  function broadcastVolleyLock(order) {
    localPose.volleyLocked = true;
    volleyOrders.set(selfId, order);
    sendPacket({ type: "volley-lock", order }, { reliable: true });
    emitStatus();
  }

  function broadcastVolleyExecute(orders = [], windVec = matchConfig.windVec) {
    volleyOrders.clear();
    localPose.volleyLocked = false;
    for (const p of peers.values()) p.volleyLocked = false;
    sendPacket({ type: "volley-execute", orders, windVec }, { reliable: true });
    emitStatus();
  }

  function broadcastPhaseChange(next = {}) {
    shopReadyMap.clear();
    volleyOrders.clear();
    matchConfig = {
      ...matchConfig,
      ...next,
      roomId,
      authorityEpoch: (matchConfig.authorityEpoch || 1) + 1,
      updatedAtMs: Date.now(),
    };
    try {
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "matchConfig", matchConfig);
    } catch {
      // ignore
    }
    sendPacket({ type: "phase-change", phase: matchConfig.matchPhase, ...matchConfig }, { reliable: true });
    emitStatus();
    return matchConfig;
  }

  function broadcastShopReady(ready = true) {
    localPose.shopReady = Boolean(ready);
    shopReadyMap.set(selfId, Boolean(ready));
    sendPacket({ type: "shop-ready", peerId: selfId, ready: Boolean(ready) }, { reliable: true });
    emitStatus();
  }

  function broadcastTankQuip({ peerId: who = selfId, callsign: cs = localPose.callsign, text, kind = "fire" }) {
    if (!text) return false;
    return sendPacket(
      { type: "tank-quip", peerId: who, callsign: cs, text: String(text).slice(0, 80), kind },
      { reliable: false },
    );
  }

  function broadcastMatchConfig(partialConfig = {}) {
    matchConfig = {
      ...matchConfig,
      ...partialConfig,
      roomId,
      authorityEpoch: (matchConfig.authorityEpoch || 1) + 1,
      updatedAtMs: Date.now(),
    };
    try {
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "matchConfig", matchConfig);
    } catch {
      // ignore
    }
    sendPacket({ type: "match-config", ...matchConfig }, { reliable: true });
    emitStatus();
    return matchConfig;
  }

  function broadcastMatchReset({
    planetId = matchConfig.planetId,
    mode = matchConfig.mode,
    firingMode = matchConfig.firingMode,
    windVec = matchConfig.windVec,
    activeTurnPeerId = selfId,
    roundNumber = (matchConfig.roundNumber || 1) + 1,
    seed = Date.now(),
  } = {}) {
    matchConfig = {
      ...matchConfig,
      planetId,
      mode,
      firingMode,
      windVec: Array.isArray(windVec) ? [...windVec] : [0, 0, 0],
      activeTurnPeerId,
      seed: (Number(seed) >>> 0) || Date.now(),
      roundNumber,
      authorityEpoch: (matchConfig.authorityEpoch || 1) + 1,
      updatedAtMs: Date.now(),
    };
    try {
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "matchConfig", matchConfig);
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "craters", []);
      getActiveStateManager().writeScoped(OBLITERATE_NAMESPACE, "buildings", []);
    } catch {
      // ignore
    }
    sendPacket({ type: "match-reset", ...matchConfig }, { reliable: true });
    emitStatus();
    return matchConfig;
  }

  function sendChatMessage(text) {
    const trimmed = String(text || "").trim().slice(0, 140);
    if (!trimmed) return false;
    const entry = {
      id: nextEventId("chat"),
      peerId: selfId,
      callsign: localPose.callsign,
      text: trimmed,
      sentAtMs: Date.now(),
    };
    chatLog.push(entry);
    if (chatLog.length > 36) chatLog.shift();
    if (typeof onChatMessage === "function") onChatMessage(entry);
    sendPacket(
      { type: "chat-message", eventId: entry.id, callsign: localPose.callsign, text: trimmed },
      { reliable: true },
    );
    emitStatus();
    return true;
  }

  function getRoster() {
    const list = [{ ...localPose, isLocal: true, isHost: matchConfig.hostPeerId === selfId }];
    for (const p of peers.values()) {
      list.push({ ...p, isLocal: false, isHost: matchConfig.hostPeerId === p.peerId });
    }
    return list.sort((a, b) => (b.score - a.score) || (b.kills - a.kills) || a.peerId.localeCompare(b.peerId));
  }

  function getTransportLabel() {
    if (!connected) return "offline";
    if (testBus) return "peercompute-loopback";
    if (pcDirectPeers > 0) return "peercompute-webrtc";
    if (pcRelayConnected) return "peercompute-relay+bc";
    if (wsClient?.isOpen?.()) return "ws-relay+bc";
    if (pcStatus === "connected") return "peercompute+bc";
    if (pcStatus === "connecting") return "connecting+bc";
    if (bc) return "broadcast-channel";
    return "local-solo";
  }

  function getStatus() {
    const authorityFence = leaseBroker.fence(MATCH_AUTHORITY_TILE_ID);
    const shopReadyCount =
      (localPose.shopReady ? 1 : 0) +
      [...peers.values()].filter((p) => p.shopReady).length;
    return {
      schema: OBLITERATE_NET_SCHEMA,
      connected,
      peerId: selfId,
      libp2pPeerId: pcPeerId,
      roomId,
      callsign: localPose.callsign,
      colorHex: localPose.colorHex,
      isHost: matchConfig.hostPeerId === selfId,
      hostPeerId: matchConfig.hostPeerId,
      authorityEpoch: Math.max(matchConfig.authorityEpoch || 1, authorityFence.epoch || 1),
      spawnSlotIndex,
      remotePeerCount: peers.size,
      totalPlayers: peers.size + 1,
      shopReadyCount,
      volleyOrderCount: volleyOrders.size,
      transport: getTransportLabel(),
      pcStatus,
      pcRelayConnected,
      pcDirectPeers,
      hardwareTier,
      messagesSent,
      messagesReceived,
      matchConfig: { ...matchConfig },
      roster: getRoster(),
      killFeed: [...killFeed],
      chatLog: [...chatLog],
    };
  }

  return {
    selfId,
    connect,
    disconnect,
    updateLocalPose,
    claimSpawnSlot,
    leaseImpactSector,
    reconcileMatchAuthority,
    broadcastShot,
    broadcastImpactCrater,
    broadcastBuildingDamage,
    broadcastShieldUpdate,
    broadcastPlayerDamage,
    broadcastRespawn,
    broadcastTargetDestroyed,
    broadcastFuelPickup,
    broadcastTurnAdvance,
    broadcastVolleyLock,
    broadcastVolleyExecute,
    broadcastPhaseChange,
    broadcastShopReady,
    broadcastTankQuip,
    broadcastMatchConfig,
    broadcastMatchReset,
    sendChatMessage,
    sendFullSyncState,
    getRemotePeers: () => [...peers.values()],
    getLocalPose: () => ({ ...localPose }),
    getRemotePeer: (id) => peers.get(id) || null,
    getVolleyOrders: () => new Map(volleyOrders),
    getRoster,
    getMatchConfig: () => ({ ...matchConfig }),
    getStatus,
    getLeaseBroker: () => leaseBroker,
    getStateManager: () => getActiveStateManager(),
    flushPoseNow: () => sendPacket({ type: "pose", pose: localPose }, { reliable: false }),
    pruneStalePeers,
  };
}
