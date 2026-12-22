import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { MusicComposer } from "../../../src/audio/MusicComposer.js";
import { useSettingsStore } from "../../../src/state/stores/settingsStore.js";
import MusicMuteButton from "../../../src/components/ui/common/MusicMuteButton.jsx";

function createMockAudioContextClass() {
  const instances = [];

  class MockGainNode {
    constructor() {
      this.value = 1;
      this.gain = {
        setValueAtTime: vi.fn((v) => {
          this.value = v;
        }),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      };
      this.connect = vi.fn();
      this.disconnect = vi.fn();
    }
  }

  class MockOscillatorNode {
    constructor() {
      this.type = "square";
      this.stopped = false;
      this.disconnected = false;
      this.onended = null;
      this.frequency = {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      };
      this.connect = vi.fn();
      this.start = vi.fn();
      this.stop = vi.fn(() => {
        this.stopped = true;
      });
      this.disconnect = vi.fn(() => {
        this.disconnected = true;
      });
    }
  }

  class MockAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = "running";
      this.destination = {};
      this.closed = false;
      this.oscillators = [];
      this.gains = [];
      this.resume = vi.fn(() => Promise.resolve());
      this.close = vi.fn(() => {
        this.closed = true;
        return Promise.resolve();
      });
      instances.push(this);
    }

    createGain() {
      const g = new MockGainNode();
      this.gains.push(g);
      return g;
    }

    createOscillator() {
      const osc = new MockOscillatorNode();
      this.oscillators.push(osc);
      return osc;
    }
  }

  return { MockAudioContext, instances };
}

describe("MusicComposer music-only mute & gain persistence", () => {
  const originalAudioContext = window.AudioContext;

  beforeEach(() => {
    vi.useFakeTimers();
    useSettingsStore.getState().resetToDefaults();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.AudioContext = originalAudioContext;
  });

  it("mutes only music while preserving SFX gain, AudioContext, and track resume", () => {
    const { MockAudioContext, instances } = createMockAudioContextClass();
    window.AudioContext = MockAudioContext;

    const composer = new MusicComposer();
    composer.init({
      masterVolume: 0.7,
      musicVolume: 0.6,
      sfxVolume: 0.9,
      muted: false,
      musicMuted: false,
    });

    expect(instances).toHaveLength(1);
    const ctx = instances[0];
    expect(composer.masterGain.value).toBeCloseTo(0.7, 5);
    expect(composer.musicGain.value).toBeCloseTo(0.6, 5);
    expect(composer.sfxGain.value).toBeCloseTo(0.9, 5);

    // Start menu music -> schedules oscillators
    composer.playTrack("menu");
    expect(composer.isPlaying).toBe(true);
    expect(ctx.oscillators.length).toBeGreaterThan(0);
    const activeBeforeMute = ctx.oscillators.length;

    // Mute music -> immediately zeroes musicGain, stops active music nodes, keeps SFX & context alive
    composer.setMusicMuted(true);
    expect(composer.musicGain.value).toBe(0);
    expect(composer.sfxGain.value).toBeCloseTo(0.9, 5);
    expect(composer.masterGain.value).toBeCloseTo(0.7, 5);
    expect(ctx.closed).toBe(false);
    expect(composer.isPlaying).toBe(false);
    expect(composer.activeMusicNodes.size).toBe(0);

    // Switching tracks while muted remembers the new track without scheduling oscillators
    composer.playTrack("game");
    expect(composer.currentTrack).toBe("game");
    expect(composer.isPlaying).toBe(false);
    expect(ctx.oscillators.length).toBe(activeBeforeMute);

    // Unmuting restores musicVolume and immediately resumes the remembered track
    composer.setMusicMuted(false);
    expect(composer.musicGain.value).toBeCloseTo(0.6, 5);
    expect(composer.isPlaying).toBe(true);
    expect(composer.currentTrack).toBe("game");
    expect(ctx.oscillators.length).toBeGreaterThan(activeBeforeMute);

    // Stopping music keeps AudioContext and gain settings intact
    composer.stop();
    expect(ctx.closed).toBe(false);
    expect(composer.masterGain.value).toBeCloseTo(0.7, 5);
    expect(composer.sfxGain.value).toBeCloseTo(0.9, 5);

    // Master mute / unmute restores stored masterVolume (not 1.0)
    composer.setMuted(true);
    expect(composer.masterGain.value).toBe(0);
    composer.setMuted(false);
    expect(composer.masterGain.value).toBeCloseTo(0.7, 5);
  });

  it("toggles musicMuted via useSettingsStore and MusicMuteButton UI", () => {
    const { getByTestId } = render(<MusicMuteButton variant="pill" />);
    const btn = getByTestId("music-mute-btn");

    expect(useSettingsStore.getState().musicMuted).toBe(false);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.textContent).toContain("Music: ON");

    fireEvent.click(btn);
    expect(useSettingsStore.getState().musicMuted).toBe(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.textContent).toContain("Music: OFF");

    fireEvent.click(btn);
    expect(useSettingsStore.getState().musicMuted).toBe(false);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.textContent).toContain("Music: ON");
  });
});
