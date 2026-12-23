/**
 * Go Ballistic — Overhauled 3D Multi-World Arena Renderer & Match Controller
 *
 * Bridges:
 *  - ULG 2.0 Dual-Topology Physics (`createUlgPlanetaryEngine` — spheres + destructible cities/islands)
 *  - ULG 2.0 Verified Material Catalog (`resolvePlanetMaterialProfile`)
 *  - ULG 2.0 + PeerCompute WebGPU Shockwave Accelerator (`createUlgWebGpuAccelerator`)
 *  - PeerCompute Multiplayer Session (`createObliterateMultiplayer` — Turn-Based, Volley, Real-Time)
 *  - Overhauled Three.js PBR Graphics (ACES Filmic Tone Mapping, Soft Shadows,
 *    UnrealBloomPass, Procedural Biome & Skyscraper Textures, Animated Ocean/Lava Sea,
 *    Fresnel Planetary Atmosphere, Articulated Tanks with Shields & Parachutes,
 *    3D Wind Ribbons, Napalm Fire Pools, Laser Beams, Talking-Tank Speech Bubbles,
 *    and Cinematic Follow-Cam with Impact Shake!)
 */

import { PHYSICS_DT } from "../engine/ulgMotion.js";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls";
import { TrackballControls } from "three/examples/jsm/Addons.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass";
import { RenderPixelatedPass } from "three/examples/jsm/postprocessing/RenderPixelatedPass";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass";
import {
  ULG_PHASE_CODES,
  getInternalViewSnapshots,
} from "@ulg-view/renderContract.js";
import {
  INCANDESCENCE_THRESHOLD_K,
  incandescenceFactor,
} from "@ulg-src/runtime/material/radiationClosure.js";
import {
  PLANET_RADIUS_M,
  TANK_RADIUS_M,
  TERRAIN_HALF_SPAN_M,
  applyDamageWithShield,
  computeLaunchDirection,
  createUlgPlanetaryEngine,
} from "../engine/ulgPlanetaryPhysics.js";
import {
  getWorldTangentFrame,
  solveUlgAimForTarget,
} from "../engine/ulgAimSolver.js";
import {
  createArenaPointerController,
  parallelTransportCameraUp,
} from "./arenaInputController.js";
import {
  MAX_MPM_PARTICLES,
  computeUlgThermalColorHex,
} from "../engine/ulgMpmBlastEngine.js";
import {
  WEAPON_CATALOG,
  getPlanetPreset,
  getWeaponSpec,
  resolvePlanetMaterialProfile,
} from "../engine/ulgMaterialCatalog.js";
import {
  AI_PERSONALITIES,
  FIRING_MODES,
  pickTalkingTankQuip,
} from "../engine/scorchedArsenal.js";
import { createUlgWebGpuAccelerator } from "../engine/ulgWebGpuAccelerator.js";
import {
  TANK_PALETTE,
  createObliterateMultiplayer,
} from "../net/ObliterateMultiplayer.js";
import {
  createArticulatedTankVisual,
  createBiomeSurfaceTexture,
  createDestructibleBuildingVisual,
  createFresnelAtmosphereMesh,
} from "./proceduralVisuals.js";

import { createNoiseField, createOrbitalSky, createSea, shadeCrust } from "./orbitalMaterials.js";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function orientMeshOnWorld(mesh, posVec, topology = "sphere", camera = null, yawRad = 0) {
  if (topology === "terrain") {
    mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    return;
  }
  const up = posVec.clone().normalize();
  let forward;
  if (camera) {
    const camUp = camera.up.clone().normalize();
    forward = camUp.clone().sub(up.clone().multiplyScalar(camUp.dot(up)));
    if (forward.lengthSq() < 1e-4) {
      const camRight = new THREE.Vector3()
        .crossVectors(camera.position.clone().normalize().negate(), camUp)
        .normalize();
      forward = camRight.clone().sub(up.clone().multiplyScalar(camRight.dot(up)));
    }
  } else {
    const north = Math.abs(up.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    forward = north.clone().sub(up.clone().multiplyScalar(north.dot(up)));
  }
  forward.normalize();
  const right = new THREE.Vector3().crossVectors(up, forward).normalize();
  forward = new THREE.Vector3().crossVectors(right, up).normalize();
  if (!camera && yawRad) {
    const c = Math.cos(yawRad);
    const s = Math.sin(yawRad);
    const rotRight = right.clone().multiplyScalar(c).addScaledVector(forward, s);
    const rotForward = forward.clone().multiplyScalar(c).addScaledVector(right, -s);
    right.copy(rotRight);
    forward.copy(rotForward);
  }
  const mat = new THREE.Matrix4().makeBasis(right, up, forward);
  mesh.quaternion.setFromRotationMatrix(mat);
}

function computeCameraTangentBasis(posVec, camera, topology = "sphere") {
  if (topology === "terrain") {
    const lookDir = new THREE.Vector3();
    camera.getWorldDirection(lookDir);
    lookDir.y = 0;
    if (lookDir.lengthSq() < 1e-4) lookDir.set(0, 0, -1);
    lookDir.normalize();
    const right = new THREE.Vector3().crossVectors(lookDir, new THREE.Vector3(0, 1, 0)).normalize();
    return {
      up: [lookDir.x, 0, lookDir.z],
      right: [right.x, 0, right.z],
      screenUp: lookDir,
      screenRight: right,
    };
  }

  const normal = posVec.clone().normalize();
  const camUp = camera.up.clone().normalize();
  const camRight = new THREE.Vector3()
    .crossVectors(camera.position.clone().normalize().negate(), camUp)
    .normalize();

  let screenUp = camUp.clone().sub(normal.clone().multiplyScalar(camUp.dot(normal)));
  let screenRight = camRight.clone().sub(normal.clone().multiplyScalar(camRight.dot(normal)));
  if (screenUp.lengthSq() < 1e-4) screenUp = new THREE.Vector3().crossVectors(normal, screenRight);
  screenUp.normalize();
  if (screenRight.lengthSq() < 1e-4) screenRight = new THREE.Vector3().crossVectors(screenUp, normal);
  screenRight.normalize();
  return {
    up: [screenUp.x, screenUp.y, screenUp.z],
    right: [screenRight.x, screenRight.y, screenRight.z],
    screenUp,
    screenRight,
  };
}

/**
 * Mount and run the complete Go Ballistic Multi-World Arena.
 */
export function createObliterateArena({
  container,
  store,
  audio,
  sdkRef,
  keysRef,
  options = {},
  onDefeat = null,
  onVictory = null,
  onAimTargetChange = null,
} = {}) {
  const state0 = store.getState();
  const initialPlanetId = options.planetId || state0.selectedPlanetId || "metro-city";
  const initialMode = options.mode || state0.currentMode || "pvp";
  const initialFiringMode = options.firingMode || state0.firingMode || FIRING_MODES.TURN_BASED;
  const initialRoomId = options.roomId || state0.roomId || "SCORCH-1";
  const initialCallsign = options.callsign || state0.callsign || "Commander";
  const initialColorHex = options.colorHex || state0.playerColorHex || TANK_PALETTE[0];
  const botCount = Number(options.botCount) || 0;
  const relayUrl = options.relayUrl || "";
  const isMultiplayer = initialMode === "pvp" || initialMode === "coop";

  const preset0 = getPlanetPreset(initialPlanetId);
  const topology = preset0.topology || "sphere";

  let disposed = false;
  let rafId = null;
  let lastFrameMs = performance.now();
  let lastShotTimeMs = 0;
  let lastAppliedTerrainVersion = -1;
  let lastSurfaceUpdate = 0;
  let lastAppliedBuildingVersion = -1;
  let lastTelemetryPushMs = 0;
  let lastViewFrameValid = true;
  let respawnTargetMs = 0;
  let roundEnded = false;
  let materialProfile = null;
  let gpuAccel = null;

  // Turn-Based & Volley state
  let awaitingSettlement = false;
  let settleHoldS = 0;
  let turnIndex = 0;
  let turnDeadlineMs = Date.now() + 25_000;
  let activeTurnId = null;
  let botActAtMs = 0;

  let localTank = null;
  let accumulatedTime = 0;
  let stepRes = null;

  // Camera shake, orbit state & dynamic explosion flash light
  let shakeIntensity = 0;
  let followCamEnabled = initialFiringMode !== FIRING_MODES.REALTIME;
  let localYaw = 0;
  let userControlsActive = false;
  let pointerOrbiting = false;
  let lastAimTarget = null;
  let lastLandingPos = null;
  let lastArcPointsCount = 0;

  // 1. ULG 2.0 Dual-Topology Physics Engine
  const physics = createUlgPlanetaryEngine({
    planetId: initialPlanetId,
    mode: initialMode,
    roomId: initialRoomId,
    seed: options.seed || 20261222,
    targetCount: 6,
    onImpact: (impact) => handleImpactEffects(impact),
    onTargetDestroyed: ({ targetId, shooterId }) => {
      if (shooterId === multiplayer.selfId) {
        store.getState().incrementKills();
        store.getState().addCash(450);
        audio?.playSFX?.("hit", { volume: 0.32 });
      }
      if (isMultiplayer && shooterId === multiplayer.selfId) {
        multiplayer.broadcastTargetDestroyed({ targetId, shooterId });
      }
      checkCoopSoloVictory();
    },
    onFuelPodCollected: ({ podId, playerId, fuelAmount }) => {
      if (playerId === multiplayer.selfId) {
        store.getState().addFuel(fuelAmount);
        audio?.playSFX?.("hit", { volume: 0.22 });
        if (isMultiplayer) multiplayer.broadcastFuelPickup({ podId, playerId, fuelAmount });
      }
    },
    onBuildingDamaged: ({ destroyed }) => {
      if (destroyed) {
        store.getState().recordBuildingCollapsed(1);
      }
    },
    onNapalmTick: ({ victimId, attackerId, weaponId, damage }) => {
      if (victimId === multiplayer.selfId) {
        applyLocalDamage({
          damage,
          attackerId,
          weaponId,
          suicide: attackerId === multiplayer.selfId,
          knockback: [0, 0, 0],
          fromRemote: false,
        });
      } else if (victimId.startsWith("bot-")) {
        damageBot(victimId, damage, attackerId, weaponId);
      }
    },
  });

  store.getState().setWindVec(physics.getWind());

  // 2. Overhauled Three.js Scene, Tone Mapping, Soft Shadows & Bloom
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(preset0.skyColorHex);
  if (topology === "terrain") {
    scene.fog = new THREE.FogExp2(preset0.skyHorizonHex || preset0.skyColorHex, 0.0052);
  }

  const width = Math.max(320, container.clientWidth || window.innerWidth || 800);
  const height = Math.max(240, container.clientHeight || window.innerHeight || 600);

  const defaultDistance = () => Math.max(64, 59 / camera.aspect);

  const camera = new THREE.PerspectiveCamera(60, width / height, 0.2, 600);
  if (topology === "terrain") {
    camera.position.set(0, 38, 62);
    camera.lookAt(0, 4, 0);
  } else {
    camera.position.set(0, 14, defaultDistance());
    camera.lookAt(0, 0, 0);
  }

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // Post-processing: Cinematic UnrealBloomPass (or Retro Pixelation if user chose pixelSize > 1)
  const settings0 = options.settings || {};
  const useRetroPixelation = Boolean(settings0.postProcessing) && (settings0.pixelSize || 1) > 2;
  const composer = new EffectComposer(renderer);
  if (useRetroPixelation) {
    composer.addPass(
      new RenderPixelatedPass(clamp(Number(settings0.pixelSize) || 3, 2, 6), scene, camera, {
        normalEdgeStrength: 1.5,
        depthEdgeStrength: 0.8,
      }),
    );
  } else {
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(160, Math.floor(width / 2)), Math.max(120, Math.floor(height / 2))),
      0.33, // strength: crisp neon glow on lasers, explosions, shields, skyscrapers
      0.42, // radius
      0.92, // threshold
    );
    composer.addPass(bloomPass);
  }
  composer.addPass(new OutputPass());

  // Camera controls tailored to topology!
  let controls;
  if (topology === "terrain") {
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.minDistance = 16;
    controls.maxDistance = 125;
    controls.target.set(0, 4, 0);
  } else {
    controls = new TrackballControls(camera, renderer.domElement);
    controls.staticMoving = false;
    controls.dynamicDampingFactor = 0.16;
    controls.noPan = true;
    controls.minDistance = 28;
    controls.maxDistance = Math.max(120, defaultDistance() * 1.15);
    controls.rotateSpeed = 1.45;
    controls.zoomSpeed = 1.15;
  }
  const handleControlsStart = () => {
    userControlsActive = true;
  };
  const handleControlsEnd = () => {
    userControlsActive = false;
  };
  controls.addEventListener("start", handleControlsStart);
  controls.addEventListener("end", handleControlsEnd);

  const noise = createNoiseField();
  const sky = createOrbitalSky(renderer, preset0, noise, physics.getSpawnForSlot(0, 8).normal);
  scene.background = sky.texture;

  // Rich Three-Point + Ambient + Hemisphere + Dynamic Blast Flash Lighting
  const ambientLight = new THREE.AmbientLight(0xacc9ff, 0.60);
  scene.add(ambientLight);
  const fillLight = new THREE.DirectionalLight(0xd0e6ff, 1.45);
  scene.add(fillLight);

  const hemiLight = new THREE.HemisphereLight(
    preset0.atmosphereHex || 0x8ec5ff,
    preset0.baseColorHex || 0x263244,
    0.94,
  );
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffeed0, 3.2);
  sunLight.position.set(42, 56, 36);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 180;
  const sc = 56;
  sunLight.shadow.camera.left = -sc;
  sunLight.shadow.camera.right = sc;
  sunLight.shadow.camera.top = sc;
  sunLight.shadow.camera.bottom = -sc;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(preset0.atmosphereHex || 0x38bdf8, 2.6);
  rimLight.position.set(-45, 20, -40);
  scene.add(rimLight);

  const blastFlashLight = new THREE.PointLight(0xffaa33, 0, 48, 1.6);
  scene.add(blastFlashLight);

  // 3. World Geometry (Sphere OR Worms-3D Terrain + Shimmering Sea)
  const biomeTex = createBiomeSurfaceTexture(preset0.biome);
  const worldMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: biomeTex,
    flatShading: topology === "sphere",
    roughness: 0.62,
    metalness: 0.25,
  });

  let worldGeo;
  let worldMesh;
  let sphereUnitNormals = null;
  let seaMesh = null;
  let atmoMesh = null;

  if (topology === "terrain") {
    const segs = 72;
    worldGeo = new THREE.PlaneGeometry(
      TERRAIN_HALF_SPAN_M * 2,
      TERRAIN_HALF_SPAN_M * 2,
      segs,
      segs,
    );
    worldGeo.rotateX(-Math.PI / 2);
    const vCount = worldGeo.attributes.position.count;
    worldGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(vCount * 3), 3));
    worldMesh = new THREE.Mesh(worldGeo, worldMat);
    worldMesh.receiveShadow = true;
    worldMesh.castShadow = true;
    scene.add(worldMesh);

    // Shimmering ocean / molten lava sea plane surrounding the island!
    const isLavaSea = preset0.biome === "foundry";
    const seaGeo = new THREE.PlaneGeometry(340, 340, 28, 28);
    seaGeo.rotateX(-Math.PI / 2);
    const seaMat = new THREE.MeshStandardMaterial({
      color: preset0.seaColorHex || 0x0b2d4d,
      emissive: preset0.seaEmissiveHex || 0x061a30,
      emissiveIntensity: isLavaSea ? 1.45 : 0.45,
      roughness: isLavaSea ? 0.35 : 0.16,
      metalness: isLavaSea ? 0.2 : 0.72,
      transparent: !isLavaSea,
      opacity: isLavaSea ? 1.0 : 0.86,
    });
    seaMesh = new THREE.Mesh(seaGeo, seaMat);
    seaMesh.position.y = preset0.seaLevelY ?? -4.2;
    seaMesh.receiveShadow = true;
    scene.add(seaMesh);
  } else {
    shadeCrust(worldMat, preset0, noise);
    worldGeo = new THREE.SphereGeometry(PLANET_RADIUS_M, 128, 80);
    const vCount = worldGeo.attributes.position.count;
    sphereUnitNormals = new Float32Array(vCount * 3);
    const posAttr = worldGeo.attributes.position;
    for (let i = 0; i < vCount; i += 1) {
      const vx = posAttr.getX(i);
      const vy = posAttr.getY(i);
      const vz = posAttr.getZ(i);
      const inv = 1 / (Math.hypot(vx, vy, vz) || 1);
      sphereUnitNormals[i * 3 + 0] = vx * inv;
      sphereUnitNormals[i * 3 + 1] = vy * inv;
      sphereUnitNormals[i * 3 + 2] = vz * inv;
    }
    worldGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(vCount * 3), 3));
    worldMesh = new THREE.Mesh(worldGeo, worldMat);
    worldMesh.receiveShadow = true;
    worldMesh.castShadow = true;
    scene.add(worldMesh);

    // Concentric spherical ocean / molten-slag sea shell wrapping 360° around the tiny planet!
    if (Number.isFinite(preset0.seaRadius)) {
      seaMesh = createSea(preset0, noise);
      scene.add(seaMesh);
    }

    atmoMesh = createFresnelAtmosphereMesh(
      PLANET_RADIUS_M * 1.2,
      preset0.atmosphereHex || 0x38bdf8,
    );
    scene.add(atmoMesh);
  }

  // Local articulated tank
  const localVisual = createArticulatedTankVisual(initialColorHex, initialCallsign, false);
  const localPos = new THREE.Vector3(0, topology === "terrain" ? 10 : 0, topology === "terrain" ? 0 : PLANET_RADIUS_M + TANK_RADIUS_M);
  localVisual.group.position.copy(localPos);
  scene.add(localVisual.group);

  // Predicted wind+gravity ballistic trajectory arc (extended when Tracer Optics active!)
  const maxArcSamples = 64;
  const aimArcPoints = new Float32Array(maxArcSamples * 3);
  const aimArcGeo = new THREE.BufferGeometry();
  aimArcGeo.setAttribute("position", new THREE.BufferAttribute(aimArcPoints, 3));
  const aimArcMat = new THREE.LineDashedMaterial({
    color: 0xffea00,
    dashSize: 0.8,
    gapSize: 0.45,
    transparent: true,
    opacity: 0.85,
  });
  const aimArcLine = new THREE.Line(aimArcGeo, aimArcMat);
  aimArcLine.frustumCulled = false;
  scene.add(aimArcLine);
  const aimDots = new THREE.Points(aimArcGeo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { tint: { value: aimArcMat.color } },
    vertexShader: `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_PointSize = gl_VertexID % 3 == 0 ? 5. : 0.;
      }`,
    fragmentShader: `
      uniform vec3 tint;
      void main() {
        float r = length(gl_PointCoord - .5);
        gl_FragColor = vec4(mix(tint * 1.7, vec3(.01), smoothstep(.22,.34,r)), 1.-smoothstep(.34,.5,r));
      }`,
  }));
  aimDots.frustumCulled = false;
  scene.add(aimDots);
  const landingMarker = new THREE.Mesh(
    new THREE.RingGeometry(0.68, 0.82, 32),
    new THREE.MeshBasicMaterial({ color: 0xffb135, side: THREE.DoubleSide }),
  );
  landingMarker.visible = false;
  scene.add(landingMarker);

  // Selected click/tap target lock reticle (distinct from live ULG landing ring)
  const aimTargetMarker = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.18, 32),
    new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    }),
  );
  aimTargetMarker.visible = false;
  scene.add(aimTargetMarker);

  const pickRaycaster = new THREE.Raycaster();
  const prevCamPos = new THREE.Vector3();

  // Persistent last-shot Tracer Line (classic Scorched Earth Tracer calibration!)
  const lastShotTraceGeo = new THREE.BufferGeometry();
  lastShotTraceGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
  const lastShotTraceMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.42,
  });
  const lastShotTraceLine = new THREE.Line(lastShotTraceGeo, lastShotTraceMat);
  lastShotTraceLine.visible = false;
  lastShotTraceLine.frustumCulled = false;
  scene.add(lastShotTraceLine);

  // Entity visual registries
  const buildingVisuals = new Map();
  const remoteVisuals = new Map();
  const targetMeshes = new Map();
  const fuelPodMeshes = new Map();
  const projectileMeshes = new Map();
  const napalmMeshes = new Map();
  const laserMeshes = new Map();
  const shockFrontVisuals = new Map();
  const bots = [];

  // Pooled ULG 2.0 MLS-MPM continuum instanced mesh driven strictly by read-only ViewFrameDescriptor!
  const ejectaGeo = new THREE.IcosahedronGeometry(0.36, 0);
  const ejectaMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const ejectaInstanced = new THREE.InstancedMesh(ejectaGeo, ejectaMat, MAX_MPM_PARTICLES);
  ejectaInstanced.count = 0;
  ejectaInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  ejectaInstanced.frustumCulled = false;
  scene.add(ejectaInstanced);

  const tmpMatrix = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpVec = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const tmpBlackbodyColor = new THREE.Color();
  const tmpUpAxis = new THREE.Vector3(0, 0, 1);

  // 4. PeerCompute Multiplayer Runtime
  const multiplayer = createObliterateMultiplayer({
    callsign: initialCallsign,
    colorHex: initialColorHex,
    enableNodeKernel: isMultiplayer,
    enableBroadcastChannel: isMultiplayer,
    getExportedCraters: () => physics.exportCraterLedger(),
    getExportedBuildings: () => physics.exportBuildingStates(),
    getExportedTargets: () => physics.getTargets().map((t) => ({ id: t.id, alive: t.alive })),
    getExportedWind: () => physics.getWind(),
    onStatusChange: (status) => {
      if (!disposed) store.getState().setMultiplayerStatus(status);
    },
    onRemotePose: (peer) => ensureRemoteVisual(peer),
    onPeerJoin: (peer) => ensureRemoteVisual(peer),
    onPeerLeave: ({ peer }) => {
      if (peer?.peerId) removeRemoteVisual(peer.peerId);
    },
    onShotFired: (msg) => {
      if (msg.shooterId === multiplayer.selfId) return;
      audio?.playSFX?.("launch", { volume: 0.25 });
      awaitingSettlement = true;
      settleHoldS = 0;
      physics.spawnProjectile({
        id: msg.projectileId,
        shooterId: msg.shooterId,
        weaponId: msg.weaponId,
        origin: msg.origin,
        direction: msg.direction,
        angleDeg: msg.angleDeg,
        headingDeg: msg.headingDeg,
        velocityPct: msg.velocityPct,
        homing: Boolean(msg.homing),
        players: getSimPlayersList(),
      });
    },
    onImpactCrater: (msg) => {
      if (msg.crater) {
        const applied = physics.applyCraterStamp(msg.crater);
        gpuAccel?.dispatchImpactShockwave?.(
          applied || msg.crater,
          1 / 60,
          physics.getHugoniot(),
        );
        if (msg.position) {
          triggerBlastFlashAndShake(
            msg.position,
            applied?.shockPressureGPa ?? msg.crater?.shockPressureGPa,
            applied?.flashColorHex ?? msg.crater?.flashColorHex,
            msg.weaponId,
          );
        }
      }
      if (Array.isArray(msg.collapsedBuildings)) {
        physics.applyBuildingStateList(msg.collapsedBuildings);
        syncBuildingVisuals();
      }
      if (Array.isArray(msg.destroyedTargets)) {
        for (const tid of msg.destroyedTargets) physics.destroyTargetById(tid);
        syncTargetVisuals();
      }
    },
    onBuildingDamage: (msg) => {
      if (Array.isArray(msg.collapsedBuildings)) {
        physics.applyBuildingStateList(msg.collapsedBuildings);
        syncBuildingVisuals();
      }
    },
    onShieldUpdate: (msg) => {
      const entry = remoteVisuals.get(msg.fromPeerId || msg.peerId);
      entry?.visual?.setShieldVisual?.(msg.shieldType, msg.shieldHp);
    },
    onPlayerDamage: (msg) => {
      if (msg.victimId === multiplayer.selfId) {
        applyLocalDamage({
          damage: msg.damage,
          attackerId: msg.attackerId,
          weaponId: msg.weaponId,
          suicide: msg.suicide,
          knockback: msg.knockback,
          fromRemote: true,
        });
      }
    },
    onTargetDestroyed: (msg) => {
      if (msg.targetId) {
        physics.destroyTargetById(msg.targetId);
        syncTargetVisuals();
        checkCoopSoloVictory();
      }
    },
    onTurnAdvance: (msg) => {
      activeTurnId = msg.activeTurnPeerId;
      turnIndex = Number(msg.turnIndex) || 0;
      turnDeadlineMs = Number(msg.turnDeadlineMs) || (Date.now() + 25_000);
      if (Array.isArray(msg.windVec)) {
        physics.setWind(msg.windVec);
        store.getState().setWindVec(msg.windVec);
      }
      store.getState().setActiveTurn({
        peerId: activeTurnId,
        name: resolveParticipantName(activeTurnId),
        secondsLeft: Math.max(1, Math.ceil((turnDeadlineMs - Date.now()) / 1000)),
      });
    },
    onVolleyLock: () => {
      maybeExecuteHostVolley();
    },
    onVolleyExecute: ({ orders, windVec }) => {
      if (Array.isArray(windVec)) {
        physics.setWind(windVec);
        store.getState().setWindVec(windVec);
      }
      store.getState().setVolleyLocked(false);
      awaitingSettlement = true;
      settleHoldS = 0;
      for (const ord of orders || []) {
        if (!ord || !ord.origin || !ord.direction) continue;
        physics.spawnProjectile({
          id: ord.projectileId,
          shooterId: ord.shooterId,
          weaponId: ord.weaponId,
          origin: ord.origin,
          direction: ord.direction,
          angleDeg: ord.angleDeg,
          headingDeg: ord.headingDeg,
          velocityPct: ord.velocityPct,
          homing: Boolean(ord.homing),
          players: getSimPlayersList(),
        });
      }
      audio?.playSFX?.("launch", { volume: 0.35 });
    },
    onPhaseChange: (cfg) => {
      if (cfg.planetId) store.getState().setSelectedPlanetId(cfg.planetId);
      if (cfg.roundNumber) store.getState().setRoundNumber(cfg.roundNumber);
      if (cfg.firingMode) store.getState().setFiringMode(cfg.firingMode);
      if (Array.isArray(cfg.windVec)) {
        physics.setWind(cfg.windVec);
        store.getState().setWindVec(cfg.windVec);
      }
      if (cfg.matchPhase === "shop") {
        store.getState().setGameStatus("shop");
      } else if (cfg.matchPhase === "playing") {
        store.getState().startGame();
      }
    },
    onTankQuip: ({ peerId, text }) => {
      if (peerId === multiplayer.selfId) {
        localVisual.showQuip(text);
      } else {
        remoteVisuals.get(peerId)?.visual?.showQuip?.(text);
      }
      store.getState().setActiveQuip({ peerId, text, atMs: Date.now() });
    },
    onMatchReset: (cfg) => {
      resetArenaRound({
        planetId: cfg.planetId,
        mode: cfg.mode,
        seed: cfg.seed,
        windVec: cfg.windVec,
        broadcast: false,
      });
    },
    onSyncState: ({ matchConfig, craters, buildings, targets, windVec }) => {
      if (Array.isArray(windVec)) {
        physics.setWind(windVec);
        store.getState().setWindVec(windVec);
      }
      if (Array.isArray(craters) && craters.length > 0) {
        for (const c of craters) physics.applyCraterStamp(c);
        rebuildWorldSurfaceGeometry();
      }
      if (Array.isArray(buildings) && buildings.length > 0) {
        physics.applyBuildingStateList(buildings);
        syncBuildingVisuals();
      }
      if (Array.isArray(targets) && targets.length > 0) {
        for (const t of targets) {
          if (t && t.alive === false) physics.destroyTargetById(t.id);
        }
        syncTargetVisuals();
      }
      if (matchConfig?.activeTurnPeerId) {
        activeTurnId = matchConfig.activeTurnPeerId;
        store.getState().setActiveTurn({
          peerId: activeTurnId,
          name: resolveParticipantName(activeTurnId),
          secondsLeft: 25,
        });
      }
    },
  });

  function resolveParticipantName(id) {
    if (!id) return "Commander";
    if (id === multiplayer.selfId) return store.getState().callsign;
    const remote = multiplayer.getRemotePeer(id);
    if (remote) return remote.callsign;
    const bot = bots.find((b) => b.id === id);
    if (bot) return bot.callsign;
    return String(id).slice(0, 12);
  }

  function getTurnParticipants() {
    const list = [];
    const st = store.getState();
    if (st.alive) list.push({ id: multiplayer.selfId, isBot: false, alive: true });
    for (const p of multiplayer.getRemotePeers()) {
      if (p.alive) list.push({ id: p.peerId, isBot: false, alive: true });
    }
    for (const b of bots) {
      if (b.alive) list.push({ id: b.id, isBot: true, alive: true });
    }
    return list.sort((a, b) => a.id.localeCompare(b.id));
  }

  function getSimPlayersList() {
    const st = store.getState();
    return [
      {
        id: multiplayer.selfId,
        position: [localPos.x, localPos.y, localPos.z],
        alive: st.alive,
        shieldType: st.shieldType,
        shieldHp: st.shieldHp,
      },
      ...multiplayer.getRemotePeers().map((p) => ({
        id: p.peerId,
        position: p.position,
        alive: p.alive,
        shieldType: p.shieldType,
        shieldHp: p.shieldHp,
      })),
      ...bots.map((b) => ({
        id: b.id,
        position: b.position,
        alive: b.alive,
        shieldType: b.shieldType,
        shieldHp: b.shieldHp,
      })),
    ];
  }

  /** Rebuild terrain heightfield or spherical planet geometry + ULG2 Stefan melt colors */
  function rebuildWorldSurfaceGeometry() {
    const curPreset = physics.getPreset();
    const crustMat = physics.getMaterial();
    const baseCol = new THREE.Color(curPreset.baseColorHex);
    if (curPreset.biome === "city") baseCol.multiplyScalar(2.35);
    const rimCol = new THREE.Color(curPreset.rimColorHex);
    const lavaCol = new THREE.Color(curPreset.lavaColorHex);
    const charCol = new THREE.Color(0x0b0d12);
    const snowCol = new THREE.Color(0xbcd3e7);

    const posAttr = worldGeo.attributes.position;
    const colAttr = worldGeo.attributes.color;
    const vCount = posAttr.count;

    if (topology === "terrain") {
      for (let i = 0; i < vCount; i += 1) {
        const vx = posAttr.getX(i);
        const vz = posAttr.getZ(i);
        const sample = physics.sampleTerrainAtXZ(vx, vz, { includeBuildings: false });
        posAttr.setY(i, sample.groundY);

        tmpColor.copy(baseCol);
        if (curPreset.biome === "alpine" && sample.groundY > 10.5) {
          tmpColor.lerp(snowCol, clamp((sample.groundY - 10.5) / 6.5, 0, 0.92));
        } else if (sample.groundY > 3.5) {
          tmpColor.lerp(rimCol, clamp((sample.groundY - 3.5) / 14.0, 0, 0.5));
        }
        if (sample.heightDelta > 0.15) {
          tmpColor.lerp(rimCol, clamp(sample.heightDelta * 0.45, 0, 0.65));
        }
        if (sample.charFrac > 0.05) {
          tmpColor.lerp(charCol, clamp(sample.charFrac * 0.72, 0, 0.78));
        }
        if (sample.tempK >= INCANDESCENCE_THRESHOLD_K) {
          tmpBlackbodyColor.setHex(
            computeUlgThermalColorHex(sample.tempK, crustMat, ULG_PHASE_CODES.LIQUID),
          );
          const bbWeight = clamp(
            Math.max(incandescenceFactor(sample.tempK), sample.meltFrac * 1.15),
            0,
            1,
          );
          tmpColor.lerp(tmpBlackbodyColor, bbWeight);
        } else if (sample.meltFrac > 0.03) {
          tmpColor.lerp(lavaCol, clamp(sample.meltFrac * 1.1, 0, 1.0));
        }
        colAttr.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
      }
    } else {
      const deepCol = baseCol.clone().multiplyScalar(0.55);
      const seaR = Number.isFinite(curPreset.seaRadius) ? curPreset.seaRadius : PLANET_RADIUS_M - 1.5;
      for (let i = 0; i < vCount; i += 1) {
        const nx = sphereUnitNormals[i * 3 + 0];
        const ny = sphereUnitNormals[i * 3 + 1];
        const nz = sphereUnitNormals[i * 3 + 2];
        const sample = physics.sampleSurfaceAtDirection([nx, ny, nz]);
        const r = sample.groundRadius ?? sample.radius;
        posAttr.setXYZ(i, nx * r, ny * r, nz * r);

        tmpColor.copy(baseCol);
        if (r < seaR) {
          tmpColor.lerp(deepCol, clamp((seaR - r) / 1.4, 0, 0.72));
        } else if (curPreset.biome === "alpine") {
          tmpColor.lerp(snowCol, clamp((r - (PLANET_RADIUS_M + 1.82)) / 0.95, 0, 0.94));
        } else if (r > PLANET_RADIUS_M + 0.35) {
          tmpColor.lerp(rimCol, clamp((r - (PLANET_RADIUS_M + 0.35)) / 1.6, 0, 0.65));
        }
        if (sample.heightDelta > 0.08) {
          tmpColor.lerp(rimCol, clamp(sample.heightDelta * 0.75, 0, 0.7));
        }
        if (sample.charFrac > 0.05) {
          tmpColor.lerp(charCol, clamp(sample.charFrac * 0.68, 0, 0.74));
        }
        if (sample.tempK >= INCANDESCENCE_THRESHOLD_K) {
          tmpBlackbodyColor.setHex(
            computeUlgThermalColorHex(sample.tempK, crustMat, ULG_PHASE_CODES.LIQUID),
          );
          const bbWeight = clamp(
            Math.max(incandescenceFactor(sample.tempK), sample.meltFrac * 1.15),
            0,
            1,
          );
          tmpColor.lerp(tmpBlackbodyColor, bbWeight);
        } else if (sample.meltFrac > 0.03) {
          tmpColor.lerp(lavaCol, clamp(sample.meltFrac * 1.1, 0, 1.0));
        }
        if (["ice", "alpine", "lunar"].includes(curPreset.biome)) {
          tmpColor.multiplyScalar(curPreset.biome === "ice" ? 0.27 : 0.48);
        }
        colAttr.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
      }
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    worldGeo.computeBoundingSphere();
    worldGeo.computeVertexNormals();
    lastAppliedTerrainVersion = physics.getTerrainVersion();
    lastSurfaceUpdate = performance.now();

    syncTargetVisuals();
    syncFuelPodVisuals();
  }

  function syncBuildingVisuals() {
    const bList = physics.getBuildings();
    const seen = new Set();
    for (const b of bList) {
      seen.add(b.id);
      const expectedSig = `${b.topology}:${b.style}:${b.width.toFixed(3)}:${b.depth.toFixed(3)}:${b.floors}:${b.hasSpire}`;
      let vis = buildingVisuals.get(b.id);
      if (vis && vis.signature !== expectedSig) {
        scene.remove(vis.group);
        vis.dispose?.();
        buildingVisuals.delete(b.id);
        vis = null;
      }
      if (!vis) {
        vis = createDestructibleBuildingVisual(b);
        scene.add(vis.group);
        buildingVisuals.set(b.id, vis);
      } else {
        vis.syncTransform?.(b);
      }
      vis.syncFloors(b.intactFloors, b.floors);
    }
    for (const [id, vis] of buildingVisuals.entries()) {
      if (!seen.has(id)) {
        scene.remove(vis.group);
        vis.dispose?.();
        buildingVisuals.delete(id);
      }
    }
    lastAppliedBuildingVersion = physics.getBuildingVersion();
  }

  function frameCameraOverSpherePoint(pointVec, dist = defaultDistance(), resetHorizon = false) {
    const dir = pointVec.clone().normalize();
    const targetDist = clamp(dist, controls.minDistance, controls.maxDistance);
    prevCamPos.copy(camera.position);
    camera.position.copy(dir.clone().multiplyScalar(targetDist));
    if (resetHorizon || prevCamPos.lengthSq() < 1e-4) {
      const ref = Math.abs(dir.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      camera.up.copy(ref).sub(dir.clone().multiplyScalar(ref.dot(dir))).normalize();
    } else {
      parallelTransportCameraUp(camera, prevCamPos, camera.position);
    }
    controls.target.set(0, 0, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
  }

  function clearAimTargetMarker() {
    lastAimTarget = null;
    aimTargetMarker.visible = false;
    onAimTargetChange?.(null);
  }

  function placeLocalPlayerAtSpawn(slotIndex = 0) {
    const spawn = physics.getSpawnForSlot(slotIndex, 8);
    localPos.set(spawn.position[0], spawn.position[1], spawn.position[2]);
    localVisual.group.position.copy(localPos);
    localTank = { position: [...spawn.position] };
    localVisual.setParachuteVisible(false);
    orientMeshOnWorld(localVisual.group, localPos, topology, null, localYaw);
    clearAimTargetMarker();

    if (topology === "terrain") {
      controls.target.copy(localPos);
      camera.position.set(localPos.x * 1.45 + 16, localPos.y + 24, localPos.z * 1.45 + 24);
      camera.lookAt(localPos);
    } else {
      frameCameraOverSpherePoint(localPos, defaultDistance(), true);
    }
  }

  function ensureRemoteVisual(peer) {
    if (!peer || !peer.peerId || peer.peerId === multiplayer.selfId) return null;
    let entry = remoteVisuals.get(peer.peerId);
    if (!entry) {
      const visual = createArticulatedTankVisual(
        peer.colorHex || "#00d4ff",
        peer.callsign || "Pilot",
        true,
      );
      scene.add(visual.group);
      const pos = Array.isArray(peer.position)
        ? new THREE.Vector3(peer.position[0], peer.position[1], peer.position[2])
        : new THREE.Vector3(0, 10, 0);
      visual.group.position.copy(pos);
      entry = {
        peerId: peer.peerId,
        visual,
        currentPos: pos.clone(),
        targetPos: pos.clone(),
        angle: peer.angle ?? 45,
        heading: peer.heading ?? 0,
        alive: peer.alive !== false,
      };
      remoteVisuals.set(peer.peerId, entry);
    }
    if (Array.isArray(peer.position) && peer.position.length === 3) {
      entry.targetPos.set(peer.position[0], peer.position[1], peer.position[2]);
    }
    entry.angle = peer.angle ?? entry.angle;
    entry.heading = peer.heading ?? entry.heading;
    entry.alive = peer.alive !== false;
    entry.visual.group.visible = entry.alive;
    entry.visual.setShieldVisual(peer.shieldType, peer.shieldHp);
    entry.visual.setParachuteVisible(peer.parachuteOpen);
    entry.visual.updateNameplate(peer.callsign, peer.hp, peer.shieldHp, peer.maxShieldHp);
    return entry;
  }

  function removeRemoteVisual(peerId) {
    const entry = remoteVisuals.get(peerId);
    if (!entry) return;
    scene.remove(entry.visual.group);
    remoteVisuals.delete(peerId);
  }

  function syncTargetVisuals() {
    const tList = physics.getTargets();
    const seen = new Set();
    for (const t of tList) {
      seen.add(t.id);
      let mesh = targetMeshes.get(t.id);
      if (t.alive) {
        if (!mesh) {
          const geo = new THREE.OctahedronGeometry(1.25, 0);
          const mat = new THREE.MeshStandardMaterial({
            color: 0xff2a44,
            emissive: 0xff1744,
            emissiveIntensity: 0.9,
            roughness: 0.2,
            metalness: 0.6,
          });
          mesh = new THREE.Mesh(geo, mat);
          const frame = new THREE.LineSegments(
            new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xffdec8 }),
          );
          mesh.add(frame);
          mesh.castShadow = true;
          scene.add(mesh);
          targetMeshes.set(t.id, mesh);
        }
        mesh.position.set(t.position[0], t.position[1], t.position[2]);
        mesh.visible = true;
      } else if (mesh) {
        mesh.visible = false;
      }
    }
    for (const [id, mesh] of targetMeshes.entries()) {
      if (!seen.has(id)) {
        scene.remove(mesh);
        targetMeshes.delete(id);
      }
    }
  }

  function syncFuelPodVisuals() {
    const pods = physics.getFuelPods();
    for (const pod of pods) {
      let mesh = fuelPodMeshes.get(pod.id);
      if (!mesh) {
        const geo = new THREE.CylinderGeometry(0.48, 0.48, 1.25, 8);
        const mat = new THREE.MeshStandardMaterial({
          color: 0x00ff88,
          emissive: 0x00e676,
          emissiveIntensity: 0.85,
          roughness: 0.2,
          metalness: 0.65,
        });
        mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        const band = new THREE.CylinderGeometry(0.53, 0.53, 0.23, 12);
        const casing = new THREE.MeshStandardMaterial({ color: 0x163441, metalness: 0.6 });
        for (const y of [-0.5, 0.5]) {
          const cap = new THREE.Mesh(band, casing);
          cap.position.y = y;
          mesh.add(cap);
        }
        scene.add(mesh);
        fuelPodMeshes.set(pod.id, mesh);
      }
      mesh.position.set(pod.position[0], pod.position[1], pod.position[2]);
      orientMeshOnWorld(mesh, mesh.position, topology, null, 0);
      mesh.visible = pod.active;
    }
  }

  /** Drive point-light blast flash & camera shake from ULG Rankine-Hugoniot shock GPa & Planck color */
  function triggerBlastFlashAndShake(position, shockPressureGPa = 8, flashColorHex = null, weaponId = "missile") {
    const spec = getWeaponSpec(weaponId);
    const isMega = weaponId === "nuke" || weaponId === "deaths-head" || weaponId === "baby-nuke";
    const shockGPa = Math.max(0.5, Number(shockPressureGPa) || (isMega ? 60 : 8));
    const upDir = tmpVec.set(position[0], position[1], position[2]).normalize();
    blastFlashLight.position.set(
      position[0] + upDir.x * 2.8,
      position[1] + upDir.y * 2.8,
      position[2] + upDir.z * 2.8,
    );
    blastFlashLight.color.setHex(flashColorHex ?? spec.projectileColorHex);
    blastFlashLight.intensity = clamp(8 + Math.log10(1 + shockGPa) * 14, 10, 34);
    shakeIntensity = Math.min(2.6, shakeIntensity + clamp(0.32 + Math.log10(1 + shockGPa) * 0.65, 0.35, 1.85));
  }

  function updateBarrelAndAimArc() {
    const st = store.getState();
    const { velocity, angle, heading } = st.weaponConfig;
    const cappedVel = Math.min(velocity, st.getMaxVelocityCap());
    const launchDir = computeLaunchDirection(
      [localPos.x, localPos.y, localPos.z],
      angle,
      heading,
      null,
      topology,
    );

    const worldDir = new THREE.Vector3(launchDir[0], launchDir[1], launchDir[2]);
    const localDir = localVisual.group
      .worldToLocal(localVisual.group.position.clone().add(worldDir))
      .normalize();
    localVisual.aimBarrelLocal(localDir);

    const { points, contact } = physics.predictTrajectory({
      origin: localPos.toArray(),
      direction: launchDir,
      shooterId: multiplayer.selfId,
      weaponId: st.currentWeapon,
      velocityPct: cappedVel,
      homing: st.homingArmed,
      players: getSimPlayersList(),
      samples: st.tracersActive ? maxArcSamples : 30,
    });
    const isLaser = getWeaponSpec(st.currentWeapon).behavior === "laser";
    for (let i = 0; i < points.length; i++) aimArcPoints.set(points[i], i * 3);
    aimArcGeo.setDrawRange(0, points.length);
    lastArcPointsCount = points.length;
    lastLandingPos = contact ? [...points.at(-1)] : null;
    landingMarker.visible = contact && st.alive;
    if (contact) {
      landingMarker.position.fromArray(points.at(-1));
      landingMarker.quaternion.copy(camera.quaternion);
    }
    aimArcGeo.attributes.position.needsUpdate = true;
    aimArcLine.computeLineDistances();
    aimArcMat.color.setHex(isLaser ? 0x00ffff : st.homingArmed ? 0xff4081 : 0xffb832);
    aimArcLine.visible = st.alive && st.gameStatus === "playing";
    aimDots.visible = aimArcLine.visible && !isLaser;
    aimTargetMarker.visible = Boolean(lastAimTarget) && st.alive && st.gameStatus === "playing";
  }

  function aimAtWorldPoint(targetPoint, hitKind = "surface") {
    const st = store.getState();
    if (st.gameStatus !== "playing" || !st.alive || !Array.isArray(targetPoint) || targetPoint.length !== 3) {
      return null;
    }
    const maxVelCap = st.getMaxVelocityCap();
    const sol = solveUlgAimForTarget({
      engine: physics,
      origin: localPos.toArray(),
      targetPoint,
      weaponId: st.currentWeapon,
      maxVelocityPct: maxVelCap,
      minVelocityPct: 10,
      shooterId: multiplayer.selfId,
      homing: st.homingArmed,
      players: getSimPlayersList(),
      currentHeading: st.weaponConfig.heading,
      currentAngle: st.weaponConfig.angle,
      currentVelocity: st.weaponConfig.velocity,
      samples: maxArcSamples,
    });
    if (!sol) return null;

    st.updateWeaponConfig({
      heading: sol.heading,
      angle: sol.angle,
      velocity: sol.velocity,
    });

    const targetVec = new THREE.Vector3(targetPoint[0], targetPoint[1], targetPoint[2]);
    const surfNormal =
      topology === "terrain" ? new THREE.Vector3(0, 1, 0) : targetVec.clone().normalize();
    aimTargetMarker.position.copy(targetVec).addScaledVector(surfNormal, 0.22);
    aimTargetMarker.quaternion.setFromUnitVectors(tmpUpAxis, surfNormal);
    aimTargetMarker.material.color.setHex(sol.capped ? 0xfb7185 : 0x38e8ff);
    aimTargetMarker.visible = true;

    lastAimTarget = {
      ...sol,
      hitKind,
      maxVelocityCap: maxVelCap,
      atMs: Date.now(),
    };
    updateBarrelAndAimArc();
    audio?.playSFX?.("ui-click", { volume: 0.14 });
    onAimTargetChange?.(lastAimTarget);
    return lastAimTarget;
  }

  function pickWorldTargetAtNdc(ndcX, ndcY) {
    camera.updateMatrixWorld(true);
    pickRaycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

    // 1. Prioritize direct hits on enemy tanks and targets
    const entityPickables = [];
    for (const entry of remoteVisuals.values()) {
      if (entry.alive && entry.visual?.group?.visible) {
        entityPickables.push({ obj: entry.visual.group, center: () => entry.currentPos.toArray(), kind: "tank" });
      }
    }
    for (const bot of bots) {
      if (bot.alive && bot.visual?.group?.visible) {
        entityPickables.push({ obj: bot.visual.group, center: () => [...bot.position], kind: "tank" });
      }
    }
    for (const mesh of targetMeshes.values()) {
      if (mesh.visible) {
        entityPickables.push({ obj: mesh, center: () => mesh.position.toArray(), kind: "target" });
      }
    }
    if (entityPickables.length > 0) {
      let bestEnt = null;
      let bestDist = Infinity;
      for (const item of entityPickables) {
        const hits = pickRaycaster.intersectObject(item.obj, true);
        if (hits.length > 0 && hits[0].distance < bestDist) {
          bestDist = hits[0].distance;
          bestEnt = item;
        }
      }
      if (bestEnt) {
        return { point: bestEnt.center(), hitKind: bestEnt.kind };
      }
    }

    // 2. Raycast destructible buildings, planet crust, and sea
    const worldObjects = [worldMesh];
    if (seaMesh) worldObjects.push(seaMesh);
    for (const vis of buildingVisuals.values()) {
      if (vis.group?.visible) worldObjects.push(vis.group);
    }
    const worldHits = pickRaycaster.intersectObjects(worldObjects, true);
    if (worldHits.length > 0) {
      const hit = worldHits[0];
      const hitKind = hit.object === worldMesh ? "surface" : hit.object === seaMesh ? "sea" : "building";
      return { point: [hit.point.x, hit.point.y, hit.point.z], hitKind };
    }
    return null;
  }

  const pointerController = createArenaPointerController({
    domElement: renderer.domElement,
    onOrbitStateChange: (active) => {
      pointerOrbiting = Boolean(active);
    },
    onTapPick: ({ ndcX, ndcY }) => {
      const st = store.getState();
      if (st.gameStatus !== "playing" || !st.alive) return;
      const picked = pickWorldTargetAtNdc(ndcX, ndcY);
      if (picked) {
        aimAtWorldPoint(picked.point, picked.hitKind);
      }
    },
  });

  function triggerTalkingTankQuip(peerId, kind = "fire") {
    if (!store.getState().talkingTanks) return;
    const text = pickTalkingTankQuip(kind);
    if (peerId === multiplayer.selfId) {
      localVisual.showQuip(text);
      if (isMultiplayer) {
        multiplayer.broadcastTankQuip({ peerId, callsign: store.getState().callsign, text, kind });
      }
    } else if (peerId.startsWith("bot-")) {
      bots.find((b) => b.id === peerId)?.visual?.showQuip?.(text);
    } else {
      remoteVisuals.get(peerId)?.visual?.showQuip?.(text);
    }
  }

  function applyLocalDamage({
    damage,
    attackerId,
    weaponId,
    suicide = false,
    knockback = [0, 0, 0],
    fromRemote = false,
    bypassShield = false,
  }) {
    const st = store.getState();
    if (!st.alive || st.gameStatus !== "playing") return;

    if (localTank && Array.isArray(knockback) && knockback.some((value) => value !== 0)) {
      localTank = physics.applyTankImpulse(localTank, knockback);
    }

    const effectiveDamage = initialMode === "solo" && suicide ? st.hp : damage;
    st.applyDamage(effectiveDamage, { bypassShield, suicide });
    const after = store.getState();
    localVisual.setShieldVisual(after.shieldType, after.shieldHp);
    localVisual.updateNameplate(after.callsign, after.hp, after.shieldHp, after.maxShieldHp);
    const lethal = after.hp <= 0;

    if (!fromRemote && isMultiplayer) {
      multiplayer.broadcastPlayerDamage({
        victimId: multiplayer.selfId,
        attackerId,
        damage: effectiveDamage,
        weaponId,
        newHp: after.hp,
        lethal,
        suicide,
        knockback,
      });
    }

    if (lethal) {
      st.incrementDeaths();
      triggerTalkingTankQuip(multiplayer.selfId, "die");
      audio?.playSFX?.("explosion-large", { volume: 0.45 });
      localVisual.group.visible = false;

      if (initialMode === "solo") {
        audio?.stopMusic?.();
        audio?.playMusic?.("defeat");
        const finalScore = after.getCurrentScore();
        if (sdkRef?.current?.sdk && sdkRef.current.sdkReady) {
          sdkRef.current.sdk.savePoints(finalScore).catch(() => {});
        }
        st.defeatSuffered();
        if (typeof onDefeat === "function") onDefeat(suicide ? "suicide" : "eliminated");
      } else if (initialFiringMode === FIRING_MODES.REALTIME) {
        respawnTargetMs = Date.now() + 3000;
        st.setRespawnCountdown(3);
      } else {
        // Turn-based / Volley: check Last Tank Standing round completion!
        checkScorchedRoundEnd();
      }
    } else {
      triggerTalkingTankQuip(multiplayer.selfId, "hit");
      audio?.playSFX?.("explosion-small", { volume: 0.3 });
    }
  }

  function damageBot(botId, rawDamage, attackerId, _weaponId, knockback) {
    const bot = bots.find((b) => b.id === botId);
    if (!bot || !bot.alive) return;
    if (knockback) bot.motion = physics.applyTankImpulse(bot.motion, knockback);
    const res = applyDamageWithShield(bot, rawDamage);
    bot.shieldHp = res.remainingShield;
    if (bot.shieldHp <= 0) bot.shieldType = "none";
    bot.hp = Math.max(0, bot.hp - res.hullDamage);
    bot.visual.setShieldVisual(bot.shieldType, bot.shieldHp);
    bot.visual.updateNameplate(bot.callsign, bot.hp, bot.shieldHp, bot.maxShieldHp);

    if (attackerId === multiplayer.selfId && rawDamage > 0) {
      store.getState().recordRoundDamageDealt(rawDamage);
    }

    if (bot.hp <= 0) {
      bot.alive = false;
      bot.visual.showQuip(pickTalkingTankQuip("die"));
      bot.visual.group.visible = false;
      if (initialFiringMode === FIRING_MODES.REALTIME) {
        bot.respawnAtMs = Date.now() + 4200;
      }
      if (attackerId === multiplayer.selfId) {
        store.getState().incrementKills();
        store.getState().addFuel(25);
        audio?.playSFX?.("hit", { volume: 0.35 });
        checkPvpVictory();
      }
      checkScorchedRoundEnd();
    } else {
      bot.visual.showQuip(pickTalkingTankQuip("hit"));
    }
  }

  function handleImpactEffects(impact) {
    const isHit = Boolean(
      impact.directHit ||
        impact.destroyedTargets.length > 0 ||
        impact.playerHits.length > 0 ||
        impact.collapsedBuildings?.length > 0,
    );
    audio?.playSFX?.(isHit ? "explosion-large" : "explosion-small", { volume: isHit ? 0.42 : 0.28 });
    triggerBlastFlashAndShake(
      impact.position,
      impact.explosion?.shockPressureGPa ?? impact.crater?.shockPressureGPa,
      impact.explosion?.flashColorHex ?? impact.crater?.flashColorHex,
      impact.weaponId,
    );
    gpuAccel?.dispatchImpactShockwave?.(impact.crater, 1 / 60, physics.getHugoniot());

    if (isMultiplayer && impact.shooterId === multiplayer.selfId) {
      multiplayer.broadcastImpactCrater({
        crater: impact.crater,
        destroyedTargets: impact.destroyedTargets,
        collapsedBuildings: impact.collapsedBuildings || [],
        weaponId: impact.weaponId,
        position: impact.position,
      });
    }

    for (const hit of impact.playerHits) {
      const suicide = hit.id === impact.shooterId;
      if (hit.id === multiplayer.selfId) {
        applyLocalDamage({
          damage: hit.damage,
          attackerId: impact.shooterId,
          weaponId: impact.weaponId,
          suicide,
          knockback: hit.knockback,
          fromRemote: false,
        });
      } else if (hit.id.startsWith("bot-")) {
        damageBot(hit.id, hit.damage, impact.shooterId, impact.weaponId, hit.knockback);
      } else if (isMultiplayer && impact.shooterId === multiplayer.selfId) {
        store.getState().recordRoundDamageDealt(hit.damage);
        const remote = multiplayer.getRemotePeer(hit.id);
        const shielded = applyDamageWithShield(remote || {}, hit.damage);
        const estNewHp = Math.max(0, (remote?.hp ?? 100) - shielded.hullDamage);
        const lethal = estNewHp <= 0;
        if (lethal) {
          store.getState().incrementKills();
          store.getState().addFuel(25);
          audio?.playSFX?.("hit", { volume: 0.38 });
          checkPvpVictory();
        }
        multiplayer.broadcastPlayerDamage({
          victimId: hit.id,
          attackerId: multiplayer.selfId,
          damage: hit.damage,
          weaponId: impact.weaponId,
          newHp: estNewHp,
          lethal,
          suicide: false,
          knockback: hit.knockback,
        });
      }
    }
  }

  function checkScorchedRoundEnd() {
    if (roundEnded || initialMode !== "pvp" || initialFiringMode === FIRING_MODES.REALTIME) return;
    const survivors = getTurnParticipants();
    const totalEntrants = 1 + multiplayer.getRemotePeers().length + bots.length;
    if (totalEntrants < 2) return;
    if (survivors.length <= 1) {
      roundEnded = true;
      const winner = survivors[0] || null;
      const localWon = Boolean(winner && winner.id === multiplayer.selfId);
      if (localWon) {
        triggerTalkingTankQuip(multiplayer.selfId, "victory");
        audio?.playSFX?.("victory", { volume: 0.5 });
      }
      const winnerName = winner ? resolveParticipantName(winner.id) : "Draw";
      store.getState().finishRoundWithPayout({ wonRound: localWon, winnerName });
      const finalScore = store.getState().getCurrentScore();
      if (sdkRef?.current?.sdk && sdkRef.current.sdkReady) {
        sdkRef.current.sdk.savePoints(finalScore).catch(() => {});
      }
    }
  }

  function checkPvpVictory() {
    if (initialMode !== "pvp" || initialFiringMode !== FIRING_MODES.REALTIME) return;
    const st = store.getState();
    if (st.gameStatus === "playing" && st.kills >= st.fragLimit) {
      roundEnded = true;
      audio?.playSFX?.("victory", { volume: 0.5 });
      st.finishRoundWithPayout({ wonRound: true, winnerName: st.callsign });
      const finalScore = st.getCurrentScore();
      if (sdkRef?.current?.sdk && sdkRef.current.sdkReady) {
        sdkRef.current.sdk.savePoints(finalScore).catch(() => {});
      }
      if (typeof onVictory === "function") onVictory();
    }
  }

  function checkCoopSoloVictory() {
    if (initialMode === "pvp") return;
    const st = store.getState();
    const remaining = physics.getTargets().filter((t) => t.alive).length;
    if (remaining === 0 && st.gameStatus === "playing" && st.alive) {
      st.victoryAchieved();
      audio?.playSFX?.("victory", { volume: 0.5 });
      audio?.stopMusic?.();
      audio?.playMusic?.("victory");
      const finalScore = st.getCurrentScore();
      if (sdkRef?.current?.sdk && sdkRef.current.sdkReady) {
        sdkRef.current.sdk.savePoints(finalScore).catch(() => {});
      }
      if (typeof onVictory === "function") onVictory();
    }
  }

  function advanceNextTurn() {
    if (initialFiringMode !== FIRING_MODES.TURN_BASED) return;
    const participants = getTurnParticipants();
    if (participants.length === 0) return;

    // Only host advances turn in multiplayer (solo/offline self is host!)
    if (isMultiplayer && !multiplayer.getStatus().isHost) return;

    turnIndex = (turnIndex + 1) % participants.length;
    activeTurnId = participants[turnIndex].id;
    turnDeadlineMs = Date.now() + 25_000;

    // Classic Scorched Earth: gentle wind shift between turns!
    const nextWind = physics.rollWind((Date.now() ^ (turnIndex * 1013)) >>> 0);
    store.getState().setWindVec(nextWind);
    store.getState().setActiveTurn({
      peerId: activeTurnId,
      name: resolveParticipantName(activeTurnId),
      secondsLeft: 25,
    });

    if (isMultiplayer) {
      multiplayer.broadcastTurnAdvance({
        activeTurnPeerId: activeTurnId,
        turnIndex,
        windVec: nextWind,
      });
    }

    if (activeTurnId.startsWith("bot-")) {
      botActAtMs = Date.now() + 1400;
    }
  }

  function maybeExecuteHostVolley() {
    if (initialFiringMode !== FIRING_MODES.SYNCHRONOUS) return;
    if (isMultiplayer && !multiplayer.getStatus().isHost) return;
    const ordersMap = multiplayer.getVolleyOrders();
    const aliveHumans = getTurnParticipants().filter((p) => !p.isBot);
    const allLocked = aliveHumans.every((p) => ordersMap.has(p.id));
    if (!allLocked) return;

    const allOrders = [...ordersMap.values()];
    // Add AI bot orders into the simultaneous volley!
    for (const bot of bots) {
      if (!bot.alive) continue;
      const ord = computeBotShotOrder(bot);
      if (ord) allOrders.push(ord);
    }

    const nextWind = physics.rollWind(Date.now() >>> 0);
    store.getState().setWindVec(nextWind);
    store.getState().setVolleyLocked(false);
    awaitingSettlement = true;
    settleHoldS = 0;

    for (const ord of allOrders) {
      physics.spawnProjectile({
        id: ord.projectileId,
        shooterId: ord.shooterId,
        weaponId: ord.weaponId,
        origin: ord.origin,
        direction: ord.direction,
        angleDeg: ord.angleDeg,
        headingDeg: ord.headingDeg,
        velocityPct: ord.velocityPct,
        homing: Boolean(ord.homing),
        players: getSimPlayersList(),
      });
    }
    audio?.playSFX?.("launch", { volume: 0.35 });

    if (isMultiplayer) {
      multiplayer.broadcastVolleyExecute(allOrders, nextWind);
    }
  }

  function fireLocalWeapon() {
    const st = store.getState();
    if (st.gameStatus !== "playing" || !st.alive) return false;

    // Enforce Turn-Based authority (except if playing solo/uncontested)
    if (initialFiringMode === FIRING_MODES.TURN_BASED) {
      if (awaitingSettlement) return false;
      if (activeTurnId && activeTurnId !== multiplayer.selfId && getTurnParticipants().length > 1) {
        return false;
      }
    }
    if (initialFiringMode === FIRING_MODES.SYNCHRONOUS && st.volleyLocked) {
      return false;
    }

    const weapon = getWeaponSpec(st.currentWeapon);
    const now = Date.now();
    if (now - lastShotTimeMs < weapon.cooldownMs) return false;
    if (initialMode === "solo" && !st.canShoot(5)) return false;
    if (st.getWeaponAmmo(weapon.id) <= 0) return false;

    lastShotTimeMs = now;
    const { velocity, angle, heading } = st.weaponConfig;
    const cappedVel = Math.min(velocity, st.getMaxVelocityCap());
    const dir = computeLaunchDirection(
      [localPos.x, localPos.y, localPos.z],
      angle,
      heading,
      null,
      topology,
    );
    updateBarrelAndAimArc();
    clearAimTargetMarker();
    const homing = st.consumeHeatGuidance();
    st.consumeWeaponAmmo(weapon.id);
    st.incrementShots();
    if (initialMode === "solo") st.consumeFuel(5);

    // Save last-shot tracer history line
    const posArr = lastShotTraceGeo.attributes.position.array;
    const copyLen = aimArcGeo.drawRange.count;
    for (let i = 0; i < copyLen * 3; i += 1) posArr[i] = aimArcPoints[i];
    lastShotTraceGeo.setDrawRange(0, copyLen);
    lastShotTraceGeo.attributes.position.needsUpdate = true;
    lastShotTraceLine.visible = st.tracersActive;

    triggerTalkingTankQuip(multiplayer.selfId, "fire");

    // In Synchronous Volley mode, lock order & wait for peers!
    if (initialFiringMode === FIRING_MODES.SYNCHRONOUS) {
      const order = {
        projectileId: `volley-${multiplayer.selfId}-${Date.now()}`,
        shooterId: multiplayer.selfId,
        weaponId: weapon.id,
        origin: [localPos.x, localPos.y, localPos.z],
        direction: dir,
        angleDeg: angle,
        headingDeg: heading,
        velocityPct: cappedVel,
        homing,
      };
      st.setVolleyLocked(true);
      multiplayer.broadcastVolleyLock(order);
      maybeExecuteHostVolley();
      return true;
    }

    const proj = physics.spawnProjectile({
      shooterId: multiplayer.selfId,
      weaponId: weapon.id,
      origin: [localPos.x, localPos.y, localPos.z],
      direction: dir,
      angleDeg: angle,
      headingDeg: heading,
      velocityPct: cappedVel,
      homing,
      players: getSimPlayersList(),
    });

    awaitingSettlement = true;
    settleHoldS = 0;
    audio?.playSFX?.("launch", { volume: 0.34 });

    if (isMultiplayer) {
      multiplayer.broadcastShot({
        projectileId: proj.id,
        weaponId: weapon.id,
        origin: [localPos.x, localPos.y, localPos.z],
        direction: dir,
        angleDeg: angle,
        headingDeg: heading,
        velocityPct: cappedVel,
        homing,
      });
    }
    return true;
  }

  /** Compute smart ballistic shot for a Scorched Earth AI bot personality */
  function computeBotShotOrder(bot) {
    const enemies = getSimPlayersList().filter((p) => p.alive && p.id !== bot.id);
    if (enemies.length === 0) return null;
    const target = enemies[Math.floor(Math.random() * enemies.length)];
    const dx = target.position[0] - bot.position[0];
    const dy = target.position[1] - bot.position[1];
    const dz = target.position[2] - bot.position[2];
    const dist = Math.max(4, Math.hypot(dx, dy, dz));
    const noise = bot.personality.accuracyNoise;
    const wind = physics.getWind();

    const up =
      topology === "terrain"
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(bot.position[0], bot.position[1], bot.position[2]).normalize();
    const toEnemy = new THREE.Vector3(
      dx - wind[0] * 0.45 + (Math.random() - 0.5) * dist * noise,
      dy,
      dz - wind[2] * 0.45 + (Math.random() - 0.5) * dist * noise,
    ).normalize();
    const lobDir = toEnemy.add(up.clone().multiplyScalar(0.82 + Math.random() * 0.25)).normalize();
    const prefs = bot.personality.preferredWeapons;
    const weaponId = prefs[Math.floor(Math.random() * prefs.length)] || "missile";
    const velPct = clamp(24 + dist * 0.88 + (Math.random() - 0.5) * 18 * noise, 20, 88);

    return {
      projectileId: `botshot-${bot.id}-${Date.now()}`,
      shooterId: bot.id,
      weaponId,
      origin: [...bot.position],
      direction: [lobDir.x, lobDir.y, lobDir.z],
      angleDeg: 50,
      headingDeg: 0,
      velocityPct: velPct,
      homing: false,
    };
  }

  function spawnPracticeBots(count) {
    for (const bot of bots) scene.remove(bot.visual.group);
    bots.length = 0;
    const n = clamp(Math.trunc(count), 0, 5);
    for (let i = 0; i < n; i += 1) {
      const slot = (i + 2) % 8;
      const spawn = physics.getSpawnForSlot(slot, 8);
      const personality = AI_PERSONALITIES[i % AI_PERSONALITIES.length];
      const color = TANK_PALETTE[(slot + 2) % TANK_PALETTE.length];
      const name = `${personality.name}-${i + 1}`;
      const visual = createArticulatedTankVisual(color, name, true);
      visual.group.position.set(spawn.position[0], spawn.position[1], spawn.position[2]);
      orientMeshOnWorld(visual.group, visual.group.position, topology, null, i * 1.1);
      scene.add(visual.group);

      const startShield = i % 2 === 1 ? "energy" : "none";
      const shieldHp = startShield === "energy" ? 65 : 0;
      visual.setShieldVisual(startShield, shieldHp);
      visual.updateNameplate(name, 100, shieldHp, shieldHp);

      bots.push({
        id: `bot-${i + 1}`,
        callsign: name,
        personality,
        colorHex: color,
        position: [...spawn.position],
        motion: { position: [...spawn.position] },
        hp: 100,
        shieldType: startShield,
        shieldHp,
        maxShieldHp: shieldHp,
        alive: true,
        respawnAtMs: 0,
        nextFireMs: Date.now() + 2600 + i * 1500,
        movePhase: i * 1.7,
        visual,
      });
    }
  }

  function updatePracticeBots(dt) {
    const now = Date.now();
    for (const bot of bots) {
      bot.visual.updateEffects(now * 0.001);
      if (!bot.alive) {
        if (initialFiringMode === FIRING_MODES.REALTIME && bot.respawnAtMs > 0 && now >= bot.respawnAtMs) {
          const spawn = physics.getSpawnForSlot(Math.floor(Math.random() * 8), 8);
          bot.position = [...spawn.position];
          bot.motion = { position: bot.position };
          bot.hp = 100;
          bot.alive = true;
          bot.visual.group.visible = true;
          bot.visual.group.position.set(spawn.position[0], spawn.position[1], spawn.position[2]);
          bot.visual.updateNameplate(bot.callsign, 100, bot.shieldHp, bot.maxShieldHp);
        }
        continue;
      }

      bot.motion = physics.stepTank(bot.motion, dt, { hasChute: true });
      bot.position = bot.motion.position;
      bot.visual.setParachuteVisible(bot.motion.chute);
      if (bot.motion.drowned) {
        damageBot(bot.id, 999, bot.id, "sea");
        continue;
      }
      bot.visual.group.position.set(bot.position[0], bot.position[1], bot.position[2]);
      orientMeshOnWorld(bot.visual.group, bot.visual.group.position, topology, null, bot.movePhase * 0.25);

      // Fire when it's the bot's turn (Turn-Based) OR periodically (Real-Time)
      const isBotsTurn =
        initialFiringMode === FIRING_MODES.TURN_BASED &&
        activeTurnId === bot.id &&
        !awaitingSettlement &&
        now >= botActAtMs;
      const shouldRealtimeFire =
        initialFiringMode === FIRING_MODES.REALTIME && now >= bot.nextFireMs;

      if ((isBotsTurn || shouldRealtimeFire) && store.getState().gameStatus === "playing") {
        bot.nextFireMs = now + 3800 + Math.random() * 2500;
        const ord = computeBotShotOrder(bot);
        if (ord) {
          bot.visual.showQuip(pickTalkingTankQuip("fire"));
          awaitingSettlement = true;
          settleHoldS = 0;
          physics.spawnProjectile({
            id: ord.projectileId,
            shooterId: ord.shooterId,
            weaponId: ord.weaponId,
            origin: ord.origin,
            direction: ord.direction,
            velocityPct: ord.velocityPct,
            players: getSimPlayersList(),
          });
          audio?.playSFX?.("launch", { volume: 0.24 });
        }
      }
    }
  }

  function updateLocalTank(dt) {
    const st = store.getState();
    if (!localTank || st.gameStatus !== "playing" || !st.alive) return;
    const keys = keysRef.current || {};
    const basis = computeCameraTangentBasis(localPos, camera, topology);
    const move = new THREE.Vector3();
    const canDrive =
      st.canMove() &&
      (initialFiringMode !== FIRING_MODES.TURN_BASED ||
        !activeTurnId ||
        activeTurnId === multiplayer.selfId ||
        getTurnParticipants().length <= 1);
    if (canDrive) {
      const forwardInput = clamp(
        (keys.w ? 1 : 0) - (keys.s ? 1 : 0) + (Number(keys.analogY) || 0),
        -1,
        1,
      );
      const rightInput = clamp(
        (keys.d ? 1 : 0) - (keys.a ? 1 : 0) + (Number(keys.analogX) || 0),
        -1,
        1,
      );
      if (Math.abs(forwardInput) > 1e-3) move.addScaledVector(basis.screenUp, forwardInput);
      if (Math.abs(rightInput) > 1e-3) move.addScaledVector(basis.screenRight, rightInput);
      if (move.lengthSq() > 1) move.normalize();
    }

    localTank = physics.stepTank(localTank, dt, {
      drive: move.toArray(),
      hasChute: st.getAccessoryCount("parachute") > 0,
    });
    localPos.fromArray(localTank.position);
    if (localTank.distance > 0) {
      st.consumeFuel(localTank.distance * 1.15);
      if (topology === "terrain") {
        localYaw = Math.atan2(move.x, move.z);
      } else {
        const frame = getWorldTangentFrame([localPos.x, localPos.y, localPos.z], topology);
        const fNorth = move.x * frame.north[0] + move.y * frame.north[1] + move.z * frame.north[2];
        const fEast = move.x * frame.east[0] + move.y * frame.east[1] + move.z * frame.east[2];
        if (Math.hypot(fNorth, fEast) > 1e-3) {
          localYaw = Math.atan2(fEast, fNorth);
        }
        if (!userControlsActive && !pointerOrbiting) {
          const camDist = clamp(camera.position.length(), controls.minDistance, controls.maxDistance);
          prevCamPos.copy(camera.position);
          camera.position.lerp(localPos.clone().normalize().multiplyScalar(camDist), clamp(dt * 3.8, 0.02, 0.25));
          parallelTransportCameraUp(camera, prevCamPos, camera.position);
          camera.lookAt(0, 0, 0);
        }
      }
    }
    if (localTank.usedChute) st.consumeParachute();
    if (st.parachuteOpen !== localTank.chute) st.setParachuteOpen(localTank.chute);
    localVisual.setParachuteVisible(localTank.chute);
    if (localTank.drowned || localTank.damage) {
      applyLocalDamage({
        damage: localTank.drowned ? 999 : localTank.damage,
        attackerId: multiplayer.selfId,
        weaponId: localTank.drowned ? "sea" : "fall",
        suicide: true,
        bypassShield: true,
      });
    }

    localVisual.group.position.copy(localPos);
    orientMeshOnWorld(localVisual.group, localPos, topology, null, localYaw);
    localVisual.setShieldVisual(st.shieldType, st.shieldHp);
    localVisual.updateNameplate(st.callsign, st.hp, st.shieldHp, st.maxShieldHp);
  }

  function syncDynamicCombatVisuals(dt, timeSec, viewFrameBundle = null) {
    // 1. Projectiles & Trails
    const activeProjs = physics.getProjectiles();
    const seenP = new Set();
    for (const p of activeProjs) {
      seenP.add(p.id);
      let entry = projectileMeshes.get(p.id);
      if (!entry) {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(p.isSubmunition ? 0.36 : 0.52, 12, 10),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(p.colorHex).multiplyScalar(3.2) }),
        );
        scene.add(mesh);

        const trailGeo = new THREE.BufferGeometry();
        trailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(42 * 3), 3));
        const trailLine = new THREE.Line(
          trailGeo,
          new THREE.LineBasicMaterial({ color: p.trailColorHex, transparent: true, opacity: 0.85 }),
        );
        trailLine.frustumCulled = false;
        scene.add(trailLine);
        entry = { mesh, trailLine, trailGeo };
        projectileMeshes.set(p.id, entry);
      }

      entry.mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
      const posArr = entry.trailGeo.attributes.position.array;
      const tLen = Math.min(42, p.trail.length);
      for (let i = 0; i < tLen; i += 1) {
        posArr[i * 3 + 0] = p.trail[i][0];
        posArr[i * 3 + 1] = p.trail[i][1];
        posArr[i * 3 + 2] = p.trail[i][2];
      }
      entry.trailGeo.setDrawRange(0, tLen);
      entry.trailGeo.attributes.position.needsUpdate = true;
    }
    for (const [id, entry] of projectileMeshes.entries()) {
      if (!seenP.has(id)) {
        scene.remove(entry.mesh);
        scene.remove(entry.trailLine);
        entry.mesh.geometry.dispose();
        entry.mesh.material.dispose();
        entry.trailGeo.dispose();
        entry.trailLine.material.dispose();
        projectileMeshes.delete(id);
      }
    }

    // 2. Flowing Napalm Pools
    const pools = physics.getNapalmPools();
    const seenN = new Set();
    for (const pool of pools) {
      seenN.add(pool.id);
      let mesh = napalmMeshes.get(pool.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(pool.radiusM * 0.55, 10, 8),
          new THREE.MeshBasicMaterial({ color: pool.colorHex, transparent: true, opacity: 0.82 }),
        );
        scene.add(mesh);
        napalmMeshes.set(pool.id, mesh);
      }
      mesh.position.set(pool.pos[0], pool.pos[1], pool.pos[2]);
      orientMeshOnWorld(mesh, mesh.position, topology);
      const pulse = 0.8 + Math.sin(timeSec * 14 + pool.pos[0]) * 0.22;
      mesh.scale.set(pulse, 0.45 * pulse, pulse);
    }
    for (const [id, mesh] of napalmMeshes.entries()) {
      if (!seenN.has(id)) {
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        napalmMeshes.delete(id);
      }
    }

    // 3. Plasma Laser Beams (ULG Optical Ablation color)
    const beams = physics.getLaserBeams();
    const seenL = new Set();
    for (const b of beams) {
      seenL.add(b.id);
      let entry = laserMeshes.get(b.id);
      if (!entry) {
        const start = new THREE.Vector3(...b.start);
        const end = new THREE.Vector3(...b.end);
        const dist = Math.max(0.5, start.distanceTo(end));
        const geo = new THREE.CylinderGeometry(0.28, 0.28, dist, 8);
        const mat = new THREE.MeshBasicMaterial({
          color: b.colorHex,
          transparent: true,
          opacity: 0.95,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(start).lerp(end, 0.5);
        mesh.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          end.clone().sub(start).normalize(),
        );
        scene.add(mesh);
        entry = { mesh, geo, mat };
        laserMeshes.set(b.id, entry);
      }
      entry.mat.opacity = clamp(1 - b.ageS / b.maxAgeS, 0, 1);
    }
    for (const [id, entry] of laserMeshes.entries()) {
      if (!seenL.has(id)) {
        scene.remove(entry.mesh);
        entry.geo.dispose();
        entry.mat.dispose();
        laserMeshes.delete(id);
      }
    }

    // 4. Pooled ULG 2.0 MLS-MPM Continuum Particles rendered purely from Read-Only ViewFrameDescriptor!
    const matTable = physics.getMaterialTable();
    const vfSnap = viewFrameBundle?.validation?.valid
      ? getInternalViewSnapshots(viewFrameBundle.descriptor)
      : null;
    const mpmOffset = viewFrameBundle?.mpmSlice?.offset ?? 0;
    const mpmCount = viewFrameBundle?.mpmSlice?.count ?? 0;

    if (vfSnap && mpmCount > 0) {
      const n = Math.ceil(Math.min(MAX_MPM_PARTICLES, mpmCount)
        * clamp(settings0.particleDensity ?? 1, 0.25, 1));
      ejectaInstanced.count = n;
      for (let i = 0; i < n; i += 1) {
        const idx = mpmOffset + Math.floor(i * mpmCount / n);
        const px = vfSnap.positions[idx * 3 + 0];
        const py = vfSnap.positions[idx * 3 + 1];
        const pz = vfSnap.positions[idx * 3 + 2];
        const r = vfSnap.radii[idx];
        const tempK = vfSnap.temperatures[idx];
        const phase = vfSnap.phases[idx];
        const matId = vfSnap.materialIds[idx];
        const matRow = matTable[matId] || matTable[0];

        const phaseScale =
          phase === ULG_PHASE_CODES.PLASMA
            ? 3.8
            : phase === ULG_PHASE_CODES.GAS
              ? 4.2
              : phase === ULG_PHASE_CODES.LIQUID
                ? 3.1
                : 2.75;
        const sc = Math.max(0.08, r * phaseScale);
        tmpVec.set(px, py, pz);
        tmpScale.set(sc, sc, sc);
        tmpMatrix.compose(tmpVec, tmpQuat, tmpScale);
        ejectaInstanced.setMatrixAt(i, tmpMatrix);
        tmpColor.setHex(computeUlgThermalColorHex(tempK, matRow, phase));
        if (phase === ULG_PHASE_CODES.PLASMA) tmpColor.multiplyScalar(2.4);
        ejectaInstanced.setColorAt(i, tmpColor);
      }
      ejectaInstanced.instanceMatrix.needsUpdate = true;
      if (ejectaInstanced.instanceColor) ejectaInstanced.instanceColor.needsUpdate = true;
    } else {
      ejectaInstanced.count = 0;
    }

    // 5. ULG 2.0 Helmholtz EOS Expanding Shockwave Fronts & Planck Blackbody Fireballs
    const activeFronts = physics.getShockFronts();
    const seenSF = new Set();
    for (let i = 0; i < activeFronts.length; i += 1) {
      const sf = activeFronts[i];
      seenSF.add(sf.id);
      let entry = shockFrontVisuals.get(sf.id);
      if (!entry) {
        const coreGeo = new THREE.SphereGeometry(1.0, 20, 14);
        const coreMat = new THREE.MeshBasicMaterial({
          color: sf.colorHex,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
        });
        const coreMesh = new THREE.Mesh(coreGeo, coreMat);
        scene.add(coreMesh);

        const ringGeo = new THREE.RingGeometry(0.94, 1.0, 72);
        const ringMat = new THREE.MeshBasicMaterial({
          color: sf.colorHex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
        });
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        scene.add(ringMesh);

        entry = { coreMesh, coreGeo, coreMat, ringMesh, ringGeo, ringMat };
        shockFrontVisuals.set(sf.id, entry);
      }

      const frac = clamp(sf.ageS / Math.max(0.05, sf.maxAgeS), 0, 1);
      const fade = Math.pow(1 - frac, 1.25);
      const coreR = Math.max(0.4, sf.radiusM * 0.72);
      const ringR = Math.max(0.7, sf.radiusM * 1.18);

      entry.coreMesh.position.set(sf.pos[0], sf.pos[1], sf.pos[2]);
      entry.coreMesh.scale.set(coreR, coreR, coreR);
      entry.coreMat.color.setHex(sf.colorHex);
      entry.coreMat.opacity = sf.isDirtAdd ? fade * 0.45 : fade * 0.82;

      entry.ringMesh.position.set(
        sf.pos[0] + sf.normal[0] * 0.32,
        sf.pos[1] + sf.normal[1] * 0.32,
        sf.pos[2] + sf.normal[2] * 0.32,
      );
      tmpVec.set(sf.normal[0], sf.normal[1], sf.normal[2]).normalize();
      entry.ringMesh.quaternion.setFromUnitVectors(tmpUpAxis, tmpVec);
      entry.ringMesh.scale.set(ringR, ringR, ringR);
      entry.ringMat.color.setHex(sf.colorHex).multiplyScalar(2.4);
      entry.ringMat.opacity = fade * 0.75;
    }
    for (const [id, entry] of shockFrontVisuals.entries()) {
      if (!seenSF.has(id)) {
        scene.remove(entry.coreMesh);
        scene.remove(entry.ringMesh);
        entry.coreGeo.dispose();
        entry.coreMat.dispose();
        entry.ringGeo.dispose();
        entry.ringMat.dispose();
        shockFrontVisuals.delete(id);
      }
    }

    // Shading varies with simulation time, but geometry stays on the
    // same waterline used for tank and debris contacts.
    if (seaMesh?.material.uniforms) seaMesh.material.uniforms.time.value = timeSec;
    if (blastFlashLight.intensity > 0.05) {
      blastFlashLight.intensity *= Math.exp(-7.5 * dt);
    } else {
      blastFlashLight.intensity = 0;
    }
  }

  function resetArenaRound({
    planetId = physics.getPlanetId(),
    mode = initialMode,
    seed = Date.now(),
    windVec = null,
    broadcast = true,
  } = {}) {
    roundEnded = false;
    awaitingSettlement = false;
    settleHoldS = 0;
    physics.reset({
      planetId,
      materialProfile,
      mode,
      seed,
      roomId: initialRoomId,
    });
    if (Array.isArray(windVec)) {
      physics.setWind(windVec);
    }
    store.getState().setWindVec(physics.getWind());
    for (const vis of buildingVisuals.values()) {
      scene.remove(vis.group);
      vis.dispose?.();
    }
    buildingVisuals.clear();
    for (const entry of shockFrontVisuals.values()) {
      scene.remove(entry.coreMesh);
      scene.remove(entry.ringMesh);
      entry.coreGeo.dispose();
      entry.coreMat.dispose();
      entry.ringGeo.dispose();
      entry.ringMat.dispose();
    }
    shockFrontVisuals.clear();
    ejectaInstanced.count = 0;
    rebuildWorldSurfaceGeometry();
    syncBuildingVisuals();
    syncTargetVisuals();
    syncFuelPodVisuals();
    store.getState().startGame();
    const slot = multiplayer.claimSpawnSlot();
    placeLocalPlayerAtSpawn(slot.slotIndex);
    localVisual.group.visible = true;
    respawnTargetMs = 0;
    if (botCount > 0) spawnPracticeBots(botCount);
    if (broadcast && isMultiplayer) {
      multiplayer.broadcastMatchReset({
        planetId,
        mode,
        firingMode: initialFiringMode,
        windVec: physics.getWind(),
        seed,
      });
    }
  }

  // Main Animation Loop
  const animate = () => {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);

    const nowMs = performance.now();
    const dt = clamp((nowMs - lastFrameMs) / 1000, 0, 0.14);
    lastFrameMs = nowMs;
    const timeSec = nowMs * 0.001;
    const st = store.getState();

    localVisual.updateEffects(timeSec);

    // Handle Realtime respawn countdown
    if (!st.alive && respawnTargetMs > 0 && st.gameStatus === "playing") {
      const remS = Math.max(0, Math.ceil((respawnTargetMs - Date.now()) / 1000));
      if (remS !== st.respawnCountdownS) st.setRespawnCountdown(remS);
      if (Date.now() >= respawnTargetMs) {
        respawnTargetMs = 0;
        st.respawnLocalPlayer();
        const slot = multiplayer.claimSpawnSlot();
        placeLocalPlayerAtSpawn(slot.slotIndex);
        localVisual.group.visible = true;
        if (isMultiplayer) {
          multiplayer.broadcastRespawn({
            position: [localPos.x, localPos.y, localPos.z],
            normal: topology === "terrain" ? [0, 1, 0] : [localPos.x / localPos.length(), localPos.y / localPos.length(), localPos.z / localPos.length()],
            hp: 100,
            fuel: 100,
            slotIndex: slot.slotIndex,
          });
        }
      }
    }

    // Solo out-of-fuel check
    if (initialMode === "solo" && st.fuel <= 0 && st.gameStatus === "playing") {
      st.defeatSuffered();
      audio?.stopMusic?.();
      audio?.playMusic?.("defeat");
      if (typeof onDefeat === "function") onDefeat("outOfFuel");
    }

    if (st.gameStatus === "playing") {
      accumulatedTime += dt;
      while (accumulatedTime >= PHYSICS_DT) {
        updateLocalTank(PHYSICS_DT);
        if (bots.length > 0) updatePracticeBots(PHYSICS_DT);
        stepRes = physics.step(PHYSICS_DT, { players: getSimPlayersList() });
        accumulatedTime -= PHYSICS_DT;
      }
      updateBarrelAndAimArc();
      const simPlayers = getSimPlayersList();

      // Turn-Based turn countdown & post-shot settlement advancement
      if (initialFiringMode === FIRING_MODES.TURN_BASED) {
        if (awaitingSettlement) {
          if (stepRes?.isSettled) {
            settleHoldS += dt;
            if (settleHoldS >= 0.75) {
              awaitingSettlement = false;
              settleHoldS = 0;
              advanceNextTurn();
            }
          } else {
            settleHoldS = 0;
          }
        } else {
          const rem = Math.max(0, Math.ceil((turnDeadlineMs - Date.now()) / 1000));
          if (rem !== st.turnSecondsLeft) st.setTurnSecondsLeft(rem);
          if (Date.now() >= turnDeadlineMs && getTurnParticipants().length > 1) {
            advanceNextTurn();
          }
        }
      } else if (initialFiringMode === FIRING_MODES.SYNCHRONOUS && awaitingSettlement) {
        if (stepRes?.isSettled) {
          settleHoldS += dt;
          if (settleHoldS >= 0.8) {
            awaitingSettlement = false;
            settleHoldS = 0;
          }
        }
      }

      if (physics.getTerrainVersion() !== lastAppliedTerrainVersion || (physics.getCraters().length > 0 && nowMs - lastSurfaceUpdate > 500)) {
        rebuildWorldSurfaceGeometry();
      }
      if (physics.getBuildingVersion() !== lastAppliedBuildingVersion) {
        syncBuildingVisuals();
      }

      // Smoothly interpolate remote multiplayer tanks
      for (const entry of remoteVisuals.values()) {
        entry.visual.updateEffects(timeSec);
        entry.currentPos.lerp(entry.targetPos, clamp(dt * 12, 0.08, 0.55));
        entry.visual.group.position.copy(entry.currentPos);
        orientMeshOnWorld(entry.visual.group, entry.visual.group.position, topology, null, 0);
        const rDir = computeLaunchDirection(
          [entry.currentPos.x, entry.currentPos.y, entry.currentPos.z],
          entry.angle,
          entry.heading,
          null,
          topology,
        );
        const lDir = entry.visual.group
          .worldToLocal(entry.visual.group.position.clone().add(new THREE.Vector3(rDir[0], rDir[1], rDir[2])))
          .normalize();
        entry.visual.aimBarrelLocal(lDir);
      }

      for (const mesh of fuelPodMeshes.values()) {
        if (mesh.visible) mesh.rotateY(dt * 1.9);
      }

      // Build validated read-only ULG 2.0 ViewFrameDescriptor whenever MPM particles are active OR on telemetry cadence
      const needTelemetry = nowMs - lastTelemetryPushMs > 250;
      const hasLiveMpm = (stepRes?.activeEjecta || 0) > 0;
      let viewFrameBundle = null;
      if (hasLiveMpm || needTelemetry) {
        viewFrameBundle = physics.buildReadOnlyViewFrame({
          players: simPlayers,
          camera: {
            position: [camera.position.x, camera.position.y, camera.position.z],
            target:
              topology === "terrain"
                ? [controls.target.x, controls.target.y, controls.target.z]
                : [0, 0, 0],
            up: [camera.up.x, camera.up.y, camera.up.z],
            fovYDeg: camera.fov,
            near: camera.near,
            far: camera.far,
          },
        });
        lastViewFrameValid = Boolean(viewFrameBundle.validation?.valid);
      }

      syncDynamicCombatVisuals(dt, timeSec, viewFrameBundle);

      // Action Follow-Cam when a projectile is soaring (never fight active user drag)
      const projs = physics.getProjectiles();
      if (followCamEnabled && projs.length > 0 && !userControlsActive && !pointerOrbiting) {
        const lead = projs[0];
        if (topology === "terrain") {
          tmpVec.set(lead.pos[0], Math.max(2, lead.pos[1]), lead.pos[2]);
          controls.target.lerp(tmpVec, clamp(dt * 3.5, 0.04, 0.16));
        } else {
          const camDist = clamp(camera.position.length(), controls.minDistance, controls.maxDistance);
          prevCamPos.copy(camera.position);
          tmpVec.set(lead.pos[0], lead.pos[1], lead.pos[2]).normalize().multiplyScalar(camDist);
          camera.position.lerp(tmpVec, clamp(dt * 2.2, 0.02, 0.1));
          parallelTransportCameraUp(camera, prevCamPos, camera.position);
          camera.lookAt(0, 0, 0);
        }
      }

      if (aimTargetMarker.visible) {
        const pulse = 1 + Math.sin(timeSec * 6.5) * 0.12;
        aimTargetMarker.scale.set(pulse, pulse, 1);
      }

      // Apply micro impact camera shake
      if (shakeIntensity > 0.01) {
        camera.position.x += (Math.random() - 0.5) * shakeIntensity;
        camera.position.y += (Math.random() - 0.5) * shakeIntensity;
        shakeIntensity *= Math.exp(-7.0 * dt);
      }

      // Push local pose to PeerCompute
      const norm = topology === "terrain" ? [0, 1, 0] : [localPos.x / localPos.length(), localPos.y / localPos.length(), localPos.z / localPos.length()];
      multiplayer.updateLocalPose({
        callsign: st.callsign,
        colorHex: st.playerColorHex,
        position: [localPos.x, localPos.y, localPos.z],
        normal: norm,
        angle: st.weaponConfig.angle,
        heading: st.weaponConfig.heading,
        velocity: st.weaponConfig.velocity,
        weaponId: st.currentWeapon,
        hp: st.hp,
        maxHp: st.maxHp,
        shieldType: st.shieldType,
        shieldHp: st.shieldHp,
        maxShieldHp: st.maxShieldHp,
        parachuteOpen: st.parachuteOpen,
        alive: st.alive,
        fuel: st.fuel,
        cash: st.cash,
        kills: st.kills,
        deaths: st.deaths,
        shots: st.shots,
        score: st.getCurrentScore(),
        roundWins: st.roundWins,
      });

      // Push ULG 2.0 telemetry & read-only ViewFrame validation (~4 Hz)
      if (needTelemetry) {
        lastTelemetryPushMs = nowMs;
        st.setUlgTelemetry({
          ...physics.getTelemetry(),
          fromUlgmb01: Boolean(materialProfile?.fromUlgmb01),
          bankSha256Short: materialProfile?.bankSha256Hex?.slice(0, 12) || null,
          viewFrameValid: lastViewFrameValid,
        });
        if (gpuAccel) st.setGpuStats(gpuAccel.getStats());
      }
    }

    controls.update();
    fillLight.position.copy(camera.position).setLength(40).addScaledVector(camera.up, 54);
    composer.render();
  };

  const handleResize = () => {
    if (disposed || !container) return;
    const w = Math.max(320, container.clientWidth || window.innerWidth);
    const h = Math.max(240, container.clientHeight || window.innerHeight);
    const previousDistance = defaultDistance();
    camera.aspect = w / h;
    if (topology === "sphere") {
      controls.maxDistance = Math.max(120, defaultDistance() * 1.15);
      camera.position.setLength(camera.position.length() * defaultDistance() / previousDistance);
      controls.handleResize();
    }
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
  };
  window.addEventListener("resize", handleResize);

  // Async initialization
  (async () => {
    try {
      materialProfile = await resolvePlanetMaterialProfile(initialPlanetId);
      if (disposed) return;
      worldMat.metalness = clamp(Number(materialProfile.material.metallic) * 0.36, 0.06, 0.4);
      worldMat.roughness = clamp(Number(materialProfile.material.roughness), 0.52, 0.9);
      physics.reset({
        planetId: materialProfile.preset.id,
        materialProfile,
        mode: initialMode,
        roomId: initialRoomId,
        seed: options.seed || 20261222,
      });
      store.getState().setWindVec(physics.getWind());
      gpuAccel?.uploadMaterialProfile?.(materialProfile);
      rebuildWorldSurfaceGeometry();
      syncBuildingVisuals();
      syncTargetVisuals();
      syncFuelPodVisuals();
    } catch {
      rebuildWorldSurfaceGeometry();
      syncBuildingVisuals();
      syncTargetVisuals();
      syncFuelPodVisuals();
    }

    if (disposed) return;

    // Probe optional WebGPU shockwave accelerator in parallel so GPU/SwiftShader
    // adapter queries never block PeerCompute multiplayer connection or spawning.
    createUlgWebGpuAccelerator()
      .then((accel) => {
        if (disposed) {
          accel?.destroy?.();
          return;
        }
        gpuAccel = accel;
        if (materialProfile) gpuAccel.uploadMaterialProfile?.(materialProfile);
        store.getState().setGpuStats(accel.getStats());
      })
      .catch(() => {
        gpuAccel = null;
      });

    if (isMultiplayer) {
      const conn = await multiplayer.connect({
        roomId: initialRoomId,
        planetId: initialPlanetId,
        mode: initialMode,
        firingMode: initialFiringMode,
        totalRounds: store.getState().totalRounds,
        worldRotation: store.getState().worldRotation,
        talkingTanks: store.getState().talkingTanks,
        callsign: initialCallsign,
        colorHex: initialColorHex,
        relayUrl,
      });
      if (!disposed) {
        placeLocalPlayerAtSpawn(conn.spawnSlotIndex);
        activeTurnId = conn.matchConfig.activeTurnPeerId || multiplayer.selfId;
        turnDeadlineMs = Date.now() + 25_000;
        store.getState().setActiveTurn({
          peerId: activeTurnId,
          name: resolveParticipantName(activeTurnId),
          secondsLeft: 25,
        });
      }
    } else {
      placeLocalPlayerAtSpawn(0);
    }

    if (!disposed && botCount > 0) {
      spawnPracticeBots(botCount);
    }
  })();

  function zoomCamera(scaleFactor = 1.0) {
    const f = clamp(Number(scaleFactor) || 1.0, 0.5, 2.0);
    if (topology === "terrain") {
      const offset = camera.position.clone().sub(controls.target);
      const nextLen = clamp(offset.length() * f, controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target).add(offset.normalize().multiplyScalar(nextLen));
    } else {
      const nextLen = clamp(camera.position.length() * f, controls.minDistance, controls.maxDistance);
      camera.position.setLength(nextLen);
    }
    controls.update();
    camera.updateMatrixWorld(true);
    return camera.position.length();
  }

  function getScreenPointForTarget(angleOffsetRad = 0.42) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    camera.updateMatrixWorld(true);
    // Choose a clearly visible surface point offset across the front hemisphere from the local tank
    const camDir = camera.position.clone().normalize();
    const basis = computeCameraTangentBasis(localPos, camera, topology);
    const sampleDir =
      topology === "terrain"
        ? null
        : camDir
            .clone()
            .addScaledVector(basis.screenRight, Math.sin(angleOffsetRad))
            .addScaledVector(basis.screenUp, 0.18)
            .normalize();
    let worldPoint;
    if (topology === "terrain") {
      const tx = clamp(localPos.x + 14, -TERRAIN_HALF_SPAN_M * 0.7, TERRAIN_HALF_SPAN_M * 0.7);
      const tz = clamp(localPos.z - 10, -TERRAIN_HALF_SPAN_M * 0.7, TERRAIN_HALF_SPAN_M * 0.7);
      const surf = physics.sampleTerrainAtXZ(tx, tz, { includeBuildings: true });
      worldPoint = new THREE.Vector3(tx, surf.surfaceY, tz);
    } else {
      const surf = physics.sampleSurfaceAtDirection([sampleDir.x, sampleDir.y, sampleDir.z], { includeBuildings: false });
      worldPoint = sampleDir.clone().multiplyScalar(surf.groundRadius ?? surf.radius);
    }
    const projected = worldPoint.clone().project(camera);
    if (projected.z < -1 || projected.z > 1) return null;
    return {
      clientX: rect.left + ((projected.x + 1) * 0.5) * rect.width,
      clientY: rect.top + ((1 - projected.y) * 0.5) * rect.height,
      worldPoint: [worldPoint.x, worldPoint.y, worldPoint.z],
    };
  }

  // Debug & E2E inspection hook
  if (typeof window !== "undefined") {
    const debugHandle = {
      getSnapshot: () => ({
        peerId: multiplayer.selfId,
        roomId: multiplayer.getStatus().roomId,
        connected: multiplayer.getStatus().connected,
        transport: multiplayer.getStatus().transport,
        remotePeerCount: multiplayer.getStatus().remotePeerCount,
        totalPlayers: multiplayer.getStatus().totalPlayers,
        planetId: physics.getPlanetId(),
        topology: physics.getTopology(),
        craterCount: physics.getCraters().length,
        intactBuildings: physics.getBuildings().filter((b) => b.intactFloors > 0).length,
        totalBuildings: physics.getBuildings().length,
        windVec: physics.getWind(),
        projectileCount: physics.getProjectiles().length,
        aliveTargets: physics.getTargets().filter((t) => t.alive).length,
        localPos: [localPos.x, localPos.y, localPos.z],
        hp: store.getState().hp,
        shieldHp: store.getState().shieldHp,
        cash: store.getState().cash,
        fuel: store.getState().fuel,
        kills: store.getState().kills,
        shots: store.getState().shots,
        ulgTelemetry: physics.getTelemetry(),
        mpmStats: physics.getMpmStats(),
        activeShockFronts: physics.getShockFronts().length,
        viewFrameValid: lastViewFrameValid,
        gpuStats: gpuAccel?.getStats?.() || null,
        fromUlgmb01: Boolean(materialProfile?.fromUlgmb01),
        bankSha256: materialProfile?.bankSha256Hex || null,
      }),
      getAimState: () => {
        const st = store.getState();
        return {
          weaponId: st.currentWeapon,
          weaponConfig: { ...st.weaponConfig },
          maxVelocityCap: st.getMaxVelocityCap(),
          lastAimTarget: lastAimTarget ? { ...lastAimTarget } : null,
          landingPos: lastLandingPos ? [...lastLandingPos] : null,
          arcPointsCount: lastArcPointsCount,
          cameraPos: [camera.position.x, camera.position.y, camera.position.z],
          cameraUp: [camera.up.x, camera.up.y, camera.up.z],
          cameraDist: camera.position.length(),
          followCam: followCamEnabled,
          shots: st.shots,
          localPos: [localPos.x, localPos.y, localPos.z],
        };
      },
      aimAtWorldPoint: (pt) => aimAtWorldPoint(pt, "debug"),
      getScreenPointForTarget: (offsetRad) => getScreenPointForTarget(offsetRad),
      zoomCamera: (factor) => zoomCamera(factor),
      fireWeapon: () => fireLocalWeapon(),
      setAim: ({ velocity, angle, heading } = {}) => {
        const st = store.getState();
        if (Number.isFinite(velocity)) st.setVelocity(velocity);
        if (Number.isFinite(angle)) st.setAngle(angle);
        if (Number.isFinite(heading)) st.setHeading(heading);
      },
      sendChat: (text) => multiplayer.sendChatMessage(text),
      selectWeapon: (id) => {
        if (WEAPON_CATALOG[id]) store.getState().setWeapon(id);
      },
      buyWeapon: (id) => store.getState().buyWeapon(id),
      activateShield: (id) => {
        const res = store.getState().activateShield(id);
        if (res && isMultiplayer) multiplayer.broadcastShieldUpdate(res);
        return res;
      },
      openShop: () => {
        store.getState().setGameStatus("shop");
        if (isMultiplayer) multiplayer.broadcastPhaseChange({ matchPhase: "shop" });
      },
      getBuildingVisualStates: () =>
        physics.getBuildings().map((b) => {
          const vis = buildingVisuals.get(b.id);
          const worldUp = new THREE.Vector3(0, 1, 0);
          if (vis) worldUp.applyQuaternion(vis.group.quaternion).normalize();
          const expectedUp = Array.isArray(b.normal)
            ? new THREE.Vector3(b.normal[0], b.normal[1], b.normal[2]).normalize()
            : Array.isArray(b.dir)
              ? new THREE.Vector3(b.dir[0], b.dir[1], b.dir[2]).normalize()
              : new THREE.Vector3(0, 1, 0);
          return {
            id: b.id,
            topology: b.topology,
            floors: b.floors,
            intactFloors: b.intactFloors,
            baseRadius: b.baseRadius ?? null,
            worldUp: [worldUp.x, worldUp.y, worldUp.z],
            expectedUp: [expectedUp.x, expectedUp.y, expectedUp.z],
            alignmentDot: worldUp.dot(expectedUp),
          };
        }),
      resetRound: () => resetArenaRound(),
    };
    window.__goBallisticDebug = debugHandle;
    window.__obliterateDebug = debugHandle;
  }

  animate();

  return {
    fireLocalWeapon,
    resetArenaRound,
    activateLocalShield: (accId) => {
      const res = store.getState().activateShield(accId);
      if (res) {
        localVisual.setShieldVisual(res.shieldType, res.shieldHp);
        audio?.playSFX?.("hit", { volume: 0.22 });
        if (isMultiplayer) multiplayer.broadcastShieldUpdate(res);
      }
      return res;
    },
    toggleFollowCam: () => {
      followCamEnabled = !followCamEnabled;
      return followCamEnabled;
    },
    focusLocalTank: () => {
      if (topology === "terrain") {
        controls.target.copy(localPos);
        controls.update();
      } else {
        frameCameraOverSpherePoint(localPos, defaultDistance(), true);
        controls.update();
      }
    },
    zoomCamera,
    aimAtWorldPoint,
    clearAimTargetMarker,
    sendChatMessage: (text) => multiplayer.sendChatMessage(text),
    getMultiplayer: () => multiplayer,
    getPhysics: () => physics,
    dispose: async () => {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleResize);
      controls.removeEventListener("start", handleControlsStart);
      controls.removeEventListener("end", handleControlsEnd);
      pointerController.dispose();
      for (const vis of buildingVisuals.values()) {
        scene.remove(vis.group);
        vis.dispose?.();
      }
      buildingVisuals.clear();
      for (const entry of shockFrontVisuals.values()) {
        scene.remove(entry.coreMesh);
        scene.remove(entry.ringMesh);
        entry.coreGeo.dispose();
        entry.coreMat.dispose();
        entry.ringGeo.dispose();
        entry.ringMat.dispose();
      }
      shockFrontVisuals.clear();
      controls.dispose();
      gpuAccel?.destroy?.();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      for (const pass of composer.passes) pass.dispose?.();
      composer.dispose();
      sky.dispose();
      noise.dispose();
      biomeTex?.dispose();
      scene.traverse((node) => {
        node.geometry?.dispose();
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of materials) {
          mat?.map?.dispose();
          mat?.dispose();
        }
      });
      ejectaInstanced.dispose();
      renderer.dispose();
      if (typeof window !== "undefined") {
        if (window.__goBallisticDebug) delete window.__goBallisticDebug;
        if (window.__obliterateDebug) delete window.__obliterateDebug;
      }
      await multiplayer.disconnect().catch(() => {});
    },
  };
}
