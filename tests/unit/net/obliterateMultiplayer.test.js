import { describe, it, expect, afterEach } from "vitest";
import {
  createInMemoryObliterateBus,
  createObliterateMultiplayer,
} from "../../../src/net/ObliterateMultiplayer.js";
import {
  PLANET_RADIUS_M,
  createUlgPlanetaryEngine,
} from "../../../src/engine/ulgPlanetaryPhysics.js";
import { FIRING_MODES } from "../../../src/engine/scorchedArsenal.js";
import { WEAPON_CATALOG } from "../../../src/engine/ulgMaterialCatalog.js";

describe("PeerCompute Multiplayer Session, Multi-World Buildings, Turns & Shop Sync", () => {
  const activeSessions = [];

  afterEach(async () => {
    while (activeSessions.length > 0) {
      const s = activeSessions.pop();
      await s.disconnect();
    }
  });

  it("synchronizes shots, craters, building collapses, shields, turns, talking-tank quips, and late-join city replay", async () => {
    const bus = createInMemoryObliterateBus();

    const engineA = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 777 });
    const engineB = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 777 });
    const engineC = createUlgPlanetaryEngine({ planetId: "metro-city", mode: "pvp", seed: 777 });

    const shotsSeenByB = [];
    const turnsSeenByB = [];
    const quipsSeenByB = [];
    const phaseSeenByB = [];

    const peerA = createObliterateMultiplayer({
      peerId: "peer-a",
      callsign: "Alpha",
      enableNodeKernel: false,
      enableBroadcastChannel: false,
      testBus: bus,
      getExportedCraters: () => engineA.exportCraterLedger(),
      getExportedBuildings: () => engineA.exportBuildingStates(),
      getExportedTargets: () => engineA.getTargets(),
      getExportedWind: () => engineA.getWind(),
    });
    const peerB = createObliterateMultiplayer({
      peerId: "peer-b",
      callsign: "Bravo",
      enableNodeKernel: false,
      enableBroadcastChannel: false,
      testBus: bus,
      getExportedCraters: () => engineB.exportCraterLedger(),
      getExportedBuildings: () => engineB.exportBuildingStates(),
      getExportedTargets: () => engineB.getTargets(),
      onShotFired: (msg) => {
        shotsSeenByB.push(msg);
        engineB.spawnProjectile({
          id: msg.projectileId,
          shooterId: msg.shooterId,
          weaponId: msg.weaponId,
          origin: msg.origin,
          direction: msg.direction,
          angleDeg: msg.angleDeg,
          headingDeg: msg.headingDeg,
          velocityPct: msg.velocityPct,
        });
      },
      onImpactCrater: (msg) => {
        if (msg.crater) engineB.applyCraterStamp(msg.crater);
        if (Array.isArray(msg.collapsedBuildings)) engineB.applyBuildingStateList(msg.collapsedBuildings);
      },
      onTurnAdvance: (msg) => turnsSeenByB.push(msg),
      onTankQuip: (q) => quipsSeenByB.push(q),
      onPhaseChange: (cfg) => phaseSeenByB.push(cfg),
    });

    activeSessions.push(peerA, peerB);

    const connA = await peerA.connect({
      roomId: "SCORCH-42",
      planetId: "metro-city",
      mode: "pvp",
      firingMode: FIRING_MODES.TURN_BASED,
    });
    await peerB.connect({
      roomId: "SCORCH-42",
      planetId: "metro-city",
      mode: "pvp",
      firingMode: FIRING_MODES.TURN_BASED,
    });

    peerA.flushPoseNow();
    peerB.flushPoseNow();

    expect(peerA.getStatus().totalPlayers).toBe(2);
    expect(peerB.getStatus().hostPeerId).toBe("peer-a");

    // Non-overlapping spawn slot claim via PeerCompute SpatialTileLeaseBroker
    const slotB = peerB.claimSpawnSlot(connA.spawnSlotIndex);
    expect(slotB.slotIndex).not.toBe(connA.spawnSlotIndex);

    // Peer A raises Mag Deflector shield, talks trash, fires a Nuke at building 0
    peerA.broadcastShieldUpdate({ shieldType: "mag", shieldHp: 110, maxShieldHp: 110 });
    peerA.broadcastTankQuip({ text: "Watch your skyline!", kind: "fire" });
    expect(peerB.getRemotePeer("peer-a").shieldType).toBe("mag");
    expect(quipsSeenByB).toHaveLength(1);

    const bldg0 = engineA.getBuildings()[0];
    const bldgPos = [
      bldg0.dir[0] * (bldg0.baseRadius + 2),
      bldg0.dir[1] * (bldg0.baseRadius + 2),
      bldg0.dir[2] * (bldg0.baseRadius + 2),
    ];
    const origin = [0, 0, PLANET_RADIUS_M + 1.5];
    const dir = [0.2, 0.5, 0.8];
    const projA = engineA.spawnProjectile({
      shooterId: peerA.selfId,
      weaponId: "nuke",
      origin,
      direction: dir,
      angleDeg: 55,
      headingDeg: 15,
      velocityPct: 40,
    });
    peerA.broadcastShot({
      projectileId: projA.id,
      weaponId: "nuke",
      origin,
      direction: dir,
      angleDeg: 55,
      headingDeg: 15,
      velocityPct: 40,
    });
    expect(shotsSeenByB).toHaveLength(1);

    // Impact carves crater & collapses skyscraper floors -> synced to Peer B!
    const stampA = engineA.applyCraterStamp({
      id: "crater-city-1",
      dir: bldg0.dir,
      worldPos: bldgPos,
      weaponId: "nuke",
      shooterId: peerA.selfId,
    });
    const collapsed = engineA.damageBuildingsAt(bldgPos, WEAPON_CATALOG.nuke);
    peerA.broadcastImpactCrater({
      crater: stampA,
      collapsedBuildings: collapsed,
      weaponId: "nuke",
      position: bldgPos,
    });
    // Idempotent duplicate check
    peerA.broadcastImpactCrater({
      crater: stampA,
      collapsedBuildings: collapsed,
      weaponId: "nuke",
      position: bldgPos,
    });

    expect(engineB.getCraters()).toHaveLength(1);
    expect(engineB.getBuildings()[0].intactFloors).toBe(engineA.getBuildings()[0].intactFloors);

    // Turn advance + synchronized wind vector
    peerA.broadcastTurnAdvance({
      activeTurnPeerId: "peer-b",
      turnIndex: 1,
      windVec: [8.5, 0, -3.2],
    });
    expect(turnsSeenByB).toHaveLength(1);
    expect(peerB.getMatchConfig().activeTurnPeerId).toBe("peer-b");
    expect(peerB.getMatchConfig().windVec[0]).toBeCloseTo(8.5, 3);

    // Phase transition into Between-Round Armory Shop for Round 2 on Mars
    peerA.broadcastPhaseChange({
      matchPhase: "shop",
      roundNumber: 2,
      planetId: "mars-ferrite",
    });
    expect(phaseSeenByB).toHaveLength(1);
    expect(peerB.getMatchConfig().matchPhase).toBe("shop");
    expect(peerB.getMatchConfig().planetId).toBe("mars-ferrite");

    // Late-joining Peer C receives craters + collapsed skyscraper state automatically!
    const peerC = createObliterateMultiplayer({
      peerId: "peer-c",
      callsign: "Charlie",
      enableNodeKernel: false,
      enableBroadcastChannel: false,
      testBus: bus,
      onSyncState: ({ craters, buildings }) => {
        for (const c of craters) engineC.applyCraterStamp(c);
        engineC.applyBuildingStateList(buildings);
      },
    });
    activeSessions.push(peerC);
    await peerC.connect({ roomId: "SCORCH-42", planetId: "metro-city", mode: "pvp" });

    expect(engineC.getCraters()).toHaveLength(1);
    expect(engineC.getBuildings()[0].intactFloors).toBe(engineA.getBuildings()[0].intactFloors);
  });

  it("supports Synchronous Volley locking & SpatialTileLeaseBroker host failover", async () => {
    const bus = createInMemoryObliterateBus();
    const executed = [];

    const host = createObliterateMultiplayer({
      peerId: "peer-1",
      callsign: "HostOne",
      enableNodeKernel: false,
      enableBroadcastChannel: false,
      testBus: bus,
    });
    const backup = createObliterateMultiplayer({
      peerId: "peer-2",
      callsign: "BackupTwo",
      enableNodeKernel: false,
      enableBroadcastChannel: false,
      testBus: bus,
      onVolleyExecute: (ev) => executed.push(ev),
    });
    activeSessions.push(host, backup);

    await host.connect({ roomId: "VOLLEY-1", firingMode: FIRING_MODES.SYNCHRONOUS });
    await backup.connect({ roomId: "VOLLEY-1", firingMode: FIRING_MODES.SYNCHRONOUS });
    host.flushPoseNow();
    backup.flushPoseNow();

    backup.broadcastVolleyLock({
      projectileId: "v-2",
      shooterId: "peer-2",
      weaponId: "mirv",
      origin: [0, 0, PLANET_RADIUS_M + 1],
      direction: [0, 1, 0],
    });
    expect(host.getVolleyOrders().size).toBe(1);

    host.broadcastVolleyExecute([...host.getVolleyOrders().values()], [4, 0, 0]);
    expect(executed).toHaveLength(1);
    expect(executed[0].orders).toHaveLength(1);

    // Host disconnects -> PeerCompute SpatialTileLeaseBroker fails over to peer-2
    await host.disconnect();
    expect(backup.getStatus().hostPeerId).toBe("peer-2");
    expect(backup.getStatus().isHost).toBe(true);
    const fence = backup.getLeaseBroker().fence("match:authority");
    expect(fence.ownerPeerId).toBe("peer-2");
  });
});
