import { TANK_PARTS } from "./engine/ulgTankMechanics.js";
import { useEffect, useRef, useState } from "react";
import { useGameStore } from "./state/stores/gameStore";
import { useSettingsStore } from "./state/stores/settingsStore";
import { useAudio } from "./hooks/useAudio";
import { useOpenGameSDK } from "./hooks/useOpenGameSDK";
import { createObliterateArena } from "./renderer/ObliterateArenaScene.js";
import { computeAnalogStickVector } from "./renderer/arenaInputController.js";
import { getWeaponSpec } from "./engine/ulgMaterialCatalog.js";
import {
  FIRING_MODES,
  SCORCHED_WEAPON_LIST,
} from "./engine/scorchedArsenal.js";
import {
  buildInviteUrl,
  parseMultiplayerUrlParams,
} from "./net/ObliterateMultiplayer.js";
import MainMenu from "./components/ui/menus/MainMenu";
import MultiplayerLobby from "./components/ui/menus/MultiplayerLobby";
import ArmoryShop from "./components/ui/menus/ArmoryShop";
import SettingsMenu from "./components/ui/menus/SettingsMenu";
import PauseMenu from "./components/ui/menus/PauseMenu";
import DefeatScreen from "./components/ui/menus/DefeatScreen";
import CreditsScreen from "./components/ui/menus/CreditsScreen";
import Icon from "./components/ui/common/Icon";
import MusicMuteButton from "./components/ui/common/MusicMuteButton";
import "./App.css";

function App() {
  const mountRef = useRef(null);
  const arenaRef = useRef(null);
  const joystickRef = useRef(null);
  const joystickPointerIdRef = useRef(null);
  const keysRef = useRef({ w: false, a: false, s: false, d: false, analogX: 0, analogY: 0 });
  const sdkRef = useRef({ sdk: null, sdkReady: false });

  const [urlParams] = useState(() => parseMultiplayerUrlParams());

  // Store selectors
  const gameStatus = useGameStore((s) => s.gameStatus);
  const currentMode = useGameStore((s) => s.currentMode);
  const firingMode = useGameStore((s) => s.firingMode);
  const selectedPlanetId = useGameStore((s) => s.selectedPlanetId);
  const roomId = useGameStore((s) => s.roomId);
  const roundNumber = useGameStore((s) => s.roundNumber);
  const totalRounds = useGameStore((s) => s.totalRounds);
  const roundWins = useGameStore((s) => s.roundWins);
  const lastRoundPayout = useGameStore((s) => s.lastRoundPayout);
  const roundWinnerName = useGameStore((s) => s.roundWinnerName);

  const multiplayerStatus = useGameStore((s) => s.multiplayerStatus);
  const ulgTelemetry = useGameStore((s) => s.ulgTelemetry);
  const gpuStats = useGameStore((s) => s.gpuStats);
  const windVec = useGameStore((s) => s.windVec);
  const activeTurnPeerId = useGameStore((s) => s.activeTurnPeerId);
  const activeTurnName = useGameStore((s) => s.activeTurnName);
  const turnSecondsLeft = useGameStore((s) => s.turnSecondsLeft);
  const volleyLocked = useGameStore((s) => s.volleyLocked);
  const weaponStatus = useGameStore((s) => s.weaponStatus);
  const tankSystems = useGameStore((s) => s.tankSystems);

  const velocity = useGameStore((s) => s.weaponConfig.velocity);
  const angle = useGameStore((s) => s.weaponConfig.angle);
  const heading = useGameStore((s) => s.weaponConfig.heading);
  const currentWeapon = useGameStore((s) => s.currentWeapon);
  const inventory = useGameStore((s) => s.inventory);
  const cash = useGameStore((s) => s.cash);
  const homingArmed = useGameStore((s) => s.homingArmed);
  const tracersActive = useGameStore((s) => s.tracersActive);
  const setVelocity = useGameStore((s) => s.setVelocity);
  const setAngle = useGameStore((s) => s.setAngle);
  const setHeading = useGameStore((s) => s.setHeading);
  const setWeapon = useGameStore((s) => s.setWeapon);

  const kills = useGameStore((s) => s.kills);
  const deaths = useGameStore((s) => s.deaths);
  const shots = useGameStore((s) => s.shots);
  const hp = useGameStore((s) => s.hp);
  const maxHp = useGameStore((s) => s.maxHp);
  const shieldType = useGameStore((s) => s.shieldType);
  const shieldHp = useGameStore((s) => s.shieldHp);
  const maxShieldHp = useGameStore((s) => s.maxShieldHp);
  const alive = useGameStore((s) => s.alive);
  const respawnCountdownS = useGameStore((s) => s.respawnCountdownS);
  const fuel = useGameStore((s) => s.fuel);
  const maxFuel = useGameStore((s) => s.maxFuel);
  const fuelUsed = useGameStore((s) => s.fuelUsed);
  const isFuelCritical = useGameStore((s) => s.isFuelCritical);
  const getElapsedTime = useGameStore((s) => s.getElapsedTime);
  const getCurrentScore = useGameStore((s) => s.getCurrentScore);
  const getAccuracy = useGameStore((s) => s.getAccuracy);
  const getMaxVelocityCap = useGameStore((s) => s.getMaxVelocityCap);

  // Settings
  const particleDensity = useSettingsStore((s) => s.particleDensity);
  const pixelSize = useSettingsStore((s) => s.pixelSize);
  const postProcessing = useSettingsStore((s) => s.postProcessing);

  // Audio + OGP SDK
  const audio = useAudio();
  const { sdk, sdkReady } = useOpenGameSDK("552e3a87-a8f7-4035-b169-5a35b04e1d31");
  useEffect(() => {
    sdkRef.current = { sdk, sdkReady };
  }, [sdk, sdkReady]);

  // Local UI state
  const [botCount, setBotCount] = useState(() => urlParams.botCount || (urlParams.autoJoin ? 0 : 2));
  const [defeatReason, setDefeatReason] = useState(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [chatDraft, setChatDraft] = useState("");
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [followCam, setFollowCam] = useState(() => firingMode !== FIRING_MODES.REALTIME);
  const [joystickPos, setJoystickPos] = useState({ x: 0, y: 0 });
  const [joystickActive, setJoystickActive] = useState(false);
  const [aimLockInfo, setAimLockInfo] = useState(null);
  const [liveStatusMsg, setLiveStatusMsg] = useState("");
  const [contextLosses, setContextLosses] = useState(0);

  const victory = gameStatus === "victory";
  const isRoundSummary = gameStatus === "round-summary" || gameStatus === "tournament-over";
  const isArenaMounted =
    ["playing", "paused", "victory", "round-summary", "tournament-over"].includes(gameStatus);

  // The platform SDK covers the page with a transparent full-screen frame when it
  // saves points, and never removes it if its dialog goes unseen. Allow it on the
  // results screens only, or it swallows every click and key of the next match.
  useEffect(() => {
    const onResults = ["defeat", "victory", "round-summary", "tournament-over"].includes(gameStatus);
    document.documentElement.toggleAttribute("data-results", onResults);
    if (!onResults) {
      if (document.activeElement?.tagName === "IFRAME") document.activeElement.blur();
      window.focus();
    }
  }, [gameStatus]);

  // Apply URL invite parameters once at mount
  useEffect(() => {
    const st = useGameStore.getState();
    if (urlParams.roomId) st.setRoomId(urlParams.roomId);
    if (urlParams.planetId) st.setSelectedPlanetId(urlParams.planetId);
    if (urlParams.mode) st.setCurrentMode(urlParams.mode);
    if (urlParams.firingMode) st.setFiringMode(urlParams.firingMode);
    if (urlParams.totalRounds) st.setTotalRounds(urlParams.totalRounds);
    if (urlParams.callsign) st.setCallsign(urlParams.callsign);
    if (urlParams.autoJoin || urlParams.isTestMode) {
      if (!urlParams.mode) st.setCurrentMode("pvp");
      if (!urlParams.firingMode && urlParams.isTestMode) {
        st.setFiringMode(FIRING_MODES.REALTIME);
      }
      st.startGame();
    }
  }, [urlParams]);


  useEffect(() => {
    if (gameStatus === "playing") {
      audio.stopMusic();
      audio.playMusic("game");
    }
  }, [gameStatus, audio]);

  useEffect(() => () => audio.stopMusic(), [audio]);

  // Global keyboard shortcut [M] to mute/unmute music on any screen
  useEffect(() => {
    const handleMusicKey = (event) => {
      if (event.target?.tagName === "INPUT" || event.target?.tagName === "TEXTAREA") return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        useSettingsStore.getState().toggleMusicMute();
        audio.playSFX("ui-click", { volume: 0.16 });
      }
    };
    window.addEventListener("keydown", handleMusicKey);
    return () => window.removeEventListener("keydown", handleMusicKey);
  }, [audio]);

  useEffect(() => {
    if (gameStatus !== "playing") return;
    const id = setInterval(() => {
      if (useGameStore.getState().isFuelCritical() && useGameStore.getState().gameStatus === "playing") {
        audio.playSFX("low-fuel", { volume: 0.2 });
      }
    }, 3000);
    return () => clearInterval(id);
  }, [gameStatus, audio]);

  // Mount & manage the overhauled ULG 2.0 + PeerCompute Multi-World 3D Arena
  useEffect(() => {
    if (!isArenaMounted || !mountRef.current) return;

    const st = useGameStore.getState();
    if (!st.startTime) st.startGame();

    const arena = createObliterateArena({
      container: mountRef.current,
      store: useGameStore,
      audio,
      sdkRef,
      keysRef,
      options: {
        planetId: st.selectedPlanetId,
        mode: st.currentMode || "pvp",
        firingMode: st.firingMode || FIRING_MODES.TURN_BASED,
        roomId: st.roomId,
        callsign: st.callsign,
        colorHex: st.playerColorHex,
        seed: 20261222 + st.roundNumber * 7919,
        botCount,
        relayUrl: urlParams.relayUrl || "",
        settings: { pixelSize, postProcessing, particleDensity },
      },
      onDefeat: (reason) => setDefeatReason(reason),
      onContextLost: () => setContextLosses((n) => n + 1),
      onAimTargetChange: (lock) => {
        setAimLockInfo(lock);
        if (lock && !lock.following) {
          setLiveStatusMsg(
            lock.capped
              ? `Aimed at max capped power ${lock.velocity}%, elevation ${lock.angle} degrees, azimuth ${lock.heading} degrees`
              : `Target aimed: power ${lock.velocity}%, elevation ${lock.angle} degrees, azimuth ${lock.heading} degrees`,
          );
        }
      },
    });
    arenaRef.current = arena;

    return () => {
      arenaRef.current = null;
      arena.dispose();
    };
  }, [
    isArenaMounted,
    selectedPlanetId,
    currentMode,
    firingMode,
    roomId,
    roundNumber,
    botCount,
    pixelSize,
    particleDensity,
    postProcessing,
    audio,
    urlParams.relayUrl,
    contextLosses,
  ]);

  // Owned weapons list for carousel & keyboard cycling
  const ownedWeapons = SCORCHED_WEAPON_LIST.filter(
    (w) => w.infinite || (Number(inventory.weapons[w.id]) || 0) > 0,
  );

  const resetAllDriveInputs = () => {
    keysRef.current.w = false;
    keysRef.current.a = false;
    keysRef.current.s = false;
    keysRef.current.d = false;
    keysRef.current.analogX = 0;
    keysRef.current.analogY = 0;
    joystickPointerIdRef.current = null;
    setJoystickActive(false);
    setJoystickPos({ x: 0, y: 0 });
  };

  // Clear any held movement whenever match pauses, blurs, or hides
  useEffect(() => {
    if (gameStatus !== "playing") {
      resetAllDriveInputs();
    }
  }, [gameStatus]);

  // Keyboard controls (deliberate fire, accessible focus handling, fine/coarse aim, release safety)
  useEffect(() => {
    if (!isArenaMounted) return;

    // WASD by position, so other keyboard layouts can drive too.
    const gameKey = (event) => {
      const byPlace = { KeyW: "w", KeyA: "a", KeyS: "s", KeyD: "d" }[event.code];
      return byPlace && !/^[a-z]$/i.test(event.key) ? byPlace : String(event.key || "").toLowerCase();
    };

    const isTextEntryTarget = (target) =>
      Boolean(target?.closest?.("input:not([type='range']):not([type='checkbox']), textarea, select, [contenteditable='true']"));

    const isInteractiveUiTarget = (target) =>
      Boolean(target?.closest?.("button, a, summary, input, textarea, select, [role='button'], [contenteditable='true']"));

    const handleKeyDown = (event) => {
      const target = event.target;
      const key = gameKey(event);

      if (key === "escape") {
        event.preventDefault();
        resetAllDriveInputs();
        if (showHelp) {
          setShowHelp(false);
          return;
        }
        if (showScoreboard) {
          setShowScoreboard(false);
          return;
        }
        if (showChat) {
          setShowChat(false);
          return;
        }
        const stEsc = useGameStore.getState();
        if (stEsc.gameStatus === "playing") stEsc.setGameStatus("paused");
        else if (stEsc.gameStatus === "paused") stEsc.setGameStatus("playing");
        return;
      }

      if (isTextEntryTarget(target)) return;
      // A slider keeps its own arrow keys. Every other key still drives the tank.
      if (target?.type === "range" && /^(Arrow|Page|Home|End)/.test(event.key)) return;

      const st = useGameStore.getState();
      if (st.gameStatus !== "playing") return;

      if (key === "w" || key === "a" || key === "s" || key === "d") {
        keysRef.current[key] = true;
        return;
      }

      const adj = (normal, fine, coarse) => {
        if (event.shiftKey) return fine;
        if (event.ctrlKey || event.metaKey) return coarse;
        return normal;
      };

      const cfg = st.weaponConfig;
      const maxVel = st.getMaxVelocityCap();

      if (event.key === " ") {
        // Keep firing deliberate: do not hijack Space when activating focused HUD controls or auto-repeating
        if (isInteractiveUiTarget(target)) return;
        event.preventDefault();
        if (event.repeat) return;
        arenaRef.current?.fireLocalWeapon();
      } else if (key === "q" || event.key === "ArrowLeft") {
        event.preventDefault();
        st.setHeading((cfg.heading - adj(5, 1, 15) + 360) % 360);
      } else if (key === "e" || event.key === "ArrowRight") {
        event.preventDefault();
        st.setHeading((cfg.heading + adj(5, 1, 15)) % 360);
      } else if (key === "r" || event.key === "ArrowUp") {
        event.preventDefault();
        st.setAngle(Math.max(0, Math.min(90, cfg.angle + adj(5, 1, 15))));
      } else if (key === "f" || event.key === "ArrowDown") {
        event.preventDefault();
        st.setAngle(Math.max(0, Math.min(90, cfg.angle - adj(5, 1, 15))));
      } else if (key === "t" || event.key === "+" || event.key === "=" || event.key === "PageUp") {
        event.preventDefault();
        st.setVelocity(Math.max(10, Math.min(maxVel, cfg.velocity + adj(5, 1, 10))));
      } else if (key === "g" || event.key === "-" || event.key === "_" || event.key === "PageDown") {
        event.preventDefault();
        st.setVelocity(Math.max(10, Math.min(maxVel, cfg.velocity - adj(5, 1, 10))));
      } else if (key === "[" || key === "]") {
        event.preventDefault();
        const available = SCORCHED_WEAPON_LIST.filter(
          (w) => w.infinite || (Number(st.inventory.weapons[w.id]) || 0) > 0,
        );
        const curIdx = Math.max(0, available.findIndex((w) => w.id === st.currentWeapon));
        const nextIdx = (curIdx + (key === "]" ? 1 : -1) + available.length) % available.length;
        if (available[nextIdx]) {
          st.setWeapon(available[nextIdx].id);
          audio.playSFX("ui-click", { volume: 0.16 });
        }
      } else if (key >= "1" && key <= "9") {
        const available = SCORCHED_WEAPON_LIST.filter(
          (w) => w.infinite || (Number(st.inventory.weapons[w.id]) || 0) > 0,
        );
        const w = available[Number(key) - 1];
        if (w) {
          st.setWeapon(w.id);
          audio.playSFX("ui-click", { volume: 0.16 });
        }
      } else if (key === "b") {
        event.preventDefault();
        if (st.useBattery()) audio.playSFX("hit", { volume: 0.22 });
      } else if (key === "v") {
        event.preventDefault();
        arenaRef.current?.activateLocalShield();
      } else if (key === "c") {
        event.preventDefault();
        arenaRef.current?.focusLocalTank();
      } else if (key === "tab") {
        if (!event.shiftKey && !isInteractiveUiTarget(target)) {
          event.preventDefault();
          setShowScoreboard(true);
        }
      } else if (key === "h") {
        event.preventDefault();
        audio.playSFX("ui-click", { volume: 0.18 });
        setShowHelp((prev) => !prev);
      }
    };

    // A mouse or finger press must not leave the control focused, or the next Space
    // presses it again instead of firing. Tab focus is left alone.
    const handleClick = (event) => {
      const el = document.activeElement;
      const byPointer = event.detail > 0;
      if (byPointer && el?.closest?.(".arena-root") && el.matches("button, input[type='range']")) el.blur();
    };

    const handleKeyUp = (event) => {
      const key = gameKey(event);
      if (key === "w" || key === "a" || key === "s" || key === "d") {
        keysRef.current[key] = false;
      }
      if (key === "tab") setShowScoreboard(false);
    };

    const handleWindowBlur = () => {
      resetAllDriveInputs();
      setShowScoreboard(false);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) resetAllDriveInputs();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("click", handleClick);
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("click", handleClick);
      window.removeEventListener("blur", handleWindowBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [isArenaMounted, audio, showHelp, showScoreboard, showChat]);

  const applyStickClientPosition = (clientX, clientY) => {
    const el = joystickRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dx = clientX - rect.left - rect.width / 2;
    const dy = clientY - rect.top - rect.height / 2;
    const stick = computeAnalogStickVector(dx, dy, 40, 0.16);
    setJoystickPos({ x: stick.knobX, y: stick.knobY });
    keysRef.current.analogX = stick.analogX;
    keysRef.current.analogY = stick.analogY;
  };

  const handleJoystickPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    joystickPointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setJoystickActive(true);
    applyStickClientPosition(e.clientX, e.clientY);
  };

  const handleJoystickPointerMove = (e) => {
    if (joystickPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    applyStickClientPosition(e.clientX, e.clientY);
  };

  const handleJoystickPointerRelease = (e) => {
    if (joystickPointerIdRef.current !== null && e.pointerId !== joystickPointerIdRef.current) return;
    if (e.currentTarget?.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
    }
    joystickPointerIdRef.current = null;
    setJoystickActive(false);
    setJoystickPos({ x: 0, y: 0 });
    keysRef.current.analogX = 0;
    keysRef.current.analogY = 0;
  };

  const handleCopyInvite = async () => {
    const url = buildInviteUrl({
      roomId: multiplayerStatus.roomId || roomId,
      planetId: selectedPlanetId,
      mode: currentMode,
      firingMode,
    });
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      // ignore clipboard errors
    }
    audio.playSFX("ui-click", { volume: 0.2 });
  };

  const handleChatSubmit = (e) => {
    e.preventDefault();
    if (!chatDraft.trim()) return;
    arenaRef.current?.sendChatMessage(chatDraft);
    setChatDraft("");
  };

  const handleNextRoundShop = () => {
    const next = useGameStore.getState().advanceToNextRoundShop();
    arenaRef.current?.getMultiplayer?.()?.broadcastPhaseChange?.({
      matchPhase: "shop",
      roundNumber: next.roundNumber,
      planetId: next.planetId,
    });
  };

  const handleDeployRound = () => {
    useGameStore.getState().startGame();
  };

  const handleNewTournament = () => {
    useGameStore.getState().resetTournament();
    useGameStore.getState().setGameStatus("lobby");
  };

  // Screen routing
  if (gameStatus === "menu") {
    return (
      <>
        <MainMenu />
        <MusicMuteButton variant="floating" />
      </>
    );
  }
  if (gameStatus === "lobby") {
    return (
      <MultiplayerLobby
        botCount={botCount}
        setBotCount={setBotCount}
        onDeploy={handleDeployRound}
        onOpenShop={() => useGameStore.getState().setGameStatus("shop")}
      />
    );
  }
  if (gameStatus === "shop") {
    return <ArmoryShop onReadyDeploy={handleDeployRound} />;
  }
  if (gameStatus === "settings") return <SettingsMenu />;
  if (gameStatus === "defeat") {
    return (
      <>
        <DefeatScreen reason={defeatReason} />
        <MusicMuteButton variant="floating" />
      </>
    );
  }
  if (gameStatus === "credits") {
    return (
      <>
        <CreditsScreen />
        <MusicMuteButton variant="floating" />
      </>
    );
  }

  const activeWeaponSpec = getWeaponSpec(currentWeapon);
  const activeAmmo = activeWeaponSpec.infinite ? "∞" : (inventory.weapons[activeWeaponSpec.id] || 0);
  const maxVelCap = getMaxVelocityCap();
  const fuelPct = Math.max(0, Math.min(100, (fuel / maxFuel) * 100));
  const hpPct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const shieldPct = maxShieldHp > 0 ? Math.max(0, Math.min(100, (shieldHp / maxShieldHp) * 100)) : 0;

  const windSpeed = Math.hypot(windVec[0] || 0, windVec[2] || 0);
  const windDeg = ((Math.atan2(windVec[0] || 0, -(windVec[2] || 0)) * 180) / Math.PI + 360) % 360;

  const shieldStock =
    (inventory.accessories["mag-deflector"] || 0) +
    (inventory.accessories["heavy-shield"] || 0) +
    (inventory.accessories["energy-shield"] || 0);
  const batteryStock = inventory.accessories.battery || 0;
  const chuteStock = inventory.accessories.parachute || 0;
  const fuelCanStock = inventory.accessories["fuel-tank"] || 0;
  const homingStock = inventory.accessories["heat-guidance"] || 0;

  const isMyTurn =
    firingMode !== FIRING_MODES.TURN_BASED ||
    !activeTurnPeerId ||
    activeTurnPeerId === multiplayerStatus.peerId ||
    (multiplayerStatus.totalPlayers <= 1 && botCount === 0);

  return (
    <div className="arena-root">
      <div className="sr-only" role="status" aria-live="polite">
        {liveStatusMsg}
      </div>
      {gameStatus === "paused" && <PauseMenu />}

      <div
        ref={mountRef}
        className="arena-canvas-mount"
        aria-label="3D orbital battlefield — point to aim, click to fire, tap to aim on touch, drag to orbit, scroll or pinch to zoom"
      />

      {/* Top-Left: Hull HP, Shield Dome, Fuel, Cash & Scorched Earth Accessory Belt */}
      <div className="hud-card hud-top-left">
        <div className="hud-bar-group">
          <div className="hud-bar-label">
            <span>Hull</span>
            <span>{Math.ceil(hp)}%</span>
          </div>
          <div className="hud-bar-track">
            <div
              className="hud-bar-fill"
              style={{ width: `${hpPct}%`, backgroundColor: hpPct < 30 ? "#ff3b5c" : "#44eab9" }}
            />
          </div>
          {tankSystems && (
            <div className="hud-systems" role="group" aria-label="Tank systems">
              {Object.entries(TANK_PARTS).map(([id, { label }]) => {
                const health = tankSystems.parts[id];
                const state = health <= 0.02 ? "out" : health < 0.45 ? "bad" : health < 0.8 ? "worn" : "ok";
                const alert = id === "fuelTank" && tankSystems.onFire ? "FIRE" : id === "cooling" && tankSystems.hot ? "HOT" : null;
                return (
                  <span
                    key={id}
                    className={`hud-system ${alert ? "out" : state} ${tankSystems.repairing === id ? "repairing" : ""}`}
                    title={`${label}: ${Math.round(health * 100)}%${tankSystems.repairing === id ? ", crew repairing" : ""}`}
                  >
                    {alert || label}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {shieldHp > 0 && (
          <div className="hud-bar-group">
            <div className="hud-bar-label">
              <span>{shieldType.toUpperCase()} SHIELD</span>
              <span>{Math.ceil(shieldHp)}</span>
            </div>
            <div className="hud-bar-track">
              <div
                className="hud-bar-fill"
                style={{
                  width: `${shieldPct}%`,
                  background: shieldType === "mag" ? "#00ff88" : shieldType === "heavy" ? "#9c6bff" : "#00e5ff",
                }}
              />
            </div>
          </div>
        )}

        <div className={`hud-bar-group ${isFuelCritical() ? "fuel-critical" : ""}`}>
          <div className="hud-bar-label">
            <span>Fuel</span>
            <span>{Math.floor(fuel)} L</span>
          </div>
          <div className="hud-bar-track">
            <div
              className="hud-bar-fill"
              style={{
                width: `${fuelPct}%`,
                background: isFuelCritical() ? "#ff3333" : fuelPct < 45 ? "#ffaa00" : "#22d3ee",
              }}
            />
          </div>
        </div>

        <div className="hud-cash-row">
          <span className="hud-cash-val">${cash.toLocaleString()}</span>
          <span className="hud-chute-pill" title="Parachutes auto-deploy on fall">
            <Icon name="chute" /> ×{chuteStock}
          </span>
        </div>

        <div className="hud-acc-row">
          <button
            type="button"
            className="hud-acc-btn"
            disabled={shieldStock <= 0}
            onClick={() => arenaRef.current?.activateLocalShield()}
            aria-label="Activate shield"
            title="Activate Shield [V]"
          >
            <Icon name="shield" /> {shieldStock}
          </button>
          <button
            type="button"
            className="hud-acc-btn"
            disabled={batteryStock <= 0 || hp >= maxHp}
            onClick={() => {
              if (useGameStore.getState().useBattery()) audio.playSFX("hit", { volume: 0.22 });
            }}
            aria-label="Use battery"
            title="Use Battery (+40 HP & restore power) [B]"
          >
            <Icon name="battery" /> {batteryStock}
          </button>
          <button
            type="button"
            className="hud-acc-btn"
            disabled={fuelCanStock <= 0}
            onClick={() => {
              if (useGameStore.getState().useFuelCanister()) audio.playSFX("hit", { volume: 0.2 });
            }}
            aria-label="Refill fuel"
            title="Refill +240 Fuel"
          >
            <Icon name="fuel" /> {fuelCanStock}
          </button>
          <button
            type="button"
            className={`hud-acc-btn ${homingArmed ? "active" : ""}`}
            disabled={homingStock <= 0 && !homingArmed}
            onClick={() => useGameStore.getState().armHeatGuidance()}
            aria-pressed={homingArmed}
            aria-label="Heat guidance"
            title="Arm Heat Guidance Homing"
          >
            <Icon name="sight" /> {homingStock}
          </button>
          <button
            type="button"
            className={`hud-acc-btn ${tracersActive ? "active" : ""}`}
            onClick={() => useGameStore.getState().toggleTracers()}
            aria-pressed={tracersActive}
            aria-label="Tracer optics"
            title="Toggle Tracer Optics"
          >
            <Icon name="trace" />
          </button>
        </div>
      </div>

      {/* Top-Center: PeerCompute Room Pill, Turn Banner, 3D Wind Compass & Kill Feed */}
      <div className="hud-top-center">
        <div className="hud-room-pill">
          <span className="pill-badge accent">
            {currentMode === "solo" ? "SOLO" : `ROOM ${multiplayerStatus.roomId || roomId}`}
          </span>
          {currentMode !== "solo" && (
            <>
              <span className="pill-sep">·</span>
              <span data-testid="hud-player-count">
                {multiplayerStatus.totalPlayers || 1}{" "}
                {multiplayerStatus.totalPlayers === 1 ? "Pilot" : "Pilots"}
              </span>
              <span className="pill-sep">·</span>
              <span className="pill-net" data-testid="hud-transport">
                {multiplayerStatus.transport || "connecting"}
              </span>
              <button type="button" className="pill-btn" onClick={handleCopyInvite}>
                {copiedInvite ? "Copied!" : "Invite"}
              </button>
              <button
                type="button"
                className="pill-btn"
                onClick={() => setShowScoreboard((v) => !v)}
              >
                Roster
              </button>
            </>
          )}

        </div>

        <div className="hud-status-strip">
          {/* Wind Compass Pill */}
          <div className="hud-wind-pill" data-testid="hud-wind">
            {windSpeed < 0.2 ? (
              <span>VACUUM · 0.0 m/s</span>
            ) : (
              <>
                <span
                  className="wind-arrow"
                  style={{ transform: `rotate(${Math.round(windDeg)}deg)` }}
                >
                  ↑
                </span>
                <span>WIND {windSpeed.toFixed(1)} m/s</span>
              </>
            )}
          </div>

          {/* Active Turn / Volley Mode Pill */}
          {firingMode === FIRING_MODES.TURN_BASED && (
            <div className={`hud-turn-pill ${isMyTurn ? "my-turn" : ""}`}>
              {isMyTurn ? `YOUR TURN · ${turnSecondsLeft}s` : `${activeTurnName || "OPPONENT"}'S TURN · ${turnSecondsLeft}s`}
            </div>
          )}
          {firingMode === FIRING_MODES.SYNCHRONOUS && (
            <div className={`hud-turn-pill ${volleyLocked ? "" : "my-turn"}`}>
              {volleyLocked ? "VOLLEY LOCKED · WAITING FOR PEERS" : "SYNC VOLLEY · LOCK YOUR SHOT"}
            </div>
          )}

          <MusicMuteButton variant="pill" />
          <button type="button" className="pill-btn" aria-label="Controls" title="Controls [H]" onClick={() => setShowHelp(true)}>
            <Icon name="info" />
          </button>
          <button type="button" className="pill-btn" aria-label="Pause" title="Pause [Esc]" onClick={() => useGameStore.getState().setGameStatus("paused")}>
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4v16M16 4v16" stroke="currentColor" strokeWidth="5" /></svg>
          </button>
        </div>

        {multiplayerStatus.killFeed?.length > 0 && (
          <div className="hud-kill-feed">
            {multiplayerStatus.killFeed.slice(0, 3).map((ev, i) => (
              <div key={`${ev.atMs}-${i}`} className="kill-feed-item">
                {ev.suicide
                  ? `☠ ${ev.victimName} self-destructed`
                  : `💥 ${ev.attackerName} → ${ev.victimName} (${ev.weaponId})`}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top-Right: Round, Score & World Telemetry */}
      <div className="hud-card hud-top-right">
        <div className="hud-round-badge">
          ROUND {roundNumber}/{totalRounds} · WINS {roundWins}
        </div>
        <div className="hud-score-main">SCORE {Math.floor(getCurrentScore())}</div>
        <div className="hud-score-sub">
          K: {kills} {currentMode === "pvp" ? `| D: ${deaths}` : `| Acc: ${getAccuracy().toFixed(0)}%`}
        </div>
        {ulgTelemetry && (
          <details className="hud-physics">
            <summary>{ulgTelemetry.planetName}</summary>
            <div className="hud-phys-sub">
              {ulgTelemetry.gravityMS2.toFixed(1)} m/s² ·{" "}
              {ulgTelemetry.peakCraterTempK > ulgTelemetry.ambientTempK + 40
                ? `${ulgTelemetry.peakCraterTempK} K · `
                : ""}
              {gpuStats?.mode || (gpuStats?.available ? "WebGPU" : "ULG2-MPM")}
            </div>
            <span className="pill-ulg">
              ULG2 {ulgTelemetry?.materialSymbol || "Concrete"}
              {ulgTelemetry?.buildingMaterialSymbol && ulgTelemetry.buildingMaterialSymbol !== ulgTelemetry.materialSymbol
                ? `/${ulgTelemetry.buildingMaterialSymbol}`
                : ""}
              {ulgTelemetry?.totalBuildings > 0
                ? ` · ${ulgTelemetry.intactBuildings}/${ulgTelemetry.totalBuildings} bldgs`
                : ""}
              {" · "}
              {ulgTelemetry?.craterCount ?? 0} craters
              {ulgTelemetry?.peakShockGPa > 0 ? ` · ${ulgTelemetry.peakShockGPa.toFixed(1)} GPa` : ""}
              {ulgTelemetry?.ejectaCount > 0 ? ` · ${ulgTelemetry.ejectaCount} MPM` : ""}
              {ulgTelemetry?.receipt?.rlvrPass ? " · RLVR ✓" : ""}
            </span>
          </details>
        )}
      </div>

      {/* Respawn Banner (Realtime PvP) */}
      {!alive && respawnCountdownS > 0 && (
        <div className="hud-respawn-banner">
          <h2>TANK DESTROYED</h2>
          <p>Redeploying in {respawnCountdownS}s...</p>
        </div>
      )}

      {!alive && respawnCountdownS === 0 && gameStatus === "playing" && (
        <div className="hud-respawn-banner">
          <h2>TANK DESTROYED</h2>
          <p>Watching until this round ends</p>
        </div>
      )}

      {/* Bottom-Center: Owned Scorched Earth Weapon Carousel */}
      <div className="hud-weapon-dock">
        {ownedWeapons.map((w, idx) => {
          const count = w.infinite ? "∞" : inventory.weapons[w.id] || 0;
          return (
            <button
              key={w.id}
              type="button"
              className={`hud-dock-btn ${currentWeapon === w.id ? "active" : ""}`}
              onClick={() => setWeapon(w.id)}
              title={`${w.name}: ${w.description}`}
            >
              <span
                className="dock-dot"
                style={{ backgroundColor: `#${w.projectileColorHex.toString(16).padStart(6, "0")}` }}
              />
              <span className="dock-name">
                {idx < 9 ? `${idx + 1}. ` : ""}
                {w.shortName}
              </span>
              <span className="dock-ammo">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Bottom-Left: Virtual Joystick + Camera & Room Comms */}
      <div className="hud-bottom-left">
        <div className="hud-cam-row">
          <button
            type="button"
            className="pill-btn"
            onClick={() => arenaRef.current?.focusLocalTank()}
            title="Center Camera on Your Tank [C]"
          >
            Center
          </button>
          <button
            type="button"
            className="pill-btn"
            onClick={() => setFollowCam(Boolean(arenaRef.current?.toggleFollowCam()))}
          >
            Follow: {followCam ? "ON" : "OFF"}
          </button>
          {currentMode !== "solo" && (
            <button
              type="button"
              className="pill-btn"
              onClick={() => setShowChat((v) => !v)}
            >
              {showChat ? "Hide Chat" : `Comms (${multiplayerStatus.chatLog?.length || 0})`}
            </button>
          )}
        </div>

        {showChat && currentMode !== "solo" && (
          <div className="hud-chat-box">
            <div className="hud-chat-messages">
              {(multiplayerStatus.chatLog || []).slice(-6).map((m) => (
                <div key={m.id} className="hud-chat-line">
                  <strong>{m.callsign}:</strong> {m.text}
                </div>
              ))}
            </div>
            <form onSubmit={handleChatSubmit} className="hud-chat-form">
              <input
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                placeholder="Broadcast to room..."
                maxLength={140}
              />
              <button type="submit">Send</button>
            </form>
          </div>
        )}

        <div
          ref={joystickRef}
          className={`hud-joystick ${joystickActive ? "active" : ""}`}
          role="application"
          aria-label="Analog drive stick — hold and drag to drive"
          data-testid="hud-joystick"
          onPointerDown={handleJoystickPointerDown}
          onPointerMove={handleJoystickPointerMove}
          onPointerUp={handleJoystickPointerRelease}
          onPointerCancel={handleJoystickPointerRelease}
          onLostPointerCapture={handleJoystickPointerRelease}
        >
          <div className="hud-joystick-ring" />
          <div
            className="hud-joystick-knob"
            style={{
              left: `${50 + joystickPos.x - 20}px`,
              top: `${50 + joystickPos.y - 20}px`,
              transition: joystickActive ? "none" : "all 0.16s ease-out",
            }}
          />
        </div>
      </div>

      {/* Bottom-Right: Power, Elevation, Heading & Fire */}
      <div className="hud-card hud-bottom-right">
        <div className="hud-slider-row">
          <label htmlFor="power">
            Power <strong>{Math.min(velocity, maxVelCap)}%</strong>
            {maxVelCap < 100 && <span className="cap-warn"> (DMG CAP {maxVelCap}%)</span>}
          </label>
          <input
            type="range"
            id="power"
            min="10"
            max={maxVelCap}
            value={Math.min(velocity, maxVelCap)}
            onChange={(e) => setVelocity(Number(e.target.value))}
          />
        </div>
        <div className="hud-slider-row">
          <label htmlFor="elevation">Elevation <strong>{angle}°</strong></label>
          <input id="elevation" type="range" min="0" max="90" value={angle} onChange={(e) => setAngle(Number(e.target.value))} />
        </div>
        <div className="hud-slider-row">
          <label htmlFor="azimuth">
            Azimuth{" "}
            <span>
              {aimLockInfo && (
                <span
                  className={`aim-lock-tag ${aimLockInfo.capped ? "capped" : ""}`}
                  data-testid="aim-lock-tag"
                >
                  {aimLockInfo.capped ? "CAP" : "LOCK"}
                </span>
              )}
              <strong>{heading}°</strong>
            </span>
          </label>
          <input id="azimuth" type="range" min="0" max="359" value={heading} onChange={(e) => setHeading(Number(e.target.value))} />
        </div>
        <button
          type="button"
          className="hud-fire-btn"
          onClick={() => arenaRef.current?.fireLocalWeapon()}
          disabled={!alive || !isMyTurn || volleyLocked || weaponStatus !== "ready"}
        >
          <Icon name="sight" />{" "}
          {firingMode === FIRING_MODES.SYNCHRONOUS
            ? volleyLocked
              ? "LOCKED — AWAITING PEERS"
              : `LOCK ${activeWeaponSpec.shortName} (${activeAmmo})`
            : weaponStatus === "in-flight"
              ? "SHELL IN FLIGHT"
              : weaponStatus === "reloading"
                ? "RELOADING"
                : `FIRE ${activeWeaponSpec.shortName} (${activeAmmo})`}
        </button>
      </div>

      {/* Multiplayer Roster / PeerCompute Mesh Overlay (Tab) */}
      {showScoreboard && (
        <div className="hud-modal-overlay">
          <div className="hud-scoreboard">
            <div className="hud-scoreboard-header">
              <h2>ROOM {multiplayerStatus.roomId || roomId} · PEERCOMPUTE MESH</h2>
              <button type="button" className="pill-btn" onClick={() => setShowScoreboard(false)}>
                Close
              </button>
            </div>
            <div className="hud-mesh-meta">
              <span>Transport: <strong>{multiplayerStatus.transport}</strong></span>
              <span>Mode: <strong>{firingMode}</strong></span>
              <span>Epoch: <strong>#{multiplayerStatus.authorityEpoch || 1}</strong></span>
              <span>ULG2 ABI: <strong>{ulgTelemetry?.abiVersion || "0x00020000"}</strong></span>
            </div>
            <table className="hud-roster-table">
              <thead>
                <tr>
                  <th>Commander</th>
                  <th>HP / Shield</th>
                  <th>Kills</th>
                  <th>Cash</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {(multiplayerStatus.roster || []).map((p) => (
                  <tr key={p.peerId} className={p.isLocal ? "local-row" : ""}>
                    <td>
                      <span className="roster-dot" style={{ backgroundColor: p.colorHex }} />
                      {p.callsign} {p.isHost ? "★" : ""} {p.isLocal ? "(You)" : ""}
                    </td>
                    <td>
                      {p.alive ? `${Math.ceil(p.hp)}%` : "KO"}
                      {p.shieldHp > 0 ? ` +${Math.ceil(p.shieldHp)}` : ""}
                    </td>
                    <td>{p.kills}</td>
                    <td>${(p.cash || 0).toLocaleString()}</td>
                    <td>{Math.floor(p.score)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Scorched Earth Between-Round Payout Summary -> Armory Shop! */}
      {isRoundSummary && lastRoundPayout && (
        <div className="hud-modal-overlay">
          <div className="hud-victory-card">
            <h1>
              {gameStatus === "tournament-over"
                ? "TOURNAMENT COMPLETE!"
                : `ROUND ${roundNumber} COMPLETE`}
            </h1>
            <p className="round-winner-line">Round Victor: <strong>{roundWinnerName}</strong></p>
            <div className="payout-breakdown">
              <div><span>12% Bank Interest</span><strong>+${lastRoundPayout.interest.toLocaleString()}</strong></div>
              <div><span>Damage Inflicted</span><strong>+${lastRoundPayout.damageBonus.toLocaleString()}</strong></div>
              <div><span>Kill Bounties</span><strong>+${lastRoundPayout.killBonus.toLocaleString()}</strong></div>
              <div><span>Building Demolition</span><strong>+${lastRoundPayout.buildingBonus.toLocaleString()}</strong></div>
              {lastRoundPayout.winBonus > 0 && (
                <div><span>Round Victory Bonus</span><strong>+${lastRoundPayout.winBonus.toLocaleString()}</strong></div>
              )}
              {lastRoundPayout.penalty > 0 && (
                <div className="payout-neg"><span>Self-Destruct Penalty</span><strong>-${lastRoundPayout.penalty.toLocaleString()}</strong></div>
              )}
              <div className="payout-total">
                <span>TOTAL EARNED (BANK: ${cash.toLocaleString()})</span>
                <strong>+${lastRoundPayout.totalEarned.toLocaleString()}</strong>
              </div>
            </div>
            <div className="victory-actions">
              {gameStatus === "tournament-over" ? (
                <button type="button" className="hud-fire-btn" onClick={handleNewTournament}>
                  NEW TOURNAMENT
                </button>
              ) : (
                <button type="button" className="hud-fire-btn" onClick={handleNextRoundShop}>
                  ENTER ARMORY SHOP → ROUND {roundNumber + 1}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Classic Co-op / Solo Victory Dialog */}
      {victory && (
        <div className="hud-modal-overlay">
          <div className="hud-victory-card">
            <h1>VICTORY!</h1>
            <p>Kills: {kills} · Shots: {shots} · Time: {getElapsedTime()}s</p>
            <p>Fuel Used: {Math.floor(fuelUsed)} · Accuracy: {getAccuracy().toFixed(1)}%</p>
            <p className="victory-score">Final Score: {Math.floor(getCurrentScore())}</p>
            <div className="victory-actions">
              <button type="button" className="hud-fire-btn" onClick={handleNextRoundShop}>
                ARMORY SHOP &amp; NEXT WORLD
              </button>
              <button type="button" className="pill-btn" onClick={handleNewTournament}>
                WAR ROOM LOBBY
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Help Modal */}
      {showHelp && (
        <div className="hud-modal-overlay" role="dialog" aria-modal="true" aria-label="Go Ballistic Controls">
          <div className="hud-help-card">
            <h2>GO BALLISTIC CONTROLS</h2>
            <p><strong>Mouse:</strong> The gun follows the pointer. Left click fires, drag orbits. On touch, tap to aim and press FIRE</p>
            <p><strong>Drag + Wheel / Pinch:</strong> Orbit &amp; zoom 3D battlefield without shifting aim</p>
            <p><strong>Hold WASD / Analog Stick:</strong> Drive tank across planets &amp; roofs (release stops)</p>
            <p><strong>Space / Fire Button:</strong> Deliberate fire / Lock Volley shot</p>
            <p><strong>1–9 or [ / ]:</strong> Switch Scorched Earth weapons</p>
            <p><strong>Q/E or ←/→:</strong> Azimuth · <strong>R/F or ↑/↓:</strong> Elevation · <strong>T/G or +/-:</strong> Power (Shift fine, Ctrl coarse)</p>
            <p><strong>V:</strong> Activate Shield · <strong>B:</strong> Use Battery (+40 HP) · <strong>C:</strong> Center Camera</p>
            <p><strong>Tab:</strong> PeerCompute Roster · <strong>M:</strong> Mute Music · <strong>H:</strong> Help · <strong>ESC:</strong> Close / Pause</p>
            <button type="button" className="hud-fire-btn" onClick={() => setShowHelp(false)}>
              CLOSE
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
