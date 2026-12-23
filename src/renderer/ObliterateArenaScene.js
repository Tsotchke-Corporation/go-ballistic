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

import { FUEL_START } from "../constants/gameplay.js";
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
  forecastSamples,
  getWorldTangentFrame,
  solveUlgAimForTarget,
  trackUlgAim,
} from "../engine/ulgAimSolver.js";
import {
  createArenaPointerController,
  parallelTransportCameraUp,
} from "./arenaInputController.js";
import { computeUlgThermalColorHex } from "../engine/ulgMpmBlastEngine.js";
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
import { createBiomeSurfaceTexture, createFresnelAtmosphereMesh } from "./proceduralVisuals.js";
import { createArticulatedTankVisual } from "./tankModel.js";
import { createDestructibleBuildingVisual, createWreckageView, disposeBuildingAssets } from "./buildingModels.js";
import { createDebrisView } from "./debrisView.js";
import { createFloraView } from "./floraView.js";
import { createWaterView } from "./waterView.js";
import { createWaterSim, waterSphere } from "../engine/ulgHydrology.js";
import { createGpuDebris } from "../engine/ulgGpuDebris.js";
import { cellBox, structureFrame, toWorld } from "../engine/ulgStructures.js";
import {
  TANK_PARTS,
  createTankMechanics,
  damageTankMechanics,
  decodeMechanics,
  encodeMechanics,
  gunState,
  scorchTank,
  stepTankMechanics,
} from "../engine/ulgTankMechanics.js";
import {
  createFuelPodVisual,
  createLaserVisual,
  createMunitionVisual,
  createTargetVisual,
} from "./propModels.js";
import { createBlastEffects } from "./blastEffects.js";
import { PARTICLE, createParticleField } from "./particleField.js";
import { createPlanetSurface } from "./planetSurface.js";
import { createShockGradePass } from "./postEffects.js";
import { createThermalPalette } from "./thermalPalette.js";
import { createResolutionGovernor, detectGraphicsTier } from "./graphicsQuality.js";
import {
  MAX_WAVES,
  SUN_DIRECTION,
  createCloudShell,
  createCrustMaterial,
  createNoiseField,
  createOrbitalSky,
  createSceneEnvironment,
  createSea,
  soilColor,
  MAX_VENTS,
  createWorldUniforms,
} from "./orbitalMaterials.js";

// A shell can loop the planet for 24 s. Play moves on while it is still up.
const MAX_SETTLE_WAIT_S = 12;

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
  onContextLost = null,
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
  let settleWaitS = 0;
  let weaponStatus = "";
  let hasActed = false;
  const openedAtMs = performance.now();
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
  let localMech = createTankMechanics();
  let lastHullHp = 100;
  const driveDir = new THREE.Vector3();
  let gpuDebris = null;
  let solidsVersion = -1;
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
    // A shared clock, so everyone in the room sees the same eruption.
    worldClock: () => Date.now() / 1000,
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
    // A falling piece wrecked another building. Whoever fired the shot tells the
    // room, so every peer ends up with the same skyline.
    onBuildingBroken: ({ row, shooterId }) => {
      if (isMultiplayer && shooterId === multiplayer.selfId) multiplayer.broadcastBuildingDamage([row]);
    },
    onDebrisHit: ({ id, shooterId, momentum, dir }) => {
      const damage = Math.round(clamp(momentum / 260, 4, 65));
      const knockback = dir.map((v) => v * clamp(momentum / 9000, 0.4, 4));
      if (id === multiplayer.selfId) {
        applyLocalDamage({ damage, attackerId: shooterId, weaponId: "debris", suicide: shooterId === id, knockback });
      } else if (id.startsWith("bot-")) damageBot(id, damage, shooterId, "debris", knockback);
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

  const defaultDistance = () => PLANET_RADIUS_M + Math.max(36, 34 / camera.aspect);

  const camera = new THREE.PerspectiveCamera(60, width / height, 0.5, 1600);
  if (topology === "terrain") {
    camera.position.set(0, 38, 62);
    camera.lookAt(0, 4, 0);
  } else {
    camera.position.set(0, 14, defaultDistance());
    camera.lookAt(0, 0, 0);
  }

  const renderer = new THREE.WebGLRenderer({
    antialias: false, // the composer's target is multisampled instead
    powerPreference: "high-performance",
  });
  const tier = detectGraphicsTier(renderer);
  const pixelRatio = Math.min((window.devicePixelRatio || 1) * tier.density, tier.maxPixelRatio);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = tier.name === "low" ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);
  // A driver reset or a phone waking up can drop the GPU context. Without this
  // the arena stays black until the player reloads by hand.
  const handleContextLost = (event) => {
    event.preventDefault();
    if (!disposed) onContextLost?.();
  };
  renderer.domElement.addEventListener("webglcontextlost", handleContextLost);

  // Post-processing: Cinematic UnrealBloomPass (or Retro Pixelation if user chose pixelSize > 1)
  const settings0 = options.settings || {};
  const useRetroPixelation = Boolean(settings0.postProcessing) && (settings0.pixelSize || 1) > 2;
  const plainRender = tier.name === "low" && !useRetroPixelation;
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(
    width * pixelRatio, height * pixelRatio,
    { type: THREE.HalfFloatType, samples: useRetroPixelation ? 0 : tier.samples },
  ));
  const shockPass = createShockGradePass();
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
      0.42, // strength
      0.55, // radius
      1.0, // threshold: only light sources, never sunlit paint
    );
    composer.addPass(bloomPass);
    composer.addPass(shockPass.pass);
  }
  composer.addPass(new OutputPass());
  const governor = createResolutionGovernor({
    minimum: tier.minimumRatio,
    initial: pixelRatio,
    apply: (ratio) => {
      renderer.setPixelRatio(ratio);
      composer.setPixelRatio(ratio);
    },
  });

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
    controls.keys = ["", "", ""]; // A, S and D drive the tank
    controls.minDistance = PLANET_RADIUS_M + 9;
    controls.maxDistance = Math.max(PLANET_RADIUS_M * 5, defaultDistance() * 1.15);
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
  const sky = createOrbitalSky(renderer, preset0, noise, physics.getSpawnForSlot(0, 8).normal, tier.sky);
  scene.background = sky.texture;
  const environment = createSceneEnvironment(renderer, preset0);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.75;
  const thermal = createThermalPalette();
  const world = createWorldUniforms(noise, thermal, preset0);
  physics.setBlastDetail(tier.blastDetail);
  const particles = createParticleField({
    capacity: tier.particles, thermal, gravityMS2: physics.getSurfaceGravity(),
  });
  scene.add(particles.mesh);
  const blastFx = createBlastEffects({ scene, thermal, tier, particles });
  const groundColor = soilColor(preset0);

  // Rich Three-Point + Ambient + Hemisphere + Dynamic Blast Flash Lighting
  const ambientLight = new THREE.AmbientLight(0xacc9ff, 0.28);
  scene.add(ambientLight);
  const fillLight = new THREE.DirectionalLight(0xd0e6ff, 0.95);
  scene.add(fillLight);

  const hemiLight = new THREE.HemisphereLight(
    preset0.atmosphereHex || 0x8ec5ff,
    preset0.baseColorHex || 0x263244,
    0.5,
  );
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffe9c9, 3.2);
  sunLight.position.copy(SUN_DIRECTION).multiplyScalar(PLANET_RADIUS_M * 3);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(tier.shadowMap, tier.shadowMap);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = PLANET_RADIUS_M * 5;
  const sc = topology === "terrain" ? 56 : PLANET_RADIUS_M + 14;
  sunLight.shadow.camera.left = -sc;
  sunLight.shadow.camera.right = sc;
  sunLight.shadow.camera.top = sc;
  sunLight.shadow.camera.bottom = -sc;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.05;
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(preset0.atmosphereHex || 0x38bdf8, 1.9);
  rimLight.position.set(-45, 20, -40);
  scene.add(rimLight);

  const blastFlashLight = new THREE.PointLight(0xffaa33, 0, 48, 1.6);
  scene.add(blastFlashLight);

  // 3. World Geometry (Sphere OR Worms-3D Terrain + Shimmering Sea)
  const biomeTex = topology === "terrain" ? createBiomeSurfaceTexture(preset0.biome) : null;
  const worldMat = topology === "terrain"
    ? new THREE.MeshStandardMaterial({ vertexColors: true, map: biomeTex, roughness: 0.62, metalness: 0.25 })
    : createCrustMaterial(preset0, world, { bump: tier.bump });

  let worldGeo;
  let worldMesh;
  let surface = null;
  let clouds = null;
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
    worldMat.color.copy(soilColor(preset0));
    if (Number.isFinite(preset0.seaRadius)) {
      seaMesh = createSea(preset0, world);
      scene.add(seaMesh);
    }
    surface = createPlanetSurface({ physics, segments: tier.faceSegments, material: worldMat, seaMesh });
    worldMesh = surface.mesh;
    scene.add(worldMesh);
    clouds = tier.clouds ? createCloudShell(preset0, world, PLANET_RADIUS_M + 19) : null;
    if (clouds) scene.add(clouds);

    atmoMesh = createFresnelAtmosphereMesh(
      PLANET_RADIUS_M * 1.16,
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
  const maxArcSamples = topology === "terrain" ? 64 : forecastSamples(physics);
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
  lastShotTraceGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(maxArcSamples * 3), 3));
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
  const wreckage = createWreckageView(scene, buildingVisuals);
  const debrisView = createDebrisView({ scene, thermal, preset: preset0 });
  const flora = topology === "sphere"
    ? createFloraView({ scene, physics, preset: preset0, tier, particles, hasAtmosphere: preset0.maxWindMS > 0, waterAt: (n) => waterSim?.depthAt(n) ?? 0 })
    : null;
  let waterSim = null;
  let waterView = null;
  const settledCraters = new Set();

  /** Lay out rivers and woods for the current round. */
  function rebuildLandscape() {
    if (!flora) return;
    if (waterView) { scene.remove(waterView.mesh); waterView.dispose(); }
    waterSim = waterView = null;
    const craters = physics.getCraters().filter((c) => c.dir);
    const hydrology = physics.getHydrology();
    if (hydrology?.fluid.flow) {
      waterSim = createWaterSim({
        hydrology, seaRadius: Number.isFinite(preset0.seaRadius) ? preset0.seaRadius : null, gravityMS2: physics.getSurfaceGravity(),
        sampleGround: (n) => physics.sampleSurfaceAtDirection(n).groundRadius,
      });
      waterSim.reset(craters);
      waterView = createWaterView({ sim: waterSim, shared: world });
      waterView.update();
      scene.add(waterView.mesh);
    }
    settledCraters.clear();
    for (const c of craters) settledCraters.add(c.id);
    flora.rebuild();
  }

  /** Craters and mounds reroute water, boil it and flatten the woods. */
  function reshapeLandscape() {
    if (!flora) return;
    for (const c of physics.getCraters()) {
      if (settledCraters.has(c.id) || !c.dir) continue;
      settledCraters.add(c.id);
      flora.hit(c);
      if (!waterSim) continue;
      waterSim.refreshGround(c.dir, c.radiusM);
      if (c.isDirtAdd) continue;
      const boiled = waterSim.boil(c.dir, c.radiusM * 0.7);
      if (boiled < 0.3 || waterSim.kind === "lava") continue;
      const r = physics.sampleSurfaceAtDirection(c.dir).baseRadius;
      for (let i = 0; i < Math.min(46, 10 + boiled * 5); i += 1) {
        const at = c.dir.map((v) => v * r + (Math.random() - 0.5) * c.radiusM * 1.3);
        particles.emit({ pos: at, vel: c.dir.map((v) => v * (2 + Math.random() * 5) + (Math.random() - 0.5) * 3), life: 1.6 + Math.random() * 2, size: 0.7, endSize: 2.8 + Math.random() * 1.6, color: [0.78, 0.84, 0.88], lift: 1.6 });
      }
    }
  }

  const bombGeo = new THREE.IcosahedronGeometry(1, 1);
  const bombMat = new THREE.MeshBasicMaterial();
  const bombs = new THREE.InstancedMesh(bombGeo, bombMat, 32);
  bombs.count = 0;
  bombs.frustumCulled = false;
  bombs.raycast = () => {};
  bombs.setColorAt(0, new THREE.Color());
  scene.add(bombs);
  const rumbling = new Set();
  let ashClock = 0;

  /** Glowing vents, ash columns and the bombs thrown by live volcanoes. */
  function drawVolcanoes(dt, timeSec) {
    if (topology !== "sphere") return;
    ashClock += dt;
    const puff = ashClock > 0.045;
    if (puff) ashClock = 0;
    const row = physics.getMaterial();
    physics.getVolcanoes().slice(0, MAX_VENTS).forEach((v, i) => {
      const icy = v.melt === "brine";
      world.vents.value[i].set(...v.dir, v.radiusM);
      world.ventState.value[i].set(v.activity, v.pressure, v.ventM / v.radiusM, icy ? 1 : 0);
      const vent = v.dir.map((x) => x * (PLANET_RADIUS_M + v.heightM));
      if (v.activity > 0.2 && !rumbling.has(v.id)) {
        rumbling.add(v.id);
        const far = camera.position.distanceTo(tmpVec.fromArray(vent));
        const loud = clamp(1.3 - far / 90, 0, 1);
        shakeIntensity = Math.max(shakeIntensity, loud * 0.9);
        audio?.playSFX?.("explosion-large", { volume: 0.3 * loud });
      } else if (v.activity < 0.05) rumbling.delete(v.id);
      if (!puff || (v.activity < 0.05 && Math.random() > v.pressure * 0.12)) return;
      const near = () => (Math.random() - 0.5) * v.ventM;
      const up = (speed, spread) => v.dir.map((x) => x * speed + (Math.random() - 0.5) * spread);
      const power = v.activity;
      const smoke = icy ? [0.74, 0.86, 0.94] : [0.115, 0.1, 0.095];
      particles.emit({ pos: vent.map((x) => x + near()), vel: up(2 + power * 13, 2 + power * 2.5), life: 2.6 + power * 2.6, size: 0.9, endSize: 2.4 + power * 5, color: smoke, tempK: icy ? 0 : 900 + power * 900, lift: 0.8 + power });
      if (power > 0.15 && !icy) {
        for (let k = 0; k < 3; k += 1) particles.emit({ pos: vent.map((x) => x + near() * 0.6), vel: up(7 + power * 11, 6), life: 1.1 + Math.random(), size: 0.16, endSize: 0.05, tempK: 1900 + Math.random() * 500, kind: PARTICLE.SPARK, color: [0.4, 0.12, 0.02] });
        particles.emit({ pos: vent.map((x) => x + near() * 0.5), vel: up(4 + power * 7, 2), life: 0.5 + Math.random() * 0.4, size: 1.5, endSize: 0.6, tempK: 2100, kind: PARTICLE.FIRE, lift: 1 });
      }
    });
    const flying = physics.getLavaBombs();
    flying.slice(0, 32).forEach((b, i) => {
      tmpVec.fromArray(b.pos);
      tmpQuat.setFromAxisAngle(tmpUpAxis, timeSec * 4 + i);
      bombs.setMatrixAt(i, bombMatrix.compose(tmpVec, tmpQuat, bombScale.set(b.radiusM * 1.15, b.radiusM * 0.85, b.radiusM)));
      if (b.melt === "brine") tmpColor.setRGB(0.7, 0.95, 1.1);
      else tmpColor.setHex(computeUlgThermalColorHex(b.tempK, row, 0)).multiplyScalar(clamp((b.tempK / 1250) ** 3, 0.25, 4.5));
      bombs.setColorAt(i, tmpColor);
      if (puff) particles.emit({ pos: b.pos, vel: b.vel.map((x) => x * 0.12), life: 1.3, size: b.radiusM * 1.1, endSize: b.radiusM * 3.6, color: b.melt === "brine" ? [0.75, 0.86, 0.94] : [0.12, 0.1, 0.095], tempK: b.melt === "brine" ? 0 : Math.min(1500, b.tempK) });
    });
    bombs.count = Math.min(32, flying.length);
    bombs.instanceMatrix.needsUpdate = true;
    bombs.instanceColor.needsUpdate = true;
  }

  let shadowTurn = false;
  const hiddenNow = [];
  /**
   * Hides models that stand wholly behind the planet for this one draw. The
   * caller shows them again, because the game reads visibility as well.
   */
  function hideBeyondHorizon() {
    hiddenNow.length = 0;
    if (topology !== "sphere") return hiddenNow;
    const solid = PLANET_RADIUS_M - 5; // lowest ground on the limb
    const eye = camera.position.length();
    if (eye <= solid) return hiddenNow;
    const eyeReach = Math.acos(solid / eye);
    for (const object of scene.children) {
      if (!object.isGroup || !object.visible) continue;
      const out = object.position.length();
      if (out < solid) continue;
      const top = out + (object.userData.heightM ?? 30);
      if (object.position.angleTo(camera.position) > eyeReach + Math.acos(solid / top)) {
        object.visible = false;
        hiddenNow.push(object);
      }
    }
    return hiddenNow;
  }

  // Loose soil, snow and ash cling. Solid rock and masonry bounce off.
  const STICKY = { city: 0x5b4732, alpine: 0x4f4433, mars: 0x9a5230, ice: 0xcfe4ee, lunar: 0x8d8e92, volcanic: 0x2b2422 }[preset0.biome];
  let grimeClock = 0;
  /** Grains that touch a tank while in flight may stay on it. */
  function soilTanks(dt, snapshot) {
    grimeClock += dt;
    if (grimeClock < 0.07 || !flora) return;
    grimeClock = 0;
    const st = store.getState();
    const rows = [physics.getMaterial(), physics.getBuildingMaterial()];
    const tanks = [
      ...(st.alive && !(st.shieldHp > 0) ? [localVisual] : []),
      ...bots.filter((b) => b.alive && !(b.shieldHp > 0)).map((b) => b.visual),
      ...[...remoteVisuals.values()].filter((e) => e.alive).map((e) => e.visual),
    ];
    for (const visual of tanks) {
      const at = visual.group.position.toArray();
      let room = 4;
      const touch = ({ pos, tempK, speed, sizeM, mat }) => {
        if (room <= 0 || speed < 0.9) return;
        const row = rows[mat] || rows[0];
        const molten = tempK > row.tMelt * 0.82;
        if (!molten && (mat !== 0 || !STICKY || Math.random() > 0.3)) return;
        room -= 1;
        visual.grime.stick(pos, { sizeM, tempK: molten ? tempK : 300, colorHex: STICKY, row, soft: !molten });
      };
      if (gpuDebris) gpuDebris.near(at, 1.3, touch);
      else if (snapshot) {
        for (let i = 0; i < snapshot.radii.length; i += 1) {
          const pos = [snapshot.positions[i * 3], snapshot.positions[i * 3 + 1], snapshot.positions[i * 3 + 2]];
          if (Math.hypot(pos[0] - at[0], pos[1] - at[1], pos[2] - at[2]) > 1.6) continue;
          touch({ pos, tempK: snapshot.temperatures[i], speed: Math.hypot(snapshot.velocities[i * 3], snapshot.velocities[i * 3 + 1], snapshot.velocities[i * 3 + 2]), sizeM: snapshot.radii[i], mat: 0 });
        }
      }
    }
  }
  const isWading = (p) => Boolean(waterSim) && waterSim.kind !== "lava" && waterSim.depthAt(tmpVec.copy(p).normalize().toArray()) > 0.18;

  const remoteVisuals = new Map();
  const targetMeshes = new Map();
  const fuelPodMeshes = new Map();
  const projectileMeshes = new Map();
  const napalmMeshes = new Map();
  const laserMeshes = new Map();
  const bots = [];

  const seenCraters = new Set();
  const smokeClock = { at: 0 };
  const tmpQuat = new THREE.Quaternion();
  const tmpVec = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const tmpBlackbodyColor = new THREE.Color();
  const bombMatrix = new THREE.Matrix4();
  const bombScale = new THREE.Vector3();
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
    onSyncState: ({ matchConfig, craters, buildings, targets, windVec, fromPeerId }) => {
      if (Array.isArray(windVec)) {
        physics.setWind(windVec);
        store.getState().setWindVec(windVec);
      }
      if (Array.isArray(craters) && craters.length > 0) {
        // Old damage appears already settled instead of exploding all at once. After
        // joining, a sync also echoes shots that are landing right now, so give those
        // time to explode here first. Known craters are skipped.
        const fill = () => {
          if (!disposed) for (const c of craters) physics.applyCraterStamp({ ...c, quiet: true });
        };
        if (fromPeerId === "yjs-crdt" || performance.now() - openedAtMs > 5000) setTimeout(fill, 3000);
        else fill();
      }
      if (Array.isArray(buildings) && buildings.length > 0) {
        physics.applyBuildingStateList(buildings, { quiet: true });
        syncBuildingVisuals();
      }
      if (Array.isArray(targets) && targets.length > 0) {
        for (const t of targets) {
          if (t && t.alive === false) physics.destroyTargetById(t.id);
        }
        syncTargetVisuals();
      }
      // The spawn slot was chosen before we knew who was here.
      const mine = multiplayer.getLocalPose?.().spawnSlotIndex;
      if (!hasActed && multiplayer.getRemotePeers().some((p) => p.spawnSlotIndex === mine)) {
        placeLocalPlayerAtSpawn(multiplayer.claimSpawnSlot().slotIndex);
      }
      if (matchConfig?.activeTurnPeerId) {
        turnDeadlineMs = Number(matchConfig.turnDeadlineMs) || Date.now() + 25_000;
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
    if (surface) {
      surface.rebuild();
      rebuildLandscape();
      world.cooling.value = physics.getThermalCoolingRate();
      lastAppliedTerrainVersion = physics.getTerrainVersion();
      syncTargetVisuals();
      syncFuelPodVisuals();
      return;
    }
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
      vis.syncCells(b);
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
    localMech = createTankMechanics({ ambientTempK: preset0.ambientTempK });
    lastHullHp = store.getState().hp;
    localVisual.setMechanics(localMech.parts);
    localVisual.setParachuteVisible(false);
    orientMeshOnWorld(localVisual.group, localPos, topology, null, localYaw);
    localUp.copy(localPos).normalize();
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
    if (entry.visual.group.visible && !entry.alive) wreckTank(entry.visual);
    entry.visual.group.visible = entry.alive;
    entry.mechanics = decodeMechanics(peer.mechanics);
    if (entry.mechanics) entry.visual.setMechanics(entry.mechanics.parts);
    entry.visual.setShieldVisual(peer.shieldType, peer.shieldHp);
    entry.visual.setParachuteVisible(peer.parachuteOpen);
    entry.visual.updateNameplate(peer.callsign, entry.mechanics?.parts, peer.shieldHp, peer.maxShieldHp);
    return entry;
  }

  function removeRemoteVisual(peerId) {
    const entry = remoteVisuals.get(peerId);
    if (!entry) return;
    scene.remove(entry.visual.group);
    entry.visual.dispose();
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
          mesh = createTargetVisual();
          scene.add(mesh.group);
          targetMeshes.set(t.id, mesh);
        }
        mesh.group.position.fromArray(t.position);
        orientMeshOnWorld(mesh.group, mesh.group.position, topology);
        mesh.group.visible = true;
      } else if (mesh) {
        mesh.group.visible = false;
      }
    }
    for (const [id, mesh] of targetMeshes.entries()) {
      if (!seen.has(id)) {
        scene.remove(mesh.group);
        mesh.dispose();
        targetMeshes.delete(id);
      }
    }
  }

  function syncFuelPodVisuals() {
    const pods = physics.getFuelPods();
    for (const pod of pods) {
      let mesh = fuelPodMeshes.get(pod.id);
      if (!mesh) {
        mesh = createFuelPodVisual();
        scene.add(mesh.group);
        fuelPodMeshes.set(pod.id, mesh);
      }
      mesh.group.position.fromArray(pod.position);
      orientMeshOnWorld(mesh.group, mesh.group.position, topology, null, 0);
      mesh.group.visible = pod.active;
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
    blastFlashLight.intensity = clamp(40 + Math.log10(1 + shockGPa) * 90, 60, 260);
    shakeIntensity = Math.min(2.6, shakeIntensity + clamp(0.32 + Math.log10(1 + shockGPa) * 0.65, 0.35, 1.85));
  }

  function updateBarrelAndAimArc() {
    const st = store.getState();
    const { velocity, angle, heading } = st.weaponConfig;
    const cappedVel = Math.min(velocity, st.getMaxVelocityCap()) * gunState(localMech).velocityScale;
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
      samples: st.tracersActive ? maxArcSamples : Math.ceil(maxArcSamples * 0.55),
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
    return sol ? applyAim(sol, hitKind) : null;
  }

  function applyAim(sol, hitKind, following = false) {
    const st = store.getState();
    const targetPoint = sol.targetPoint;
    const cfg = st.weaponConfig;
    const changed = cfg.heading !== sol.heading || cfg.angle !== sol.angle || cfg.velocity !== sol.velocity;
    follow.set = { heading: sol.heading, angle: sol.angle, velocity: sol.velocity };
    if (changed) st.updateWeaponConfig({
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
      following,
      maxVelocityCap: st.getMaxVelocityCap(),
      atMs: Date.now(),
    };
    if (!following) {
      updateBarrelAndAimArc();
      audio?.playSFX?.("ui-click", { volume: 0.14 });
    }
    if (changed || !following) onAimTargetChange?.(lastAimTarget);
    return lastAimTarget;
  }

  /** What the pointer is over: a tank, a target, a wall, the ground or the sea. */
  function pickOnSphere() {
    const { origin, direction } = pickRaycaster.ray;
    const limit = PLANET_RADIUS_M + 24;
    const along = -origin.dot(direction);
    const nearest = tmpVec.copy(origin).addScaledVector(direction, along);
    const miss = nearest.length();
    let far = Infinity;
    let found = null;
    if (miss < limit) {
      const half = Math.sqrt(limit * limit - miss * miss);
      const sea = preset0.seaRadius ?? 0;
      let last = Math.max(0, along - half);
      const p = [0, 0, 0];
      const at = (t) => { for (let i = 0; i < 3; i += 1) p[i] = origin.getComponent(i) + direction.getComponent(i) * t; };
      const kindAt = (t) => {
        at(t);
        const r = Math.hypot(...p);
        if (r <= physics.sampleSurfaceAtDirection(p).groundRadius) return "surface";
        if (r <= sea) return "sea";
        return r < PLANET_RADIUS_M + 20 && physics.hitsStructure(p) ? "building" : null;
      };
      for (let t = last; t < along + half; t += 0.7) {
        let kind = kindAt(t);
        if (!kind) { last = t; continue; }
        let hi = t;
        for (let i = 0; i < 6; i += 1) {
          const mid = (last + hi) / 2, k = kindAt(mid);
          if (k) { hi = mid; kind = k; } else last = mid;
        }
        at(hi);
        far = hi;
        found = { point: [...p], hitKind: kind };
        break;
      }
    }
    const bodies = [
      ...[...remoteVisuals.values()].filter((e) => e.alive).map((e) => [e.currentPos.toArray(), "tank"]),
      ...bots.filter((b) => b.alive).map((b) => [b.position, "tank"]),
      ...physics.getTargets().filter((t) => t.alive).map((t) => [t.position, "target"]),
    ];
    let best = null;
    for (const [pos, hitKind] of bodies) {
      const v = tmpAim.fromArray(pos).sub(origin);
      const t = v.dot(direction);
      if (t < 0 || t > far + 2 || v.lengthSq() - t * t > 1.9 ** 2 || (best && t > best.t)) continue;
      best = { t, point: [...pos], hitKind };
    }
    if (best) return { point: best.point, hitKind: best.hitKind };
    if (found) return found;
    // Pointing at the sky means the horizon in that direction.
    const edge = nearest.normalize().toArray();
    const r = physics.sampleSurfaceAtDirection(edge).radius;
    return { point: edge.map((v) => v * r), hitKind: "horizon" };
  }

  function pickWorldTargetAtNdc(ndcX, ndcY) {
    camera.updateMatrixWorld(true);
    pickRaycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    if (topology === "sphere") return pickOnSphere();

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
      if (mesh.group.visible) {
        entityPickables.push({ obj: mesh.group, center: () => mesh.group.position.toArray(), kind: "target" });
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

  const tmpAim = new THREE.Vector3();
  // The gun follows the mouse. A key or slider change holds until it moves again.
  const follow = { ndc: null, moved: false, atMs: 0, restMs: 0, settled: true, set: null, last: null, tank: new THREE.Vector3(), eye: new THREE.Vector3() };

  function followPointer(nowMs, now = false) {
    if (!follow.ndc || topology !== "sphere") return;
    if (!now && (pointerOrbiting || userControlsActive)) return;
    const st = store.getState();
    if (!st.alive || (!now && nowMs - follow.atMs < 34)) return;
    const cfg = st.weaponConfig;
    if (!follow.moved && follow.set && (cfg.heading !== follow.set.heading || cfg.angle !== follow.set.angle || cfg.velocity !== follow.set.velocity)) return;
    const shellCam = followCamEnabled && physics.getProjectiles().length > 0;
    const shifted = follow.tank.distanceToSquared(localPos) > 0.01 || (!shellCam && follow.eye.distanceToSquared(camera.position) > 0.04);
    // Only a pointer that did not move this frame is at rest. Slow frames can
    // be longer than the wait, and must not swallow a new position.
    const settle = !follow.moved && !shifted && !follow.settled && nowMs - follow.restMs > 160;
    if (!follow.moved && !shifted && !settle) return;
    if (follow.moved || shifted) { follow.settled = false; follow.restMs = nowMs; }
    follow.atMs = nowMs;
    follow.tank.copy(localPos);
    follow.eye.copy(camera.position);
    const picked = follow.moved || shifted || !follow.last ? pickWorldTargetAtNdc(follow.ndc.ndcX, follow.ndc.ndcY) : follow.last.picked;
    follow.moved = false;
    const shared = {
      engine: physics, origin: localPos.toArray(), targetPoint: picked.point, weaponId: st.currentWeapon,
      maxVelocityPct: st.getMaxVelocityCap(), shooterId: multiplayer.selfId, homing: st.homingArmed, players: getSimPlayersList(),
    };
    let sol;
    if (settle) {
      // The pointer rests. If the quick answer still misses, search properly once.
      follow.settled = true;
      if (follow.last.sol.reachable) return;
      sol = solveUlgAimForTarget({ ...shared, minVelocityPct: 10, currentHeading: cfg.heading, currentAngle: cfg.angle, currentVelocity: cfg.velocity, samples: maxArcSamples });
      if (!sol || sol.errorM >= follow.last.sol.errorM) return;
    } else sol = trackUlgAim({ ...shared, previous: follow.last?.sol, samples: maxArcSamples });
    follow.last = { picked, sol };
    applyAim(sol, picked.hitKind, true);
  }

  const pointerController = createArenaPointerController({
    domElement: renderer.domElement,
    onHover: (ndc) => { follow.ndc = ndc; follow.moved = true; },
    onOrbitStateChange: (active) => {
      pointerOrbiting = Boolean(active);
    },
    onTapPick: ({ ndcX, ndcY, pointerType }) => {
      const st = store.getState();
      if (st.gameStatus !== "playing" || !st.alive) return;
      if (pointerType === "mouse" && topology === "sphere") {
        // The gun already points here, so a left click fires. Fine tuning done
        // with keys or sliders since the last mouse move is kept.
        follow.moved ||= !follow.ndc || Math.hypot(follow.ndc.ndcX - ndcX, follow.ndc.ndcY - ndcY) > 0.002;
        follow.ndc = { ndcX, ndcY };
        if (follow.moved) followPointer(performance.now(), true);
        fireLocalWeapon();
        return;
      }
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

    // In solo your own shell is always fatal. Its side effects are not.
    const sideEffect = ["fire", "debris", "fall", "lava"].includes(weaponId);
    const effectiveDamage = initialMode === "solo" && suicide && !sideEffect ? st.hp : damage;
    const shieldBefore = bypassShield ? 0 : st.shieldHp;
    st.applyDamage(effectiveDamage, { bypassShield, suicide });
    hurtMechanics(localVisual, localMech, Math.max(0, effectiveDamage - shieldBefore), knockback, weaponId);
    shockPass.hit(clamp(effectiveDamage / 60, 0.15, 0.8));
    const after = store.getState();
    localVisual.setShieldVisual(after.shieldType, after.shieldHp);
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
      wreckTank(localVisual, localMech);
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

  function damageBot(botId, rawDamage, attackerId, weaponId, knockback) {
    const bot = bots.find((b) => b.id === botId);
    if (!bot || !bot.alive) return;
    if (knockback) bot.motion = physics.applyTankImpulse(bot.motion, knockback);
    const res = applyDamageWithShield(bot, rawDamage);
    bot.shieldHp = res.remainingShield;
    if (bot.shieldHp <= 0) bot.shieldType = "none";
    hurtMechanics(bot.visual, bot.mech, res.hullDamage, knockback, weaponId);
    bot.visual.setShieldVisual(bot.shieldType, bot.shieldHp);
    bot.visual.updateNameplate(bot.callsign, bot.mech.parts, bot.shieldHp, bot.maxShieldHp);

    if (attackerId === multiplayer.selfId && rawDamage > 0) {
      store.getState().recordRoundDamageDealt(rawDamage);
    }

    if (bot.mech.lost) {
      bot.alive = false;
      store.getState().setActiveQuip({ peerId: bot.id, text: `${bot.callsign}: ${bot.mech.lost}`, atMs: Date.now() });
      wreckTank(bot.visual, bot.mech);
      bot.visual.group.visible = false;
      if (initialFiringMode === FIRING_MODES.REALTIME) {
        bot.respawnAtMs = Date.now() + 4200;
      }
      if (attackerId === multiplayer.selfId) {
        store.getState().incrementKills();
        store.getState().addFuel(100);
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
          store.getState().addFuel(100);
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
    if (now - lastShotTimeMs < weapon.cooldownMs * gunState(localMech).cooldownScale) return false;
    if (initialMode === "solo" && !st.canShoot(5)) return false;
    if (st.getWeaponAmmo(weapon.id) <= 0) return false;

    lastShotTimeMs = now;
    const { velocity, angle, heading } = st.weaponConfig;
    const cappedVel = Math.min(velocity, st.getMaxVelocityCap()) * gunState(localMech).velocityScale;
    const dir = computeLaunchDirection(
      [localPos.x, localPos.y, localPos.z],
      angle,
      heading,
      null,
      topology,
    );
    hasActed = true;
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
    for (const bot of bots) {
      scene.remove(bot.visual.group);
      bot.visual.dispose();
    }
    bots.length = 0;
    const n = clamp(Math.trunc(count), 0, 5);
    const taken = new Set([
      multiplayer.getLocalPose?.().spawnSlotIndex ?? 0,
      ...multiplayer.getRemotePeers().map((p) => p.spawnSlotIndex),
    ]);
    const free = [2, 3, 4, 5, 6, 7, 0, 1].filter((slot) => !taken.has(slot));
    for (let i = 0; i < n; i += 1) {
      const slot = free[i % free.length];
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
      visual.updateNameplate(name, null, shieldHp, shieldHp);

      bots.push({
        id: `bot-${i + 1}`,
        callsign: name,
        personality,
        colorHex: color,
        position: [...spawn.position],
        motion: { position: [...spawn.position] },
        fuel: FUEL_START,
        shieldType: startShield,
        shieldHp,
        maxShieldHp: shieldHp,
        alive: true,
        respawnAtMs: 0,
        nextFireMs: Date.now() + 2600 + i * 1500,
        course: new THREE.Vector3(0, 0, 1), courseUntilMs: 0, lean: visual.group.position.clone().normalize(), gunDir: null, yaw: i * 1.1,
        mech: createTankMechanics({ ambientTempK: preset0.ambientTempK }),
        visual,
      });
    }
  }

  /** Pick where a bot drives. Returns false when it should hold still. */
  function steerBot(bot, now) {
    if (topology === "terrain" || store.getState().gameStatus !== "playing") return false;
    const turnBased = initialFiringMode !== FIRING_MODES.REALTIME;
    if (turnBased && (activeTurnId !== bot.id || awaitingSettlement)) return false;
    // Damaged tanks stop so the crew can patch them.
    if (bot.mech.repairing && bot.mech.parts[bot.mech.repairing] < 0.3) return false;
    const up = plumb.fromArray(bot.position).normalize().clone();
    if (now >= bot.courseUntilMs) {
      const { north, east } = getWorldTangentFrame(bot.position, topology);
      const shore = Number.isFinite(preset0.seaRadius) ? preset0.seaRadius + 0.5 : 0;
      const here = physics.sampleSurfaceAtDirection(up.toArray()).groundRadius;
      bot.resting = Math.random() < 0.3;
      for (let tries = 0; tries < 8; tries += 1) {
        const a = Math.random() * Math.PI * 2;
        const course = north.map((v, i) => v * Math.cos(a) + east[i] * Math.sin(a));
        const clear = [2, 5, 9].every((m) => {
          const h = physics.sampleSurfaceAtDirection(up.toArray().map((v, i) => v + course[i] * (m / PLANET_RADIUS_M)), { includeBuildings: true }).radius;
          return h > shore && Math.abs(h - here) < 0.8 + m * 0.4;
        });
        if (clear) { bot.course.fromArray(course); break; }
        if (tries === 7) bot.resting = true;
      }
      bot.courseUntilMs = now + 1600 + Math.random() * 2200;
    }
    // Carry the course along the curve of the ground.
    bot.course.addScaledVector(up, -bot.course.dot(up)).normalize();
    return !bot.resting;
  }

  function updatePracticeBots(dt) {
    const now = Date.now();
    for (const bot of bots) {
      bot.visual.updateEffects(now * 0.001, isWading(bot.visual.group.position));
      if (!bot.alive) {
        if (initialFiringMode === FIRING_MODES.REALTIME && bot.respawnAtMs > 0 && now >= bot.respawnAtMs) {
          const spawn = physics.getSpawnForSlot(Math.floor(Math.random() * 8), 8);
          bot.position = [...spawn.position];
          bot.motion = { position: bot.position };
          bot.fuel = FUEL_START;
          bot.mech = createTankMechanics({ ambientTempK: preset0.ambientTempK });
          bot.visual.setMechanics(bot.mech.parts);
          bot.alive = true;
          bot.visual.group.visible = true;
          bot.visual.group.position.set(spawn.position[0], spawn.position[1], spawn.position[2]);
          bot.visual.updateNameplate(bot.callsign, bot.mech.parts, bot.shieldHp, bot.maxShieldHp);
        }
        continue;
      }

      const wish = steerBot(bot, now);
      const machine = stepTankMechanics(bot.mech, dt, {
        throttle: wish ? 0.85 : 0, gravityMS2: physics.getSurfaceGravity(), hasAtmosphere, hasFuel: bot.fuel > 0,
      });
      bot.fuel = Math.max(0, bot.fuel - machine.fuelLeak);
      if (machine.cookOff) { damageBot(bot.id, 999, bot.id, "ammo"); continue; }
      if (machine.fireDamage) scorchTank(bot.mech, machine.fireDamage * 0.4);
      if (bot.mech.lost) { damageBot(bot.id, 0, bot.id, "fire"); continue; }
      if (machine.repaired) {
        bot.visual.setMechanics(bot.mech.parts);
        bot.visual.updateNameplate(bot.callsign, bot.mech.parts, bot.shieldHp, bot.maxShieldHp);
      }
      // The same drivetrain as the player's: a lost track drags it off course.
      const heading = tmpVec.copy(bot.course).applyAxisAngle(plumb.fromArray(bot.position).normalize(), machine.pull * 0.55);
      const drive = heading.multiplyScalar(machine.drive).toArray();
      bot.motion = physics.stepTank(bot.motion, dt, { drive, hasChute: true });
      bot.fuel = Math.max(0, bot.fuel - (bot.motion.distance || 0) * 1.15);
      if (wish && !bot.motion.distance && machine.drive > 0.3) bot.courseUntilMs = 0;
      bot.position = bot.motion.position;
      bot.visual.setParachuteVisible(bot.motion.chute);
      if (bot.motion.damage) damageBot(bot.id, bot.motion.damage, bot.id, "fall");
      if (!bot.alive) continue;
      if (bot.motion.drowned) {
        damageBot(bot.id, 999, bot.id, "sea");
        continue;
      }
      bot.visual.group.position.set(bot.position[0], bot.position[1], bot.position[2]);
      if (topology === "sphere") {
        const frame = getWorldTangentFrame(bot.position, topology);
        bot.yaw = Math.atan2(bot.course.dot(tmpVec.fromArray(frame.east)), bot.course.dot(tmpVec.fromArray(frame.north)));
      }
      orientMeshOnWorld(bot.visual.group, bot.visual.group.position, topology, null, bot.yaw || 0);
      leanWithGround(bot.visual.group, bot.lean, dt);
      if (bot.gunDir) bot.visual.aimBarrelLocal(tmpVec.copy(bot.gunDir).applyQuaternion(tmpQuat.copy(bot.visual.group.quaternion).invert()));

      // Fire when it's the bot's turn (Turn-Based) OR periodically (Real-Time)
      const isBotsTurn =
        initialFiringMode === FIRING_MODES.TURN_BASED &&
        activeTurnId === bot.id &&
        !awaitingSettlement &&
        now >= botActAtMs;
      const shouldRealtimeFire =
        initialFiringMode === FIRING_MODES.REALTIME && now >= bot.nextFireMs;

      if ((isBotsTurn || shouldRealtimeFire) && bot.mech.parts.gun > 0.05 && store.getState().gameStatus === "playing") {
        bot.nextFireMs = now + 3800 + Math.random() * 2500;
        const ord = computeBotShotOrder(bot);
        if (ord) {
          bot.visual.showQuip(pickTalkingTankQuip("fire"));
          bot.gunDir = new THREE.Vector3().fromArray(ord.direction);
          bot.visual.aimBarrelLocal(tmpVec.copy(bot.gunDir).applyQuaternion(tmpQuat.copy(bot.visual.group.quaternion).invert()));
          awaitingSettlement = true;
          settleHoldS = 0;
          physics.spawnProjectile({
            id: ord.projectileId,
            shooterId: ord.shooterId,
            weaponId: ord.weaponId,
            origin: ord.origin,
            direction: ord.direction,
            velocityPct: ord.velocityPct * gunState(bot.mech).velocityScale,
            players: getSimPlayersList(),
          });
          audio?.playSFX?.("launch", { volume: 0.24 });
        }
      }
    }
  }

  const hasAtmosphere = preset0.maxWindMS > 0;
  let fireDamageDue = 0;

  /** Pass a hit on to the machinery it can reach. */
  function hurtMechanics(visual, mech, damage, knockback, weaponId) {
    if (!(damage > 0)) return;
    if (weaponId === "ammo") mech.lost = "AMMO EXPLODED";
    else if (weaponId === "sea") mech.lost = "DROWNED";
    if (["fire", "ammo", "sea"].includes(weaponId)) return;
    if (weaponId === "lava") { scorchTank(mech, damage); visual.setMechanics(mech.parts); return; }
    const dir = new THREE.Vector3(...(knockback || [0, 0, 0]));
    // Falls load the belly. Burning fuel lands on top.
    if (dir.lengthSq() < 1e-6) dir.set(0, weaponId === "fall" ? 1 : -1, 0);
    else dir.normalize().applyQuaternion(tmpQuat.copy(visual.group.quaternion).invert());
    const before = [mech.parts.leftTrack, mech.parts.rightTrack];
    const broke = damageTankMechanics(mech, { dir: dir.toArray(), damage: Math.min(damage, 160) });
    if (weaponId?.includes("napalm") && hasAtmosphere) mech.fireKg = Math.min(1.5, mech.fireKg + damage * 0.006);
    visual.setMechanics(mech.parts);
    if (!broke.length) return;
    visual.showQuip(broke.map((id) => `${TANK_PARTS[id].label} OUT`).join(" · "), 2600);
    const shed = broke.filter((id) => (id === "leftTrack" && before[0] > 0) || (id === "rightTrack" && before[1] > 0));
    if (shed.length) throwParts(visual, visual.createWreck(shed), 2.4);
  }

  /** Hand real pieces of a tank to the rigid-body solver. */
  function throwParts(visual, pieces, speed, turretSpeed = speed) {
    visual.group.updateMatrixWorld(true);
    const up = visual.group.position.clone().normalize();
    for (const piece of pieces) {
      const out = new THREE.Vector3(...piece.center).applyQuaternion(visual.group.quaternion).normalize();
      const v = out.multiplyScalar(piece.id === "hull" ? 0.6 : speed * 0.8)
        .addScaledVector(up, piece.id === "turret" ? turretSpeed : speed * 0.7);
      const spin = Math.random() - 0.5;
      physics.addWreck({
        parts: [{ center: piece.center, half: piece.half, mass: piece.mass }],
        pos: visual.group.position.toArray(),
        quat: visual.group.quaternion.toArray(),
        velocityAt: () => v.toArray(),
        node: piece.node,
      }).omega = [spin * 5, (Math.random() - 0.5) * 5, spin * 3];
    }
  }

  /** A dead tank stays on the field. Loaded ammunition throws the turret. */
  function wreckTank(visual, mech = null) {
    const limit = Math.sqrt(2 * physics.getSurfaceGravity() * PLANET_RADIUS_M) * 0.4;
    throwParts(visual, visual.createWreck(), 2.6, Math.min(limit, mech && mech.parts.ammo > 0.6 ? 4 : 8));
    const at = visual.group.position.toArray();
    const up = visual.group.position.clone().normalize().toArray();
    blastFx.burst({ position: at, normal: up, crater: { radiusM: 3 }, groundColor: new THREE.Color(0x2a2623) });
  }

  const localUp = new THREE.Vector3(0, 1, 0);
  const slopeNormal = new THREE.Vector3();
  const plumb = new THREE.Vector3();

  /** Tip a tank onto the slope under it. The gun is re-aimed in world space. */
  function leanWithGround(group, smoothUp, dt) {
    if (topology === "terrain") return;
    plumb.copy(group.position).normalize();
    const side = tmpVec.set(1, 0, 0).applyQuaternion(group.quaternion).toArray();
    const ahead = tmpVec.set(0, 0, 1).applyQuaternion(group.quaternion).toArray();
    const reach = 1.1 / PLANET_RADIUS_M;
    const heightAt = (axis, sign) => physics.sampleSurfaceAtDirection(
      [0, 1, 2].map((i) => plumb.getComponent(i) + axis[i] * sign * reach), { includeBuildings: true },
    ).radius;
    const dx = clamp((heightAt(side, 1) - heightAt(side, -1)) / 2.2, -0.55, 0.55);
    const dz = clamp((heightAt(ahead, 1) - heightAt(ahead, -1)) / 2.2, -0.55, 0.55);
    slopeNormal.copy(plumb).addScaledVector(tmpVec.fromArray(side), -dx).addScaledVector(tmpVec.fromArray(ahead), -dz).normalize();
    smoothUp.lerp(slopeNormal, 1 - Math.exp(-9 * dt)).normalize();
    group.quaternion.premultiply(tmpQuat.setFromUnitVectors(plumb, smoothUp));
  }

  function tankVisualFor(id) {
    if (id === multiplayer.selfId) return localVisual;
    return remoteVisuals.get(id)?.visual || bots.find((b) => b.id === id)?.visual || null;
  }

  function muzzleBlast(shooterId) {
    const visual = tankVisualFor(shooterId);
    if (!visual) return;
    visual.kick();
    const { pos, dir } = visual.muzzle();
    const from = pos.toArray();
    for (let i = 0; i < 26; i += 1) {
      const speed = 3 + Math.random() * 11;
      const spread = () => (Math.random() - 0.5) * 3.4;
      const vel = [dir.x * speed + spread(), dir.y * speed + spread(), dir.z * speed + spread()];
      if (i < 8) particles.emit({ pos: from, vel, life: 0.16 + Math.random() * 0.14, size: 0.7, endSize: 1.5, tempK: 3300, kind: PARTICLE.FIRE });
      else if (i < 16) particles.emit({ pos: from, vel, life: 0.35 + Math.random() * 0.3, size: 0.1, endSize: 0.03, tempK: 3000, kind: PARTICLE.SPARK, color: [0.3, 0.1, 0] });
      else particles.emit({ pos: from, vel: vel.map((v) => v * 0.55), life: 0.9 + Math.random() * 0.8, size: 0.35, endSize: 1.7, color: [0.5, 0.48, 0.45], lift: 0.5 });
    }
  }

  /** Smoke from badly hurt tanks and dust from the ones that are driving. */
  function tankWear(visual, hp, mech) {
    if (!visual.group.visible) return;
    if (mech?.fireKg > 0.01) {
      const at = visual.group.localToWorld(new THREE.Vector3(Math.random() - 0.5, 0, -0.9));
      const up = visual.group.position.clone().normalize();
      particles.emit({ pos: at.toArray(), vel: up.clone().multiplyScalar(2.2).toArray(), life: 0.4 + Math.random() * 0.3, size: 0.7, endSize: 0.15, tempK: 2300, kind: PARTICLE.FIRE, lift: 1.5 });
      particles.emit({ pos: at.toArray(), vel: up.multiplyScalar(2).toArray(), life: 1.9, size: 0.35, endSize: 2, color: [0.05, 0.045, 0.04], lift: 2 });
      return;
    }
    // A failing radiator vents white steam. A failing engine smokes black.
    if (mech && mech.engineTempK > 400) {
      particles.emit({ pos: visual.group.localToWorld(new THREE.Vector3(0, 0.1, -1.1)).toArray(), vel: visual.group.position.clone().normalize().multiplyScalar(2).toArray(), life: 1, size: 0.2, endSize: 1.1, color: [0.75, 0.78, 0.8], lift: 1.4 });
    }
    if (hp > 45 && !(mech && mech.parts.engine < 0.4)) return;
    const p = visual.group.position;
    plumb.copy(p).normalize();
    particles.emit({
      pos: p.clone().addScaledVector(plumb, 0.5).toArray(), vel: [(Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)],
      life: 1.5, size: 0.3, endSize: 1.5, color: [0.07, 0.065, 0.06], lift: 1.9, tempK: hp < 22 ? 1500 : 0,
    });
  }

  const masonryColor = new THREE.Color(0x9a9388);

  /** Send grains to the WebGPU solver. Does nothing on CPU-only devices. */
  function pourDebris({ pos, up, count, spreadM, speedMS, tempK, mat, cone = 0.35 }) {
    if (!gpuDebris) return;
    const n = new THREE.Vector3(...up);
    const t1 = new THREE.Vector3(Math.abs(n.y) > 0.9 ? 1 : 0, Math.abs(n.y) > 0.9 ? 0 : 1, 0).cross(n).normalize();
    const t2 = new THREE.Vector3().crossVectors(n, t1);
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random());
      const h = Math.random();
      const speed = speedMS * (0.25 + Math.random() * 0.95) * (1 - r * 0.45);
      const lift = 1 - r * cone * 1.6;
      const across = [0, 1, 2].map((k) => t1.getComponent(k) * Math.cos(a) + t2.getComponent(k) * Math.sin(a));
      gpuDebris.emit({
        pos: pos.map((v, k) => v + across[k] * r * spreadM + up[k] * h * spreadM * 0.6),
        vel: across.map((v, k) => (v * r * 0.95 + up[k] * lift) * speed),
        // The hottest material sits nearest the charge.
        tempK: preset0.ambientTempK + (tempK - preset0.ambientTempK) * (1 - r) ** 1.5 * (0.4 + Math.random() * 0.6),
        size: 0.05 + Math.random() ** 3 * 0.2, life: 8 + Math.random() * 7, mat,
      });
    }
  }

  function stepGpuDebris(dt) {
    if (!gpuDebris) return;
    if (!gpuDebris.isAlive()) {
      gpuDebris = null;
      physics.setBlastDetail(tier.blastDetail);
      debrisView.sync(null);
      return;
    }
    if (solidsVersion !== physics.getBuildingVersion()) {
      solidsVersion = physics.getBuildingVersion();
      const boxes = [];
      for (const b of physics.getBuildings()) {
        const { right, up, forward } = structureFrame(b);
        b.cells.forEach((on, i) => {
          if (!on) return;
          const { center, half } = cellBox(b, i);
          boxes.push({ center: toWorld(b, center), half, axes: [right, up, forward] });
        });
      }
      gpuDebris.updateSolids(boxes);
    }
    gpuDebris.step(dt);
    debrisView.sync(gpuDebris.getFrame());
  }

  /** Move the fine debris to ULG's WebGPU lane when the device has one. */
  async function startGpuDebris(device) {
    if (topology === "terrain" || tier.name === "low") return;
    const solver = await createGpuDebris(device, { planetRadiusM: PLANET_RADIUS_M }).catch(() => null);
    if (!solver) return;
    if (disposed) { solver.dispose(); return; }
    solver.setWorld({
      materials: [physics.getMaterial(), physics.getBuildingMaterial()],
      gm: physics.getSurfaceGravity() * PLANET_RADIUS_M * PLANET_RADIUS_M,
      ambientTempK: preset0.ambientTempK, seaRadius: preset0.seaRadius,
      isLavaSea: preset0.isLavaSea, hasAtmosphere,
      sampleGround: (n) => physics.sampleSurfaceAtDirection(n).groundRadius,
    });
    gpuDebris = solver;
    // The CPU cloud stays for the validated frame, but no longer has to carry it.
    physics.setBlastDetail(Math.min(2, tier.blastDetail));
  }

  function burstNewCraters() {
    for (const c of physics.getCraters()) {
      if (seenCraters.has(c.id)) continue;
      seenCraters.add(c.id);
      if (c.quiet || !c.dir || topology === "terrain") continue;
      const s = physics.sampleSurfaceAtDirection(c.dir);
      const wet = Number.isFinite(preset0.seaRadius) && !preset0.isLavaSea && s.baseRadius < preset0.seaRadius;
      const r = wet ? preset0.seaRadius : s.baseRadius;
      const aloft = c.burstHeightM > 0.6;
      blastFx.burst({ position: aloft ? c.worldPos : c.dir.map((v) => v * r), normal: c.dir, crater: c, groundColor, wet: wet && !aloft });
      if (gpuDebris) {
        gpuDebris.updateGround(c.dir, c.radiusM);
        const speedMS = Math.min(c.explosion?.ejectaSpeedMS || 8, Math.sqrt(2 * physics.getSurfaceGravity() * PLANET_RADIUS_M) * 0.62);
        gpuDebris.blast({ pos: c.worldPos, radiusM: c.radiusM * 1.3, speedMS: speedMS * 0.6, heatK: 250 });
        if (!aloft && !wet) {
          pourDebris({ pos: c.dir.map((v) => v * (r + 0.15)), up: c.dir, count: Math.round(clamp(c.radiusM ** 2 * 150, 1500, 14000)), spreadM: c.radiusM * 0.7, speedMS, tempK: c.isDirtAdd ? preset0.ambientTempK : Math.min(3400, c.tempK), mat: 0 });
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

    // The driver asks, the machine answers: engine, gearbox and tracks decide how
    // much of that request reaches the ground, and a dead track pulls sideways.
    const throttle = Math.min(1, move.length());
    if (throttle > 0.02) driveDir.copy(move).normalize();
    plumb.copy(localPos).normalize();
    const machine = stepTankMechanics(localMech, dt, {
      throttle,
      slope: clamp(-driveDir.dot(localUp) + driveDir.dot(plumb), -0.5, 0.6),
      gravityMS2: physics.getSurfaceGravity(),
      hasFuel: st.fuel > 0,
      hasAtmosphere,
    });
    if (machine.fuelLeak) st.consumeFuel(machine.fuelLeak);
    if (machine.repaired) {
      localVisual.setMechanics(localMech.parts);
      localVisual.showQuip(`${TANK_PARTS[machine.repaired].label} PATCHED`, 1800);
    }
    if (st.hp >= lastHullHp + 20) {
      // A battery pack also puts the crew's spare parts to work.
      for (const id of Object.keys(localMech.parts)) localMech.parts[id] = Math.max(localMech.parts[id], 0.8);
      localMech.fireKg = 0;
      localVisual.setMechanics(localMech.parts);
    }
    lastHullHp = st.hp;
    if (machine.cookOff || machine.fireDamage) {
      fireDamageDue += machine.cookOff ? 999 : machine.fireDamage;
      if (fireDamageDue >= 4) {
        applyLocalDamage({ damage: Math.round(fireDamageDue), attackerId: multiplayer.selfId, weaponId: machine.cookOff ? "ammo" : "fire", suicide: true, bypassShield: true });
        fireDamageDue = 0;
        if (!store.getState().alive) return;
      }
    }
    move.copy(driveDir).applyAxisAngle(plumb, machine.pull * 0.55).multiplyScalar(machine.drive);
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
    leanWithGround(localVisual.group, localUp, dt);
    localVisual.setShieldVisual(st.shieldType, st.shieldHp);
  }

  function syncDynamicCombatVisuals(dt, timeSec, viewFrameBundle = null) {
    smokeClock.at += dt;
    const puffNow = smokeClock.at > 0.035;
    if (puffNow) smokeClock.at = 0;
    burstNewCraters();

    // 1. Projectiles & Trails
    const activeProjs = physics.getProjectiles();
    const seenP = new Set();
    for (const p of activeProjs) {
      seenP.add(p.id);
      let entry = projectileMeshes.get(p.id);
      if (!entry) {
        entry = createMunitionVisual(getWeaponSpec(p.weaponId), p);
        scene.add(entry.group, entry.trail);
        projectileMeshes.set(p.id, entry);
        if (!p.isSubmunition) muzzleBlast(p.shooterId);
      }
      entry.update(p, camera, timeSec);
      if (puffNow) {
        const back = tmpVec.fromArray(p.vel).multiplyScalar(-0.06);
        const at = p.pos.map((v, axis) => v + back.getComponent(axis));
        particles.emit({ pos: at, vel: back.multiplyScalar(2).toArray(), life: 0.9 + Math.random() * 0.6, size: 0.22, endSize: p.isSubmunition ? 0.7 : 1.15, color: [0.42, 0.41, 0.4], tempK: 1900 });
        if (entry.shape !== "dirt" && entry.shape !== "roller") particles.emit({ pos: at, vel: back.toArray(), life: 0.22, size: 0.5, endSize: 0.15, tempK: 3000, kind: PARTICLE.FIRE });
      }
    }
    for (const [id, entry] of projectileMeshes.entries()) {
      if (!seenP.has(id)) {
        scene.remove(entry.group, entry.trail);
        entry.dispose();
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
          new THREE.SphereGeometry(pool.radiusM * 0.6, 18, 10),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(pool.colorHex).multiplyScalar(1.5) }),
        );
        scene.add(mesh);
        napalmMeshes.set(pool.id, mesh);
      }
      mesh.position.set(pool.pos[0], pool.pos[1], pool.pos[2]);
      orientMeshOnWorld(mesh, mesh.position, topology);
      const pulse = 0.8 + Math.sin(timeSec * 14 + pool.pos[0]) * 0.22;
      mesh.scale.set(pulse, 0.16 * pulse, pulse);
      if (puffNow) {
        const up = tmpVec.fromArray(pool.pos).normalize();
        const jitter = () => (Math.random() - 0.5) * pool.radiusM;
        const at = pool.pos.map((v) => v + jitter());
        particles.emit({ pos: at, vel: up.clone().multiplyScalar(2.4).toArray(), life: 0.45 + Math.random() * 0.35, size: pool.radiusM * 0.9, endSize: 0.2, tempK: 2500, kind: PARTICLE.FIRE, lift: 1.6 });
        if (Math.random() < 0.3) particles.emit({ pos: at, vel: up.clone().multiplyScalar(2).toArray(), life: 1.7, size: 0.4, endSize: 2, color: [0.06, 0.055, 0.05], lift: 1.9 });
      }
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
        entry = createLaserVisual(b);
        scene.add(entry.mesh);
        laserMeshes.set(b.id, entry);
        muzzleBlast(b.shooterId);
      }
      entry.update(b);
    }
    for (const [id, entry] of laserMeshes.entries()) {
      if (!seenL.has(id)) {
        scene.remove(entry.mesh);
        entry.dispose();
        laserMeshes.delete(id);
      }
    }

    // 4. ULG debris comes only from the validated read-only frame. Fronts and
    // plumes are engine state too, so nothing here invents blast physics.
    const vfSnap = viewFrameBundle?.validation?.valid
      ? getInternalViewSnapshots(viewFrameBundle.descriptor)
      : null;
    const fronts = physics.getShockFronts();
    blastFx.syncDebris(vfSnap, viewFrameBundle?.mpmSlice, physics.getMaterialTable(), clamp(settings0.particleDensity ?? 1, 0.25, 1), dt);
    blastFx.syncFronts(fronts);
    shockPass.update(fronts, camera, dt);

    world.time.value = timeSec;
    world.simTime.value = physics.getSimTimeS();
    for (let i = 0; i < MAX_WAVES; i += 1) {
      const front = fronts[fronts.length - 1 - i];
      world.power.value[i] = front ? (1 - front.ageS / front.maxAgeS) * Math.min(1, front.maxRadiusM / 9) : 0;
      if (front) world.waves.value[i].set(...front.pos, front.radiusM * 1.15);
    }
    particles.update(timeSec);

    wreckage.sync(physics.getStructureBodies());
    for (const event of physics.takeStructureEvents()) {
      const n = tmpVec.fromArray(event.pos).normalize().toArray();
      if (event.kind !== "crack") blastFx.burst({ position: event.pos, normal: n, crater: { radiusM: 1.1 + event.sizeM, isDirtAdd: true }, groundColor: masonryColor });
      if (event.kind === "crush") pourDebris({ pos: event.pos, up: n, count: 260, spreadM: event.sizeM, speedMS: 3.2, tempK: 420, mat: 1 });
    }
    drawVolcanoes(dt, timeSec);
    stepGpuDebris(dt);
    reshapeLandscape();
    if (waterSim?.step(dt)) waterView.update();
    flora?.step(dt, {
      wind: physics.getWind(),
      tanks: [localPos.toArray(), ...bots.filter((b) => b.alive).map((b) => b.position), ...[...remoteVisuals.values()].filter((e) => e.alive).map((e) => e.currentPos.toArray())],
    });
    soilTanks(dt, vfSnap);
    if (puffNow) {
      const st = store.getState();
      if (st.alive) tankWear(localVisual, st.hp, localMech);
      for (const bot of bots) if (bot.alive) tankWear(bot.visual, bot.mech.frame * 100, bot.mech);
      for (const entry of remoteVisuals.values()) if (entry.alive) tankWear(entry.visual, 100, entry.mechanics);
    }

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
    blastFx.clear();
    particles.clear();
    gpuDebris?.clear();
    gpuDebris?.updateGround();
    seenCraters.clear();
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

  // Fire used to look ready while the last shell was still in the air, and
  // ignored the press. Say what the gun is waiting for instead.
  function publishWeaponStatus(st) {
    let next = "ready";
    if (initialFiringMode === FIRING_MODES.TURN_BASED && awaitingSettlement) next = "in-flight";
    else if (Date.now() - lastShotTimeMs < getWeaponSpec(st.currentWeapon).cooldownMs * gunState(localMech).cooldownScale) next = "reloading";
    if (next === weaponStatus) return;
    weaponStatus = next;
    st.setWeaponStatus(next);
  }

  // Main Animation Loop
  const animate = () => {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);

    const nowMs = performance.now();
    const dt = clamp((nowMs - lastFrameMs) / 1000, 0, 0.14);
    const previousMs = lastFrameMs;
    lastFrameMs = nowMs;
    const timeSec = nowMs * 0.001;
    const st = store.getState();

    localVisual.updateEffects(timeSec, isWading(localPos));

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
            fuel: st.maxFuel,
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
      followPointer(nowMs);
      updateBarrelAndAimArc();
      const simPlayers = getSimPlayersList();

      // Turn-Based turn countdown & post-shot settlement advancement
      if (initialFiringMode === FIRING_MODES.TURN_BASED) {
        // The pilot whose turn it was may have reloaded, left or been destroyed.
        if (!awaitingSettlement && activeTurnId) {
          const participants = getTurnParticipants();
          if (participants.length > 0 && !participants.some((entry) => entry.id === activeTurnId)) advanceNextTurn();
        }
        settleWaitS = awaitingSettlement ? settleWaitS + dt : 0;
        if (awaitingSettlement) {
          if (stepRes?.isSettled || settleWaitS > MAX_SETTLE_WAIT_S) {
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

      const terrainMoved = physics.getTerrainVersion() !== lastAppliedTerrainVersion;
      if (surface) {
        surface.update(physics.getSimTimeS());
        if (terrainMoved) {
          lastAppliedTerrainVersion = physics.getTerrainVersion();
          syncTargetVisuals();
          syncFuelPodVisuals();
        }
      } else if (terrainMoved || (physics.getCraters().length > 0 && nowMs - lastSurfaceUpdate > 500)) {
        rebuildWorldSurfaceGeometry();
      }
      publishWeaponStatus(st);
      if (physics.getBuildingVersion() !== lastAppliedBuildingVersion) {
        syncBuildingVisuals();
      }

      // Smoothly interpolate remote multiplayer tanks
      for (const entry of remoteVisuals.values()) {
        entry.visual.updateEffects(timeSec, isWading(entry.currentPos));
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
        if (mesh.group.visible) mesh.group.rotateY(dt * 0.9);
      }
      for (const mesh of targetMeshes.values()) mesh.update(timeSec);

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
        mechanics: encodeMechanics(localMech),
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
        st.setTankSystems({ parts: { ...localMech.parts }, repairing: localMech.repairing, onFire: localMech.fireKg > 0.01, hot: localMech.engineTempK > 400 });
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
    // Look toward the horizon when close, so nearby action is seen from behind
    // the tank instead of straight down. Picking uses this same view.
    if (topology === "sphere") {
      const near = 1 - THREE.MathUtils.smoothstep(camera.position.length() - PLANET_RADIUS_M, 10, 34);
      if (near > 0) camera.rotateX(near * 0.62);
    }
    blastFx.syncPlumes(physics.getBlastPlumes(), camera, groundColor);
    governor.sample((nowMs - previousMs) / 1000);
    // Shake only the drawn frame. Adding it to the real position made the
    // camera wander a little after every blast.
    const shaking = shakeIntensity > 0.01;
    if (shaking) {
      prevCamPos.copy(camera.position);
      const k = shakeIntensity * 0.3;
      camera.position.x += Math.sin(timeSec * 61) * k;
      camera.position.y += Math.sin(timeSec * 73 + 1.3) * k;
      camera.position.z += Math.sin(timeSec * 67 + 2.6) * k;
      shakeIntensity *= Math.exp(-5.5 * dt);
    }
    fillLight.position.copy(camera.position).setLength(PLANET_RADIUS_M * 2).addScaledVector(camera.up, 110);
    // A machine without a GPU cannot afford full-screen passes.
    const beyond = hideBeyondHorizon();
    if (tier.name === "low") {
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = (shadowTurn = !shadowTurn);
    }
    if (plainRender) renderer.render(scene, camera);
    else composer.render();
    for (const object of beyond) object.visible = true;
    if (shaking) camera.position.copy(prevCamPos);
  };

  const handleResize = () => {
    if (disposed || !container) return;
    const w = Math.max(320, container.clientWidth || window.innerWidth);
    const h = Math.max(240, container.clientHeight || window.innerHeight);
    const previousDistance = defaultDistance();
    camera.aspect = w / h;
    if (topology === "sphere") {
      controls.maxDistance = Math.max(PLANET_RADIUS_M * 5, defaultDistance() * 1.15);
      camera.position.setLength(camera.position.length() * defaultDistance() / previousDistance);
      controls.handleResize();
    }
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
  };
  window.addEventListener("resize", handleResize);

  // Tell the room before the page goes. Otherwise every reload leaves a ghost
  // tank that can hold the turn for 14 seconds.
  const handlePageHide = () => { multiplayer.disconnect().catch(() => {}); };
  const handlePageShow = (event) => { if (event.persisted) window.location.reload(); };
  window.addEventListener("pagehide", handlePageHide);
  window.addEventListener("pageshow", handlePageShow);

  // Async initialization
  (async () => {
    try {
      materialProfile = await resolvePlanetMaterialProfile(initialPlanetId);
      if (disposed) return;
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
        startGpuDebris(accel.getDevice?.());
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
      }).catch((error) => {
        // Without a room the arena still works on its own.
        console.warn("Could not join the room. Playing offline.", error);
        return { spawnSlotIndex: 0, matchConfig: {} };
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
        graphics: { tier: tier.name, pixelRatio: governor.ratio, calls: renderer.info.render.calls },
        blastPlumes: physics.getBlastPlumes().length,
        gpuDebris: gpuDebris ? gpuDebris.getFrame().count : null,
        floatingDebris: gpuDebris ? gpuDebris.countFloating() : 0,
        flora: flora?.getStats() || null,
        water: waterSim ? { wetCells: waterSim.getWet().length, volumeM3: waterSim.volume() } : null,
        grime: localVisual.grime.count(),
        looseBodies: physics.getStructureBodies().length,
        tankParts: { ...localMech.parts },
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
      /** Set off a weapon at a point, through the same path as a landed shell. */
      detonateAt: (position, weaponId = "missile") => {
        const impact = physics.detonateAt({ position, weaponId, shooterId: multiplayer.selfId, players: getSimPlayersList() });
        handleImpactEffects(impact);
        return { collapsed: impact.collapsedBuildings.map((c) => ({ ...c })), hits: impact.playerHits.length };
      },
      getBuildings: () => physics.getBuildings().map((b) => ({
        id: b.id, floors: b.floors, intactFloors: b.intactFloors, standing: b.cells.reduce((n, c) => n + c, 0),
        middle: toWorld(b, [b.width * 0.5, b.floors * b.floorHeight * 0.3, 0]),
      })),
      getRivers: () => {
        const sphere = waterSphere();
        const h = physics.getHydrology();
        return h ? { paths: h.springs.map((r) => r.path.map((i) => [...sphere.directions.subarray(i * 3, i * 3 + 3)])), lakes: h.lakes.map((l) => l.dir) } : null;
      },
      getVolcanoes: () => physics.getVolcanoes().map((v) => ({ dir: v.dir, heightM: v.heightM, activity: v.activity })),
      waterDepthAt: (dir) => waterSim?.depthAt(dir) ?? 0,
      lookFrom: (position) => { camera.position.fromArray(position); controls.update(); },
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
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", handlePageShow);
      renderer.domElement.removeEventListener("webglcontextlost", handleContextLost);
      wreckage.dispose();
      bombs.dispose();
      flora?.dispose();
      waterView?.dispose();
      debrisView.dispose();
      gpuDebris?.dispose();
      gpuDebris = null;
      blastFx.dispose();
      particles.dispose();
      for (const item of [localVisual, ...bots.map((b) => b.visual), ...projectileMeshes.values(), ...laserMeshes.values(), ...targetMeshes.values(), ...fuelPodMeshes.values()]) item.dispose();
      for (const entry of remoteVisuals.values()) entry.visual.dispose();
      disposeBuildingAssets();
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
      thermal.dispose();
      environment.dispose();
      renderer.dispose();
      // Browsers keep few contexts alive and drop the oldest without warning.
      renderer.forceContextLoss();
      if (typeof window !== "undefined") {
        if (window.__goBallisticDebug) delete window.__goBallisticDebug;
        if (window.__obliterateDebug) delete window.__obliterateDebug;
      }
      await multiplayer.disconnect().catch(() => {});
    },
  };
}
