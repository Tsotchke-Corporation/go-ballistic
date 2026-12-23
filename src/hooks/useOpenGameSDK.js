import { useState, useEffect } from 'react';
import OpenGameSDK, { SDKEvents } from '@opusgamelabs/game-sdk';

/**
 * Open Game Protocol SDK Hook
 * Connects Go Ballistic to OGP platform for token rewards
 */
export function useOpenGameSDK(gameId = 'go-ballistic') {
  const [sdk, setSdk] = useState(null);
  const [sdkReady, setSdkReady] = useState(false);

  // Initialize SDK (skip remote Privy/OGP iframe during headless ?e2e=1 runs)
  useEffect(() => {
    try {
      const isE2e =
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).get("e2e") === "1";
      if (isE2e) return;
      const instance = new OpenGameSDK({
        // The points widget is a full-width iframe pinned over the top HUD. It
        // hid the hull and score panels and swallowed their clicks. Scores are
        // still saved, and the SDK opens its own dialogs when it needs them.
        ui: { usePointsWidget: false }
      });
      setSdk(instance);
    } catch (error) {
      console.error('OGP SDK initialization failed:', error);
      // Game continues without SDK
    }
  }, []);

  // Init SDK with game ID
  useEffect(() => {
    if (sdk) {
      try {
        sdk.init({ gameId });
      } catch (error) {
        console.error('SDK init error:', error);
      }
    }
  }, [sdk, gameId]);

  // Listen for SDK ready
  useEffect(() => {
    if (sdk) {
      sdk.on(SDKEvents.OnReady, () => {
        console.log('🚀 OGP SDK Ready - Token rewards enabled!');
        setSdkReady(true);
      });
    }
  }, [sdk]);

  return { sdk, sdkReady };
}