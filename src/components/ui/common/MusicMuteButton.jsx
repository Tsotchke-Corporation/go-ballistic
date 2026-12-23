import Icon from "./Icon";
import { useSettingsStore } from "../../../state/stores/settingsStore";
import { audioManager } from "../../../audio/AudioManager";
import "./MusicMuteButton.css";

/**
 * Reusable Music Mute Toggle Button
 * Mutes/unmutes background music while leaving sound effects active.
 */
export default function MusicMuteButton({ variant = "pill", className = "" }) {
  const musicMuted = useSettingsStore((state) => state.musicMuted);
  const toggleMusicMute = useSettingsStore((state) => state.toggleMusicMute);

  const handleClick = () => {
    toggleMusicMute();
    audioManager.playSFX("ui-click", { volume: 0.18 });
  };

  return (
    <button
      type="button"
      className={`music-mute-btn music-mute-${variant} ${musicMuted ? "is-muted" : ""} ${className}`.trim()}
      onClick={handleClick}
      aria-pressed={musicMuted}
      aria-label={musicMuted ? "Unmute music" : "Mute music"}
      title={musicMuted ? "Unmute Music [M]" : "Mute Music [M]"}
      data-testid="music-mute-btn"
    >
      <span className="music-mute-icon" aria-hidden="true">
        <Icon name={musicMuted ? "muted" : "sound"} />
      </span>
      <span className="music-mute-label">
        {musicMuted ? "Music: OFF" : "Music: ON"}
      </span>
    </button>
  );
}
