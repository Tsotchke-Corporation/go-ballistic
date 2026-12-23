import { FUEL_MAX, FUEL_START } from "../../constants/gameplay.js";
import { create } from "zustand";
import { TANK_PALETTE, generateRoomCode } from "../../net/ObliterateMultiplayer.js";
import {
  ECONOMY_RULES,
  FIRING_MODES,
  computeRoundPayout,
  createStarterInventory,
  getAccessoryById,
  getWeaponById,
} from "../../engine/scorchedArsenal.js";
import { WORLD_ROTATION_ORDER } from "../../engine/ulgMaterialCatalog.js";

/**
 * Game State Store (Go Ballistic: Scorched Earth × Worms 3D × ULG 2.0 × PeerCompute)
 * Preserves 100% backwards compatibility with existing unit tests.
 */
export const useGameStore = create((set, get) => ({
  // Game status: 'menu', 'lobby', 'shop', 'playing', 'paused', 'round-summary', 'tournament-over', 'settings', 'victory', 'defeat', 'credits'
  gameStatus: "menu",
  previousGameStatus: null,
  currentMode: "pvp", // 'pvp' | 'coop' | 'solo'
  firingMode: FIRING_MODES.TURN_BASED, // 'turn-based' | 'synchronous' | 'realtime'
  currentLevel: null,
  selectedPlanetId: "metro-city",
  worldRotation: true,
  talkingTanks: true,

  // Multi-round tournament & turn state
  totalRounds: 5,
  roundNumber: 1,
  roundWins: 0,
  roundDamageDealt: 0,
  roundKills: 0,
  roundBuildingsCollapsed: 0,
  roundSelfDestructed: false,
  lastRoundPayout: null,
  roundWinnerName: null,

  // Turn / Volley / Wind state
  activeTurnPeerId: null,
  activeTurnName: null,
  turnSecondsLeft: 25,
  volleyLocked: false,
  tankSystems: null,
  weaponStatus: "ready", // 'ready' | 'reloading' | 'in-flight'
  windVec: [0, 0, 0],

  // Multiplayer room & identity
  roomId: generateRoomCode(),
  callsign: `Commander-${Math.floor(100 + Math.random() * 900)}`,
  playerColorHex: TANK_PALETTE[0],
  fragLimit: 5,
  multiplayerStatus: {
    connected: false,
    peerId: null,
    roomId: null,
    isHost: true,
    remotePeerCount: 0,
    totalPlayers: 1,
    shopReadyCount: 0,
    transport: "offline",
    hardwareTier: "medium",
    roster: [],
    killFeed: [],
    chatLog: [],
  },

  // Scorched Earth Economy & Armory Inventory
  cash: ECONOMY_RULES.startingCash,
  inventory: createStarterInventory(),
  homingArmed: false,
  tracersActive: true,
  shopReady: false,

  // Score & combat tracking
  score: 0,
  kills: 0,
  deaths: 0,
  shots: 0,
  startTime: null,
  fuelUsed: 0,

  // Player physical & defense state
  playerPosition: { x: 0, y: 0, z: 21 },
  hp: 100,
  maxHp: 100,
  shieldType: "none", // 'none' | 'energy' | 'heavy' | 'mag'
  shieldHp: 0,
  maxShieldHp: 0,
  parachuteOpen: false,
  alive: true,
  respawnCountdownS: 0,
  fuel: FUEL_START,
  maxFuel: FUEL_MAX,

  // Weapon configuration
  currentWeapon: "baby-missile",
  weaponConfig: {
    velocity: 50,
    angle: 45,
    heading: 0,
  },

  // ULG 2.0 telemetry & talking tank quips
  ulgTelemetry: null,
  gpuStats: null,
  activeQuip: null,

  // Legacy entity compat fields
  targets: [],
  projectiles: [],
  particles: [],

  // Actions - Game Status & Match Setup
  setGameStatus: (status) =>
    set((state) => ({
      previousGameStatus: state.gameStatus,
      gameStatus: status,
    })),

  goToPreviousStatus: () =>
    set((state) => ({
      gameStatus: state.previousGameStatus || "menu",
      previousGameStatus: null,
    })),

  setCurrentMode: (mode) => set({ currentMode: mode }),
  setFiringMode: (firingMode) => set({ firingMode }),
  setCurrentLevel: (level) => set({ currentLevel: level }),
  setSelectedPlanetId: (planetId) => set({ selectedPlanetId: planetId }),
  setWorldRotation: (worldRotation) => set({ worldRotation: Boolean(worldRotation) }),
  setTalkingTanks: (talkingTanks) => set({ talkingTanks: Boolean(talkingTanks) }),
  setTotalRounds: (totalRounds) => set({ totalRounds: Math.max(1, Math.min(10, Number(totalRounds) || 5)) }),
  setRoundNumber: (roundNumber) => set({ roundNumber: Math.max(1, Number(roundNumber) || 1) }),
  setRoomId: (roomId) => set({ roomId }),
  setCallsign: (callsign) => set({ callsign: String(callsign || "").slice(0, 20) }),
  setPlayerColorHex: (playerColorHex) => set({ playerColorHex }),
  setFragLimit: (fragLimit) => set({ fragLimit: Math.max(1, Math.min(25, Number(fragLimit) || 5)) }),
  setMultiplayerStatus: (multiplayerStatus) => set({ multiplayerStatus }),
  setTankSystems: (tankSystems) => set({ tankSystems }),
  setWeaponStatus: (weaponStatus) => set({ weaponStatus }),
  setUlgTelemetry: (ulgTelemetry) => set({ ulgTelemetry }),
  setGpuStats: (gpuStats) => set({ gpuStats }),
  setWindVec: (windVec) => set({ windVec: Array.isArray(windVec) ? [...windVec] : [0, 0, 0] }),
  setActiveTurn: ({ peerId, name, secondsLeft = 25 }) =>
    set({
      activeTurnPeerId: peerId,
      activeTurnName: name || peerId,
      turnSecondsLeft: secondsLeft,
    }),
  setTurnSecondsLeft: (secondsLeft) => set({ turnSecondsLeft: Math.max(0, Number(secondsLeft) || 0) }),
  setVolleyLocked: (volleyLocked) => set({ volleyLocked: Boolean(volleyLocked) }),
  setShopReady: (shopReady) => set({ shopReady: Boolean(shopReady) }),
  setActiveQuip: (activeQuip) => set({ activeQuip }),

  // Actions - Scorched Earth Economy & Armory Shop
  addCash: (amount) =>
    set((state) => ({ cash: Math.max(0, state.cash + Math.round(Number(amount) || 0)) })),

  buyWeapon: (weaponId) => {
    const spec = getWeaponById(weaponId);
    const state = get();
    if (!spec || spec.infinite || state.cash < spec.price) return false;
    const prevCount = Number(state.inventory.weapons[spec.id]) || 0;
    set({
      cash: state.cash - spec.price,
      inventory: {
        ...state.inventory,
        weapons: {
          ...state.inventory.weapons,
          [spec.id]: prevCount + spec.packSize,
        },
      },
    });
    return true;
  },

  buyAccessory: (accessoryId) => {
    const acc = getAccessoryById(accessoryId);
    const state = get();
    if (!acc || state.cash < acc.price) return false;
    const prevCount = Number(state.inventory.accessories[acc.id]) || 0;
    if (prevCount >= acc.maxStack) return false;
    set({
      cash: state.cash - acc.price,
      inventory: {
        ...state.inventory,
        accessories: {
          ...state.inventory.accessories,
          [acc.id]: Math.min(acc.maxStack, prevCount + acc.packSize),
        },
      },
    });
    return true;
  },

  getWeaponAmmo: (weaponId) => {
    const spec = getWeaponById(weaponId);
    if (spec.infinite) return Infinity;
    return Number(get().inventory.weapons[spec.id]) || 0;
  },

  getAccessoryCount: (accessoryId) => {
    return Number(get().inventory.accessories[accessoryId]) || 0;
  },

  consumeWeaponAmmo: (weaponId) => {
    const spec = getWeaponById(weaponId);
    if (spec.infinite) return true;
    const state = get();
    const cur = Number(state.inventory.weapons[spec.id]) || 0;
    if (cur <= 0) return false;
    const next = cur - 1;
    const nextWeapons = { ...state.inventory.weapons, [spec.id]: next };
    set({
      inventory: { ...state.inventory, weapons: nextWeapons },
      currentWeapon: next <= 0 ? "baby-missile" : state.currentWeapon,
    });
    return true;
  },

  consumeParachute: () => {
    const state = get();
    const cur = Number(state.inventory.accessories.parachute) || 0;
    if (cur <= 0) return false;
    set({
      inventory: {
        ...state.inventory,
        accessories: { ...state.inventory.accessories, parachute: cur - 1 },
      },
    });
    return true;
  },

  activateShield: (accessoryId = null) => {
    const state = get();
    const order = accessoryId
      ? [accessoryId]
      : ["mag-deflector", "heavy-shield", "energy-shield"];
    for (const id of order) {
      const count = Number(state.inventory.accessories[id]) || 0;
      const spec = getAccessoryById(id);
      if (count > 0 && spec?.shieldType) {
        set({
          shieldType: spec.shieldType,
          shieldHp: spec.shieldHp,
          maxShieldHp: spec.shieldHp,
          inventory: {
            ...state.inventory,
            accessories: { ...state.inventory.accessories, [id]: count - 1 },
          },
        });
        return { shieldType: spec.shieldType, shieldHp: spec.shieldHp, maxShieldHp: spec.shieldHp };
      }
    }
    return null;
  },

  useBattery: () => {
    const state = get();
    const count = Number(state.inventory.accessories.battery) || 0;
    if (count <= 0 || !state.alive) return false;
    const spec = getAccessoryById("battery");
    set({
      hp: Math.min(state.maxHp, state.hp + (spec?.healHp || 40)),
      inventory: {
        ...state.inventory,
        accessories: { ...state.inventory.accessories, battery: count - 1 },
      },
    });
    return true;
  },

  useFuelCanister: () => {
    const state = get();
    const count = Number(state.inventory.accessories["fuel-tank"]) || 0;
    if (count <= 0) return false;
    const spec = getAccessoryById("fuel-tank");
    set({
      fuel: Math.min(state.maxFuel, state.fuel + (spec?.fuelGain || 240)),
      inventory: {
        ...state.inventory,
        accessories: { ...state.inventory.accessories, "fuel-tank": count - 1 },
      },
    });
    return true;
  },

  armHeatGuidance: () => {
    const state = get();
    if (state.homingArmed) {
      set({ homingArmed: false });
      return false;
    }
    const count = Number(state.inventory.accessories["heat-guidance"]) || 0;
    if (count <= 0) return false;
    set({ homingArmed: true });
    return true;
  },

  consumeHeatGuidance: () => {
    const state = get();
    if (!state.homingArmed) return false;
    const count = Number(state.inventory.accessories["heat-guidance"]) || 0;
    set({
      homingArmed: false,
      inventory: {
        ...state.inventory,
        accessories: { ...state.inventory.accessories, "heat-guidance": Math.max(0, count - 1) },
      },
    });
    return true;
  },

  toggleTracers: () => set((state) => ({ tracersActive: !state.tracersActive })),

  recordRoundDamageDealt: (dmg) =>
    set((state) => ({ roundDamageDealt: state.roundDamageDealt + Math.max(0, Number(dmg) || 0) })),

  recordBuildingCollapsed: (count = 1) =>
    set((state) => ({ roundBuildingsCollapsed: state.roundBuildingsCollapsed + count })),

  finishRoundWithPayout: ({ wonRound = false, winnerName = "" } = {}) => {
    const state = get();
    const payout = computeRoundPayout({
      damageDealt: state.roundDamageDealt,
      kills: state.roundKills,
      buildingsCollapsed: state.roundBuildingsCollapsed,
      wonRound,
      survived: state.alive,
      selfDestructed: state.roundSelfDestructed,
      currentCash: state.cash,
    });
    const isFinal = state.roundNumber >= state.totalRounds;
    set({
      cash: state.cash + payout.totalEarned,
      roundWins: state.roundWins + (wonRound ? 1 : 0),
      lastRoundPayout: payout,
      roundWinnerName: winnerName || (wonRound ? state.callsign : "Arena"),
      gameStatus: isFinal ? "tournament-over" : "round-summary",
      shopReady: false,
    });
    return payout;
  },

  advanceToNextRoundShop: () => {
    const state = get();
    const nextRound = state.roundNumber + 1;
    let nextPlanet = state.selectedPlanetId;
    if (state.worldRotation) {
      const idx = WORLD_ROTATION_ORDER.indexOf(state.selectedPlanetId);
      nextPlanet = WORLD_ROTATION_ORDER[(idx + 1) % WORLD_ROTATION_ORDER.length];
    }
    set({
      roundNumber: nextRound,
      selectedPlanetId: nextPlanet,
      roundDamageDealt: 0,
      roundKills: 0,
      roundBuildingsCollapsed: 0,
      roundSelfDestructed: false,
      shopReady: false,
      volleyLocked: false,
      gameStatus: "shop",
    });
    return { roundNumber: nextRound, planetId: nextPlanet };
  },

  // Actions - Scoring
  incrementKills: () =>
    set((state) => ({
      kills: state.kills + 1,
      roundKills: state.roundKills + 1,
      score: state.score + 100,
    })),

  incrementDeaths: () =>
    set((state) => ({
      deaths: state.deaths + 1,
    })),

  incrementShots: () =>
    set((state) => ({
      shots: state.shots + 1,
    })),

  updateScore: (score) => set({ score }),

  addFuelUsed: (amount) =>
    set((state) => ({
      fuelUsed: state.fuelUsed + amount,
    })),

  // Actions - Health, Shields & Parachute
  applyDamage: (amount, { bypassShield = false, suicide = false } = {}) =>
    set((state) => {
      const raw = Math.max(0, Number(amount) || 0);
      let shieldHp = state.shieldHp;
      let shieldType = state.shieldType;
      let hullDmg = raw;

      if (!bypassShield && shieldHp > 0 && raw > 0) {
        const absorbed = Math.min(shieldHp, raw);
        shieldHp -= absorbed;
        hullDmg = raw - absorbed;
        if (shieldHp <= 0) shieldType = "none";
      }

      const nextHp = Math.max(0, state.hp - hullDmg);
      return {
        hp: nextHp,
        shieldHp,
        shieldType,
        alive: nextHp > 0,
        roundSelfDestructed: state.roundSelfDestructed || (suicide && nextHp <= 0),
      };
    }),

  setHp: (hp) =>
    set((state) => {
      const clamped = Math.max(0, Math.min(state.maxHp, Number(hp) || 0));
      return { hp: clamped, alive: clamped > 0 };
    }),

  setShieldState: ({ shieldType = "none", shieldHp = 0, maxShieldHp = 0 }) =>
    set({ shieldType, shieldHp, maxShieldHp }),

  setParachuteOpen: (parachuteOpen) => set({ parachuteOpen: Boolean(parachuteOpen) }),
  setAlive: (alive) => set({ alive: Boolean(alive) }),
  setRespawnCountdown: (seconds) => set({ respawnCountdownS: Math.max(0, Number(seconds) || 0) }),

  respawnLocalPlayer: () =>
    set((state) => ({
      hp: state.maxHp,
      fuel: state.maxFuel,
      shieldType: "none",
      shieldHp: 0,
      maxShieldHp: 0,
      parachuteOpen: false,
      alive: true,
      respawnCountdownS: 0,
    })),

  // Actions - Fuel Management
  consumeFuel: (amount) =>
    set((state) => {
      const newFuel = Math.max(0, state.fuel - amount);
      return {
        fuel: newFuel,
        fuelUsed: state.fuelUsed + amount,
      };
    }),

  addFuel: (amount) =>
    set((state) => ({
      fuel: Math.min(state.maxFuel, state.fuel + amount),
    })),

  setFuel: (amount) => set({ fuel: Math.max(0, Math.min(get().maxFuel, amount)) }),

  // Actions - Player & Weapon
  setPlayerPosition: (position) => set({ playerPosition: position }),
  setWeapon: (weaponId) => set({ currentWeapon: weaponId }),

  updateWeaponConfig: (config) =>
    set((state) => ({
      weaponConfig: { ...state.weaponConfig, ...config },
    })),

  setVelocity: (velocity) =>
    set((state) => ({
      weaponConfig: { ...state.weaponConfig, velocity },
    })),

  setAngle: (angle) =>
    set((state) => ({
      weaponConfig: { ...state.weaponConfig, angle },
    })),

  setHeading: (heading) =>
    set((state) => ({
      weaponConfig: { ...state.weaponConfig, heading },
    })),

  // Actions - Legacy Entities
  setTargets: (targets) => set({ targets }),
  addTarget: (target) => set((state) => ({ targets: [...state.targets, target] })),
  removeTarget: (targetId) =>
    set((state) => ({ targets: state.targets.filter((t) => t.id !== targetId) })),

  // Actions - Game & Tournament Control
  startGame: () =>
    set((state) => {
      // Classic Scorched Earth Auto-Defense: raise strongest owned shield automatically!
      let shieldType = "none";
      let shieldHp = 0;
      let maxShieldHp = 0;
      const accessories = { ...state.inventory.accessories };
      if ((accessories["auto-defense"] || 0) > 0) {
        for (const id of ["mag-deflector", "heavy-shield", "energy-shield"]) {
          if ((accessories[id] || 0) > 0) {
            const spec = getAccessoryById(id);
            accessories[id] -= 1;
            shieldType = spec.shieldType;
            shieldHp = spec.shieldHp;
            maxShieldHp = spec.shieldHp;
            break;
          }
        }
      }
      return {
        gameStatus: "playing",
        startTime: Date.now(),
        score: state.roundNumber > 1 ? state.score : 0,
        kills: state.roundNumber > 1 ? state.kills : 0,
        deaths: state.roundNumber > 1 ? state.deaths : 0,
        shots: state.roundNumber > 1 ? state.shots : 0,
        fuelUsed: 0,
        fuel: FUEL_START,
        hp: 100,
        alive: true,
        parachuteOpen: false,
        volleyLocked: false,
        respawnCountdownS: 0,
        shieldType,
        shieldHp,
        maxShieldHp,
        inventory: { ...state.inventory, accessories },
      };
    }),

  resetTournament: () =>
    set({
      roundNumber: 1,
      roundWins: 0,
      cash: ECONOMY_RULES.startingCash,
      inventory: createStarterInventory(),
      score: 0,
      kills: 0,
      deaths: 0,
      shots: 0,
      fuelUsed: 0,
      fuel: FUEL_START,
      hp: 100,
      shieldType: "none",
      shieldHp: 0,
      maxShieldHp: 0,
      alive: true,
      homingArmed: false,
      shopReady: false,
      volleyLocked: false,
      roundDamageDealt: 0,
      roundKills: 0,
      roundBuildingsCollapsed: 0,
      roundSelfDestructed: false,
      lastRoundPayout: null,
      currentWeapon: "baby-missile",
      weaponConfig: { velocity: 50, angle: 45, heading: 0 },
    }),

  resetGame: () =>
    set({
      score: 0,
      kills: 0,
      deaths: 0,
      shots: 0,
      fuelUsed: 0,
      fuel: FUEL_START,
      hp: 100,
      shieldType: "none",
      shieldHp: 0,
      maxShieldHp: 0,
      alive: true,
      parachuteOpen: false,
      volleyLocked: false,
      respawnCountdownS: 0,
      startTime: null,
      targets: [],
      projectiles: [],
      particles: [],
      currentWeapon: "baby-missile",
      weaponConfig: {
        velocity: 50,
        angle: 45,
        heading: 0,
      },
    }),

  victoryAchieved: () => set({ gameStatus: "victory" }),
  defeatSuffered: () => set({ gameStatus: "defeat" }),

  // Classic Scorched Earth power cap: damaged tank loses max firing velocity until repaired with Battery!
  getMaxVelocityCap: () => {
    const { hp, maxHp } = get();
    return Math.max(40, Math.round(40 + 60 * (Math.max(0, hp) / Math.max(1, maxHp))));
  },

  // Computed values
  getElapsedTime: () => {
    const { startTime } = get();
    if (!startTime) return 0;
    return Math.floor((Date.now() - startTime) / 1000);
  },

  getCurrentScore: () => {
    const { kills, deaths, shots, fuelUsed, currentMode } = get();
    const elapsedTime = get().getElapsedTime();
    if (currentMode === "pvp") {
      return kills * 150 - deaths * 50 - shots * 10;
    }
    return kills * 100 - shots * 30 - Math.floor(fuelUsed * 0.5) - elapsedTime;
  },

  getAccuracy: () => {
    const { kills, shots } = get();
    return shots > 0 ? (kills / shots) * 100 : 0;
  },

  getFuelPercentage: () => {
    const { fuel, maxFuel } = get();
    return (fuel / maxFuel) * 100;
  },

  isFuelCritical: () => {
    return get().getFuelPercentage() < 20;
  },

  canMove: () => {
    return get().alive && get().fuel > 0;
  },

  canShoot: (fuelCost = 0) => {
    const state = get();
    return state.alive && state.fuel >= Math.max(5, fuelCost);
  },
}));
