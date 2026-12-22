import { useEffect, useState } from "react";
import { useGameStore } from "../../../state/stores/gameStore";
import { useAudio } from "../../../hooks/useAudio";
import {
  PLANET_LIST,
  resolvePlanetMaterialProfile,
} from "../../../engine/ulgMaterialCatalog.js";
import { FIRING_MODES } from "../../../engine/scorchedArsenal.js";
import {
  TANK_PALETTE,
  buildInviteUrl,
  generateRoomCode,
  normalizeRoomCode,
} from "../../../net/ObliterateMultiplayer.js";
import Button from "../common/Button";
import MusicMuteButton from "../common/MusicMuteButton";
import "./MultiplayerLobby.css";

export default function MultiplayerLobby({ botCount, setBotCount, onDeploy, onOpenShop }) {
  const roomId = useGameStore((s) => s.roomId);
  const setRoomId = useGameStore((s) => s.setRoomId);
  const callsign = useGameStore((s) => s.callsign);
  const setCallsign = useGameStore((s) => s.setCallsign);
  const playerColorHex = useGameStore((s) => s.playerColorHex);
  const setPlayerColorHex = useGameStore((s) => s.setPlayerColorHex);
  const selectedPlanetId = useGameStore((s) => s.selectedPlanetId);
  const setSelectedPlanetId = useGameStore((s) => s.setSelectedPlanetId);
  const currentMode = useGameStore((s) => s.currentMode);
  const setCurrentMode = useGameStore((s) => s.setCurrentMode);
  const firingMode = useGameStore((s) => s.firingMode);
  const setFiringMode = useGameStore((s) => s.setFiringMode);
  const totalRounds = useGameStore((s) => s.totalRounds);
  const setTotalRounds = useGameStore((s) => s.setTotalRounds);
  const worldRotation = useGameStore((s) => s.worldRotation);
  const setWorldRotation = useGameStore((s) => s.setWorldRotation);
  const talkingTanks = useGameStore((s) => s.talkingTanks);
  const setTalkingTanks = useGameStore((s) => s.setTalkingTanks);
  const setGameStatus = useGameStore((s) => s.setGameStatus);
  const audio = useAudio();

  const [copied, setCopied] = useState(false);
  const [planetProfile, setPlanetProfile] = useState(null);

  useEffect(() => {
    let active = true;
    resolvePlanetMaterialProfile(selectedPlanetId)
      .then((profile) => {
        if (active) setPlanetProfile(profile);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedPlanetId]);

  const handleCopyInvite = async () => {
    const url = buildInviteUrl({
      roomId: normalizeRoomCode(roomId),
      planetId: selectedPlanetId,
      mode: currentMode,
      firingMode,
    });
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
    audio.playSFX("ui-click", { volume: 0.2 });
  };

  const handleAction = (fn) => {
    setRoomId(normalizeRoomCode(roomId));
    audio.playSFX("ui-click", { volume: 0.25 });
    fn();
  };

  const mat = planetProfile?.material;
  const terrainWorlds = PLANET_LIST.filter((p) => p.topology === "terrain");
  const sphereWorlds = PLANET_LIST.filter((p) => p.topology === "sphere");

  return (
    <div className="mp-lobby">
      <div className="mp-lobby-card">
        <div className="mp-lobby-header">
          <div>
            <h1 className="mp-lobby-title">GO BALLISTIC · WAR ROOM</h1>
            <p className="mp-lobby-sub">
              Scorched Earth × Worms 3D · ULG 2.0 Continuum Physics · PeerCompute P2P Mesh
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <MusicMuteButton variant="pill" />
            <Button variant="secondary" size="small" onClick={() => setGameStatus("menu")}>
              Back
            </Button>
          </div>
        </div>

        <div className="mp-lobby-grid">
          {/* Left column: Commander, Room & Scorched Rules */}
          <div className="mp-panel">
            <h3>Commander &amp; PeerCompute Room</h3>

            <label className="mp-label">
              Callsign
              <input
                className="mp-input"
                type="text"
                maxLength={20}
                value={callsign}
                onChange={(e) => setCallsign(e.target.value)}
                placeholder="Commander Name"
              />
            </label>

            <div className="mp-label">
              Tank Armor Color
              <div className="mp-swatch-row">
                {TANK_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className={`mp-swatch ${playerColorHex === hex ? "active" : ""}`}
                    style={{ backgroundColor: hex }}
                    onClick={() => setPlayerColorHex(hex)}
                    aria-label={`Select color ${hex}`}
                  />
                ))}
              </div>
            </div>

            <label className="mp-label">
              Room Code (PeerCompute P2P + Multi-Tab)
              <div className="mp-room-row">
                <input
                  className="mp-input"
                  type="text"
                  maxLength={24}
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value.toUpperCase())}
                />
                <button
                  type="button"
                  className="mp-mini-btn"
                  onClick={() => setRoomId(generateRoomCode())}
                >
                  Random
                </button>
                <button type="button" className="mp-mini-btn accent" onClick={handleCopyInvite}>
                  {copied ? "Copied!" : "Invite Link"}
                </button>
              </div>
            </label>

            <div className="mp-label">
              Battle Mode
              <div className="mp-mode-row">
                {[
                  { id: "pvp", label: "PvP War" },
                  { id: "coop", label: "Co-op Hunt" },
                  { id: "solo", label: "Solo Classic" },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`mp-chip ${currentMode === m.id ? "active" : ""}`}
                    onClick={() => setCurrentMode(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mp-label">
              Scorched Earth Firing Mode
              <div className="mp-mode-row">
                {[
                  { id: FIRING_MODES.TURN_BASED, label: "Turn-Based" },
                  { id: FIRING_MODES.SYNCHRONOUS, label: "Sync Volley" },
                  { id: FIRING_MODES.REALTIME, label: "Real-Time" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`mp-chip ${firingMode === f.id ? "active" : ""}`}
                    onClick={() => setFiringMode(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mp-dual-row">
              <label className="mp-label">
                Rounds: <strong>{totalRounds}</strong>
                <input
                  type="range"
                  min="1"
                  max="10"
                  value={totalRounds}
                  onChange={(e) => setTotalRounds(Number(e.target.value))}
                />
              </label>
              <label className="mp-label">
                AI Tanks: <strong>{botCount}</strong>
                <input
                  type="range"
                  min="0"
                  max="5"
                  value={botCount}
                  onChange={(e) => setBotCount(Number(e.target.value))}
                />
              </label>
            </div>

            <div className="mp-dual-row">
              <button
                type="button"
                className={`mp-chip ${worldRotation ? "active" : ""}`}
                onClick={() => setWorldRotation(!worldRotation)}
              >
                Multi-World Rotation: {worldRotation ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                className={`mp-chip ${talkingTanks ? "active" : ""}`}
                onClick={() => setTalkingTanks(!talkingTanks)}
              >
                Talking Tanks: {talkingTanks ? "ON" : "OFF"}
              </button>
            </div>
          </div>

          {/* Right column: Multi-World Selector (3D Cities & Islands + Spherical Planets) */}
          <div className="mp-panel">
            <h3>
              3D Cities, Islands &amp; Planets ({planetProfile?.fromUlgmb01 ? "ULGMB01 ✓" : "Loading"})
            </h3>

            <div className="mp-subhead">Worms-3D Destructible Cities &amp; Terrain</div>
            <div className="mp-planet-list">
              {terrainWorlds.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`mp-planet-card ${selectedPlanetId === p.id ? "active" : ""}`}
                  onClick={() => setSelectedPlanetId(p.id)}
                >
                  <div className="mp-planet-top">
                    <span
                      className="mp-planet-orb"
                      style={{
                        background: `linear-gradient(135deg, #${p.rimColorHex.toString(16).padStart(6, "0")}, #${p.baseColorHex.toString(16).padStart(6, "0")})`,
                        boxShadow: `0 0 10px #${p.accentColorHex.toString(16).padStart(6, "0")}`,
                      }}
                    />
                    <div>
                      <div className="mp-planet-name">{p.name}</div>
                      <div className="mp-planet-sub">
                        {p.buildingCount} bldgs · {p.maxWindMS}m/s wind
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="mp-subhead">360° Orbital Planets</div>
            <div className="mp-planet-list">
              {sphereWorlds.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`mp-planet-card ${selectedPlanetId === p.id ? "active" : ""}`}
                  onClick={() => setSelectedPlanetId(p.id)}
                >
                  <div className="mp-planet-top">
                    <span
                      className="mp-planet-orb"
                      style={{
                        background: `radial-gradient(circle at 35% 35%, #${p.rimColorHex.toString(16).padStart(6, "0")}, #${p.baseColorHex.toString(16).padStart(6, "0")})`,
                        boxShadow: `0 0 10px #${p.atmosphereHex.toString(16).padStart(6, "0")}`,
                      }}
                    />
                    <div>
                      <div className="mp-planet-name">{p.name}</div>
                      <div className="mp-planet-sub">
                        {p.materialSymbol} · {p.gravityMultiplier.toFixed(2)}g
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>

            {mat && (
              <div className="mp-mat-stats">
                <div>
                  <span>ULG Crust</span>
                  <strong>{mat.symbol}</strong>
                </div>
                <div>
                  <span>Density</span>
                  <strong>{Math.round(mat.rho0)} kg/m³</strong>
                </div>
                <div>
                  <span>Yield</span>
                  <strong>{(mat.yieldSigma * 1e-6).toFixed(0)} MPa</strong>
                </div>
                <div>
                  <span>Melt K</span>
                  <strong>{Math.round(mat.tMelt)} K</strong>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mp-lobby-footer">
          <div className="mp-tip">
            Send the Invite Link to friends or open a second tab — PeerCompute syncs turns, wind, skyscrapers, craters, shields, and armory rounds automatically!
          </div>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <Button variant="secondary" size="medium" onClick={() => handleAction(onOpenShop)}>
              PRE-ROUND ARMORY SHOP
            </Button>
            <Button size="large" onClick={() => handleAction(onDeploy)}>
              LAUNCH BATTLE
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
