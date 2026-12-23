/**
 * Arena Pointer Gesture, Analog Drive & Camera Stabilization Controller
 *
 * Separates deliberate single-pointer click/tap-to-aim from camera orbit drags
 * and two-finger pinch-to-zoom without ever auto-firing, and parallel-transports
 * `camera.up` during spherical planet camera follows so the horizon never snaps.
 */

import * as THREE from "three";

export const MOUSE_TAP_MAX_TRAVEL_PX = 8;
export const TOUCH_TAP_MAX_TRAVEL_PX = 14;
export const TAP_MAX_DURATION_MS = 450;

/**
 * Pure gesture classifier separating a deliberate click/tap from an orbit drag
 * or multi-touch pinch gesture.
 */
export function classifyTapGesture({
  startX = 0,
  startY = 0,
  endX = 0,
  endY = 0,
  durationMs = 0,
  pointerType = "mouse",
  wasMultiTouch = false,
  button = 0,
} = {}) {
  const travelPx = Math.hypot(endX - startX, endY - startY);
  if (wasMultiTouch) return { isTap: false, travelPx, reason: "multi-touch" };
  if (pointerType === "mouse" && button !== 0) {
    return { isTap: false, travelPx, reason: "non-primary-button" };
  }
  const maxTravel = pointerType === "touch" ? TOUCH_TAP_MAX_TRAVEL_PX : MOUSE_TAP_MAX_TRAVEL_PX;
  if (travelPx > maxTravel) return { isTap: false, travelPx, reason: "drag" };
  if (durationMs > TAP_MAX_DURATION_MS) return { isTap: false, travelPx, reason: "hold" };
  return { isTap: true, travelPx, reason: "tap" };
}

/**
 * Compute normalized analog stick vector (`[-1, 1]` on each axis, radial clamp <= 1)
 * with a clean deadzone so slight taps don't creep and release zeroes immediately.
 */
export function computeAnalogStickVector(dx, dy, maxRadiusPx = 40, deadzone = 0.16) {
  const r = Math.max(1, Number(maxRadiusPx) || 40);
  const dist = Math.hypot(dx, dy);
  const clampedDist = Math.min(dist, r);
  const knobX = dist > 1e-5 ? (dx / dist) * clampedDist : 0;
  const knobY = dist > 1e-5 ? (dy / dist) * clampedDist : 0;
  const normMag = clampedDist / r;
  if (normMag <= deadzone) {
    return { knobX, knobY, analogX: 0, analogY: 0, magnitude: 0 };
  }
  const scaled = (normMag - deadzone) / Math.max(1e-5, 1 - deadzone);
  const dirX = dx / dist;
  const dirY = dy / dist;
  return {
    knobX,
    knobY,
    analogX: dirX * scaled,
    // Screen Y grows downward; positive analogY drives forward/up on screen
    analogY: -dirY * scaled,
    magnitude: scaled,
  };
}

/**
 * Parallel-transport `camera.up` along the minimal arc from `prevPos` to `nextPos`
 * around `target` so spherical follow-cam and driving transitions never roll or flip.
 */
export function parallelTransportCameraUp(camera, prevPos, nextPos, target = null) {
  const origin = target || new THREE.Vector3(0, 0, 0);
  const oldDir = prevPos.clone().sub(origin);
  const newDir = nextPos.clone().sub(origin);
  if (oldDir.lengthSq() < 1e-6 || newDir.lengthSq() < 1e-6) return;
  oldDir.normalize();
  newDir.normalize();
  const dot = Math.max(-1, Math.min(1, oldDir.dot(newDir)));
  if (dot > 0.999999) return;
  if (dot < -0.9999) {
    // 180-degree opposite move: keep an orthogonal pole-safe up vector
    const ref = Math.abs(newDir.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    camera.up.copy(ref).sub(newDir.clone().multiplyScalar(ref.dot(newDir))).normalize();
    return;
  }
  const q = new THREE.Quaternion().setFromUnitVectors(oldDir, newDir);
  camera.up.applyQuaternion(q);
  // Re-orthogonalize against new view direction to prevent numerical drift
  camera.up.sub(newDir.clone().multiplyScalar(camera.up.dot(newDir)));
  if (camera.up.lengthSq() < 1e-6) {
    const ref = Math.abs(newDir.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    camera.up.copy(ref).sub(newDir.clone().multiplyScalar(ref.dot(newDir)));
  }
  camera.up.normalize();
}

/**
 * Attach pointer-gesture separation to the Three.js WebGL canvas.
 * Allows TrackballControls/OrbitControls to handle drags and pinch-zoom unimpeded
 * while emitting `onTapPick` only for clean single-pointer clicks/taps.
 */
export function createArenaPointerController({
  domElement,
  onTapPick = null,
  onOrbitStateChange = null,
  onHover = null,
  win = typeof window !== "undefined" ? window : null,
} = {}) {
  if (!domElement) {
    return { isOrbiting: () => false, dispose: () => {} };
  }

  domElement.style.touchAction = "none";

  const activePointers = new Map();
  let hadMultiTouch = false;
  let orbiting = false;

  const setOrbiting = (next) => {
    const val = Boolean(next);
    if (val === orbiting) return;
    orbiting = val;
    onOrbitStateChange?.(orbiting);
  };

  const resetAll = () => {
    activePointers.clear();
    hadMultiTouch = false;
    setOrbiting(false);
  };

  const handlePointerDown = (e) => {
    // The first finger down starts a new gesture. Forget any whose lift was lost.
    if (e.isPrimary) resetAll();
    // Blur any previously focused HUD button so Space/WASD immediately work after clicking the battlefield
    if (
      typeof document !== "undefined" &&
      document.activeElement &&
      document.activeElement !== domElement &&
      typeof document.activeElement.blur === "function"
    ) {
      document.activeElement.blur();
    }
    // Ignore non-primary mouse buttons for tap tracking, though Orbit/Trackball may still use them
    const rec = {
      pointerId: e.pointerId,
      pointerType: e.pointerType || "mouse",
      button: typeof e.button === "number" ? e.button : 0,
      startX: e.clientX,
      startY: e.clientY,
      maxTravel: 0,
      startTimeMs: performance.now(),
    };
    activePointers.set(e.pointerId, rec);
    if (activePointers.size >= 2) {
      hadMultiTouch = true;
      setOrbiting(true);
    }
  };

  const handlePointerMove = (e) => {
    const rec = activePointers.get(e.pointerId);
    // A mouse with no button held points the gun.
    if (!rec && e.pointerType === "mouse" && !e.buttons && onHover) {
      const rect = domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        onHover({ ndcX: ((e.clientX - rect.left) / rect.width) * 2 - 1, ndcY: 1 - ((e.clientY - rect.top) / rect.height) * 2 });
      }
    }
    if (!rec) return;
    const travel = Math.hypot(e.clientX - rec.startX, e.clientY - rec.startY);
    if (travel > rec.maxTravel) rec.maxTravel = travel;
    const threshold = rec.pointerType === "touch" ? TOUCH_TAP_MAX_TRAVEL_PX : MOUSE_TAP_MAX_TRAVEL_PX;
    if (rec.maxTravel > threshold) {
      setOrbiting(true);
    }
  };

  const handlePointerUp = (e) => {
    const rec = activePointers.get(e.pointerId);
    if (!rec) return;
    activePointers.delete(e.pointerId);
    const travel = Math.hypot(e.clientX - rec.startX, e.clientY - rec.startY);
    const finalTravel = Math.max(rec.maxTravel, travel);
    const durationMs = performance.now() - rec.startTimeMs;
    const wasMulti = hadMultiTouch;

    if (activePointers.size === 0) {
      hadMultiTouch = false;
      setOrbiting(false);
    }

    const result = classifyTapGesture({
      startX: 0,
      startY: 0,
      endX: finalTravel,
      endY: 0,
      durationMs,
      pointerType: rec.pointerType,
      wasMultiTouch: wasMulti,
      button: rec.button,
    });

    if (result.isTap && typeof onTapPick === "function") {
      const rect = domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        onTapPick({
          clientX: e.clientX,
          clientY: e.clientY,
          ndcX,
          ndcY,
          pointerType: rec.pointerType,
        });
      }
    }
  };

  const handlePointerCancel = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      hadMultiTouch = false;
      setOrbiting(false);
    }
  };

  domElement.addEventListener("pointerdown", handlePointerDown);
  domElement.addEventListener("pointermove", handlePointerMove);
  domElement.addEventListener("pointerup", handlePointerUp);
  domElement.addEventListener("pointercancel", handlePointerCancel);
  win?.addEventListener?.("blur", resetAll);

  return {
    isOrbiting: () => orbiting,
    dispose: () => {
      domElement.removeEventListener("pointerdown", handlePointerDown);
      domElement.removeEventListener("pointermove", handlePointerMove);
      domElement.removeEventListener("pointerup", handlePointerUp);
      domElement.removeEventListener("pointercancel", handlePointerCancel);
      win?.removeEventListener?.("blur", resetAll);
      resetAll();
    },
  };
}
