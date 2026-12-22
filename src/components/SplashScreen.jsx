import { useState } from 'react';
import { audioManager } from '../audio/AudioManager';
import { useSettingsStore } from '../state/stores/settingsStore';
import './SplashScreen.css';

/**
 * Splash Screen - Initializes audio on user interaction
 * Required by browser autoplay policies
 */
export default function SplashScreen({ onStart }) {
  const [loading, setLoading] = useState(false);

  const handleStart = async () => {
    setLoading(true);

    // Initialize audio system with persisted user audio preferences
    const { masterVolume, musicVolume, sfxVolume, muted, musicMuted } =
      useSettingsStore.getState();
    await audioManager.init({
      masterVolume,
      musicVolume,
      sfxVolume,
      muted,
      musicMuted,
    });

    // Small delay to ensure everything is ready
    setTimeout(() => {
      onStart();
    }, 100);
  };

  return (
    <div className="splash-screen">
      <div className="splash-content">
        <h1 className="game-title">GO BALLISTIC</h1>
        <p className="game-subtitle">3D Multi-World Artillery · ULG 2.0 × PeerCompute</p>
        
        <button
          className="start-button"
          onClick={handleStart}
          disabled={loading}
        >
          {loading ? 'INITIALIZING...' : 'CLICK TO START'}
        </button>
        
        <div className="splash-info">
          <p>🎮 Controls: WASD, Q/E, R/F, T/G, Space</p>
          <p>🔊 Audio: Enabled</p>
          <p>⛽ Fuel: Strategic resource management</p>
        </div>
      </div>
    </div>
  );
}