import { useEffect } from "react";
import { useGameStore } from "../../../state/stores/gameStore";
import { useAudio } from "../../../hooks/useAudio";
import { FIRING_MODES } from "../../../engine/scorchedArsenal.js";
import Button from "../common/Button";
import Icon from "../common/Icon";
import title from "../../../assets/wordmark.svg";
import "./MainMenu.css";

/**
 * Main Menu Component
 * Go Ballistic — Scorched Earth × Worms 3D × ULG 2.0 × PeerCompute Multiplayer
 */
export default function MainMenu() {
  const setGameStatus = useGameStore((state) => state.setGameStatus);
  const setCurrentMode = useGameStore((state) => state.setCurrentMode);
  const setFiringMode = useGameStore((state) => state.setFiringMode);
  const resetTournament = useGameStore((state) => state.resetTournament);
  const audio = useAudio();

  useEffect(() => {
    audio.stopMusic();
    audio.playMusic("menu");
  }, [audio]);

  const handleMultiplayerWar = () => {
    resetTournament();
    setCurrentMode("pvp");
    setFiringMode(FIRING_MODES.TURN_BASED);
    setGameStatus("lobby");
  };

  const handleCoopLobby = () => {
    resetTournament();
    setCurrentMode("coop");
    setFiringMode(FIRING_MODES.REALTIME);
    setGameStatus("lobby");
  };

  const handleSoloClassic = () => {
    resetTournament();
    setCurrentMode("solo");
    setFiringMode(FIRING_MODES.REALTIME);
    setGameStatus("playing");
  };

  return (
    <main className="main-menu">
      <div className="menu-content">
        <h1 className="menu-title"><img src={title} alt="Go Ballistic" /></h1>
        <p className="menu-subtitle">Orbital artillery</p>
        <nav className="menu-buttons" aria-label="Game modes">
          <Button onClick={handleSoloClassic}>
            <Icon name="tank" /> Solo Classic <Icon name="arrow" />
          </Button>
          <Button onClick={handleMultiplayerWar} variant="secondary">
            <Icon name="war" /> Multiplayer War <Icon name="arrow" />
          </Button>
          <Button onClick={handleCoopLobby} variant="secondary">
            <Icon name="coop" /> Co-op Target Hunt <Icon name="arrow" />
          </Button>
        </nav>
        <div className="menu-links">
          <Button onClick={() => setGameStatus("settings")} variant="tertiary">
            <Icon name="gear" /> Settings
          </Button>
          <Button onClick={() => setGameStatus("credits")} variant="tertiary">
            <Icon name="info" /> Credits
          </Button>
        </div>
      </div>
      <footer className="menu-version">v0.1.0 <span /> ULG 2.0 <span /> PeerCompute</footer>
    </main>
  );
}
