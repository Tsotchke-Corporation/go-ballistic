import { useState } from "react";
import { useGameStore } from "../../../state/stores/gameStore";
import { useAudio } from "../../../hooks/useAudio";
import {
  SCORCHED_ACCESSORY_LIST,
  SCORCHED_WEAPON_LIST,
  WEAPON_CATEGORIES,
} from "../../../engine/scorchedArsenal.js";
import { getPlanetPreset } from "../../../engine/ulgMaterialCatalog.js";
import Button from "../common/Button";
import MusicMuteButton from "../common/MusicMuteButton";
import "./ArmoryShop.css";

/**
 * Classic Scorched Earth Between-Round Armory & Black Market
 */
export default function ArmoryShop({ onReadyDeploy }) {
  const cash = useGameStore((s) => s.cash);
  const inventory = useGameStore((s) => s.inventory);
  const roundNumber = useGameStore((s) => s.roundNumber);
  const totalRounds = useGameStore((s) => s.totalRounds);
  const selectedPlanetId = useGameStore((s) => s.selectedPlanetId);
  const multiplayerStatus = useGameStore((s) => s.multiplayerStatus);
  const buyWeapon = useGameStore((s) => s.buyWeapon);
  const buyAccessory = useGameStore((s) => s.buyAccessory);
  const setGameStatus = useGameStore((s) => s.setGameStatus);
  const audio = useAudio();

  const [activeTab, setActiveTab] = useState("explosive");
  const nextWorld = getPlanetPreset(selectedPlanetId);

  const handleBuyWeapon = (id) => {
    if (buyWeapon(id)) {
      audio.playSFX("ui-click", { volume: 0.25 });
    }
  };

  const handleBuyAccessory = (id) => {
    if (buyAccessory(id)) {
      audio.playSFX("hit", { volume: 0.2 });
    }
  };

  const weaponsInTab = SCORCHED_WEAPON_LIST.filter(
    (w) => !w.infinite && w.category === activeTab,
  );

  return (
    <div className="armory-root">
      <div className="armory-shell">
        <div className="armory-header">
          <div>
            <div className="armory-eyebrow">
              ROUND {roundNumber} OF {totalRounds} · NEXT DROPZONE: {nextWorld.name.toUpperCase()} ({nextWorld.topology === "terrain" ? "3D CITY / ISLAND" : "360° PLANET"})
            </div>
            <h1 className="armory-title">GO BALLISTIC ARMORY &amp; BLACK MARKET</h1>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <MusicMuteButton variant="pill" />
            <div className="armory-bank">
              <span className="bank-label">AVAILABLE FUNDS</span>
              <span className="bank-amount" data-testid="armory-cash">
                ${cash.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        <div className="armory-tabs">
          {WEAPON_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`armory-tab ${activeTab === cat.id ? "active" : ""}`}
              onClick={() => setActiveTab(cat.id)}
            >
              {cat.label}
            </button>
          ))}
          <button
            type="button"
            className={`armory-tab accent ${activeTab === "accessories" ? "active" : ""}`}
            onClick={() => setActiveTab("accessories")}
          >
            Shields &amp; Accessories ({SCORCHED_ACCESSORY_LIST.length})
          </button>
        </div>

        <div className="armory-grid">
          {activeTab !== "accessories"
            ? weaponsInTab.map((w) => {
                const owned = Number(inventory.weapons[w.id]) || 0;
                const canAfford = cash >= w.price;
                return (
                  <div key={w.id} className="armory-item">
                    <div className="armory-item-top">
                      <div>
                        <span
                          className="armory-dot"
                          style={{ backgroundColor: `#${w.projectileColorHex.toString(16).padStart(6, "0")}` }}
                        />
                        <strong>{w.name}</strong>
                      </div>
                      <span className="armory-owned">OWNED: {owned}</span>
                    </div>
                    <p className="armory-desc">{w.description}</p>
                    <div className="armory-stats">
                      <span>DMG {w.maxDamage}</span>
                      <span>BLAST {w.blastRadiusM}m</span>
                      <span>PACK ×{w.packSize}</span>
                    </div>
                    <button
                      type="button"
                      className="armory-buy-btn"
                      disabled={!canAfford}
                      onClick={() => handleBuyWeapon(w.id)}
                    >
                      BUY ×{w.packSize} — ${w.price.toLocaleString()}
                    </button>
                  </div>
                );
              })
            : SCORCHED_ACCESSORY_LIST.map((acc) => {
                const owned = Number(inventory.accessories[acc.id]) || 0;
                const maxed = owned >= acc.maxStack;
                const canAfford = cash >= acc.price && !maxed;
                return (
                  <div key={acc.id} className="armory-item accessory">
                    <div className="armory-item-top">
                      <strong>{acc.name}</strong>
                      <span className="armory-owned">
                        OWNED: {owned}/{acc.maxStack}
                      </span>
                    </div>
                    <p className="armory-desc">{acc.description}</p>
                    <div className="armory-stats">
                      <span>{acc.category.toUpperCase()}</span>
                      <span>PACK ×{acc.packSize}</span>
                      {acc.shieldHp ? <span>ABSORB {acc.shieldHp} HP</span> : null}
                    </div>
                    <button
                      type="button"
                      className="armory-buy-btn"
                      disabled={!canAfford}
                      onClick={() => handleBuyAccessory(acc.id)}
                    >
                      {maxed ? "MAX STOCK" : `BUY ×${acc.packSize} — $${acc.price.toLocaleString()}`}
                    </button>
                  </div>
                );
              })}
        </div>

        <div className="armory-footer">
          <div className="armory-world-note">
            <strong>{nextWorld.name}</strong> · Crust: {nextWorld.materialSymbol} · Gravity:{" "}
            {nextWorld.gravityMultiplier.toFixed(2)}g · Max Wind: {nextWorld.maxWindMS} m/s
            {multiplayerStatus.totalPlayers > 1 && (
              <span> · Room Pilots: {multiplayerStatus.totalPlayers}</span>
            )}
          </div>
          <div className="armory-actions">
            <Button variant="secondary" size="medium" onClick={() => setGameStatus("lobby")}>
              Lobby
            </Button>
            <Button size="large" onClick={onReadyDeploy}>
              DEPLOY ROUND {roundNumber}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
