/**
 * ULG 2.0 Click/Tap-to-Aim Ballistic & Laser Solver
 *
 * Solves integer HUD firing controls (`heading`, `angle`, `velocity`) so the
 * live ULG trajectory lands at a user-selected 3D world point while strictly
 * honoring:
 *  - `engine.predictTrajectory()` (shared ULG N-body flight law, 3D wind,
 *    Heat Guidance homing, Mag Deflector repulsion, craters & buildings)
 *  - World-stable local tangent frame (`basis = null` in `computeLaunchDirection`)
 *    so orbiting the camera never shifts the aimed shot
 *  - Damage-capped maximum velocity (`maxVelocityPct`)
 *  - Zero mutation of simulation state and zero automatic firing
 */

import { computeLaunchDirection } from "./ulgPlanetaryPhysics.js";
import { getWeaponSpec } from "./ulgMaterialCatalog.js";

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function wrapHeadingDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

/**
 * Exact world-stable local tangent frame matching
 * `computeLaunchDirection(position, angleDeg, headingDeg, null, topology)`.
 */
export function getWorldTangentFrame(position, topology = "sphere") {
  if (topology === "terrain") {
    return {
      normal: [0, 1, 0],
      north: [0, 0, -1],
      east: [1, 0, 0],
    };
  }
  const normal = normalize3(position);
  const ref = Math.abs(normal[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  const refDot = dot3(ref, normal);
  const north = normalize3([
    ref[0] - normal[0] * refDot,
    ref[1] - normal[1] * refDot,
    ref[2] - normal[2] * refDot,
  ]);
  const east = normalize3(cross3(north, normal));
  return { normal, north, east };
}

/**
 * Convert a 3D world launch direction into `{ angleDeg, headingDeg }` in the
 * exact world-stable local tangent frame (`basis = null`).
 */
export function directionToAimAngles(position, direction, topology = "sphere") {
  const { normal, north, east } = getWorldTangentFrame(position, topology);
  const dir = normalize3(direction);
  const upDot = clamp(dot3(dir, normal), 0, 1);
  const angleDeg = clamp((Math.asin(upDot) * 180) / Math.PI, 0, 90);
  const northDot = dot3(dir, north);
  const eastDot = dot3(dir, east);
  const horizMag = Math.hypot(northDot, eastDot);
  const headingDeg = horizMag > 1e-6 ? wrapHeadingDeg((Math.atan2(eastDot, northDot) * 180) / Math.PI) : 0;
  return { angleDeg, headingDeg };
}

/**
 * Compute initial tangent-plane compass bearing from `origin` toward `targetPoint`.
 */
function computeInitialBearingDeg(origin, targetPoint, topology, fallbackHeading = 0) {
  const { normal, north, east } = getWorldTangentFrame(origin, topology);
  const delta = [
    targetPoint[0] - origin[0],
    targetPoint[1] - origin[1],
    targetPoint[2] - origin[2],
  ];
  const radial = dot3(delta, normal);
  const tangent = [
    delta[0] - normal[0] * radial,
    delta[1] - normal[1] * radial,
    delta[2] - normal[2] * radial,
  ];
  const nComp = dot3(tangent, north);
  const eComp = dot3(tangent, east);
  if (Math.hypot(nComp, eComp) < 1e-4) {
    return wrapHeadingDeg(fallbackHeading);
  }
  return wrapHeadingDeg((Math.atan2(eComp, nComp) * 180) / Math.PI);
}

/**
 * Solve `(heading, angle, velocity)` so the live ULG `engine.predictTrajectory()`
 * hits `targetPoint` as closely as physically possible within `[minVelocityPct, maxVelocityPct]`.
 */
export function solveUlgAimForTarget({
  engine,
  origin,
  targetPoint,
  weaponId = "missile",
  maxVelocityPct = 100,
  minVelocityPct = 10,
  shooterId = "local",
  homing = false,
  players = [],
  currentHeading = 0,
  currentAngle = 45,
  currentVelocity = 50,
  samples = 64,
} = {}) {
  if (!engine || !Array.isArray(origin) || !Array.isArray(targetPoint)) {
    return null;
  }
  const topology = engine.getTopology?.() || "sphere";
  const weapon = getWeaponSpec(weaponId);
  const minVel = clamp(Math.ceil(Number(minVelocityPct) || 10), 10, 100);
  const maxVel = clamp(Math.floor(Number(maxVelocityPct) || 100), minVel, 100);
  const safeCurrentVel = clamp(Math.round(Number(currentVelocity) || 50), minVel, maxVel);
  const safeCurrentHeading = wrapHeadingDeg(Number(currentHeading) || 0);
  const safeCurrentAngle = clamp(Number(currentAngle) || 45, 0, 90);
  const targetDistFromOrigin = dist3(origin, targetPoint);

  let evaluations = 0;

  function evaluate(headingDeg, angleDeg, velocityPct) {
    const h = wrapHeadingDeg(headingDeg);
    const a = clamp(angleDeg, 0, 90);
    const v = clamp(velocityPct, minVel, maxVel);
    const dir = computeLaunchDirection(origin, a, h, null, topology);
    const pred = engine.predictTrajectory({
      origin,
      direction: dir,
      velocityPct: v,
      shooterId,
      weaponId: weapon.id,
      homing,
      players,
      samples,
    });
    evaluations += 1;
    const pts = pred.points || [origin];
    const impactPoint = pts[pts.length - 1] || origin;
    const impactErr = dist3(impactPoint, targetPoint);

    let minPathErr = impactErr;
    for (let i = 1; i < pts.length; i += 1) {
      const d = dist3(pts[i], targetPoint);
      if (d < minPathErr) minPathErr = d;
    }

    // Penalize immediate self-obstruction when aiming at a distant point
    const selfObstructionPenalty =
      pred.contact && targetDistFromOrigin > 3.2 && dist3(impactPoint, origin) < 1.9 ? 24 : 0;

    const cost = pred.contact
      ? impactErr + selfObstructionPenalty
      : minPathErr + 14 + impactErr * 0.2;

    return {
      heading: h,
      angle: a,
      velocity: v,
      impactPoint,
      errorM: impactErr,
      minPathErr,
      contact: Boolean(pred.contact),
      cost,
      points: pts,
    };
  }

  // Instant straight-line Plasma Laser: aim directly along line of sight
  if (weapon.behavior === "laser") {
    const delta = [
      targetPoint[0] - origin[0],
      targetPoint[1] - origin[1],
      targetPoint[2] - origin[2],
    ];
    const raw =
      Math.hypot(delta[0], delta[1], delta[2]) > 1e-4
        ? directionToAimAngles(origin, delta, topology)
        : { angleDeg: safeCurrentAngle, headingDeg: safeCurrentHeading };
    const h = Math.round(raw.headingDeg) % 360;
    const a = clamp(Math.round(raw.angleDeg), 0, 90);
    const res = evaluate(h, a, safeCurrentVel);
    return {
      heading: h,
      angle: a,
      velocity: safeCurrentVel,
      targetPoint: [...targetPoint],
      impactPoint: [...res.impactPoint],
      errorM: res.errorM,
      contact: res.contact,
      reachable: res.contact && res.errorM <= 3.0,
      capped: false,
      evaluations,
    };
  }

  // Ballistic weapons: coarse sweep + coordinate refinement using real ULG predictTrajectory
  const baseHeading = computeInitialBearingDeg(origin, targetPoint, topology, safeCurrentHeading);
  const coarseAngles = [14, 28, 42, 56, 70, 82];
  const velocitySpan = Math.max(0, maxVel - minVel);
  const coarseVelocities =
    velocitySpan <= 4
      ? [minVel, maxVel]
      : [0, 0.25, 0.5, 0.75, 1].map((t) => minVel + velocitySpan * t);

  const candidates = [];
  for (let ai = 0; ai < coarseAngles.length; ai += 1) {
    for (let vi = 0; vi < coarseVelocities.length; vi += 1) {
      candidates.push(evaluate(baseHeading, coarseAngles[ai], coarseVelocities[vi]));
    }
  }

  // Seed crosswind-compensated bearings when wind is active
  const wind = engine.getWind?.() || [0, 0, 0];
  const windSpeed = Math.hypot(wind[0] || 0, wind[2] || 0);
  if (windSpeed > 0.35) {
    const offsets = [-14, 14];
    const windAngles = [34, 58];
    const midVel = minVel + velocitySpan * 0.55;
    for (const off of offsets) {
      for (const ang of windAngles) {
        candidates.push(evaluate(baseHeading + off, ang, midVel));
        if (maxVel - midVel > 5) {
          candidates.push(evaluate(baseHeading + off, ang, maxVel));
        }
      }
    }
  }

  candidates.sort((a, b) => a.cost - b.cost);

  // Pick up to 2 distinct coarse seeds (e.g., direct arc + high lob over obstacles)
  const seeds = [candidates[0]];
  for (let i = 1; i < candidates.length && seeds.length < 2; i += 1) {
    const cand = candidates[i];
    const first = seeds[0];
    const angleSep = Math.abs(cand.angle - first.angle);
    const velSep = Math.abs(cand.velocity - first.velocity);
    if (angleSep >= 12 || velSep >= 14) {
      seeds.push(cand);
    }
  }

  const stepSchedule = [
    { dh: 8, da: 8, dv: 10 },
    { dh: 3, da: 3, dv: 4 },
    { dh: 1, da: 1, dv: 1.5 },
  ];

  let overallBest = seeds[0];
  for (const seed of seeds) {
    let cur = seed;
    for (const step of stepSchedule) {
      if (cur.contact && cur.errorM < 0.35) break;
      for (let iter = 0; iter < 3; iter += 1) {
        let improved = false;
        const probes = [
          [cur.heading + step.dh, cur.angle, cur.velocity],
          [cur.heading - step.dh, cur.angle, cur.velocity],
          [cur.heading, cur.angle + step.da, cur.velocity],
          [cur.heading, cur.angle - step.da, cur.velocity],
          [cur.heading, cur.angle, cur.velocity + step.dv],
          [cur.heading, cur.angle, cur.velocity - step.dv],
        ];
        for (const [ph, pa, pv] of probes) {
          const clampedA = clamp(pa, 0, 90);
          const clampedV = clamp(pv, minVel, maxVel);
          const wrappedH = wrapHeadingDeg(ph);
          if (
            Math.abs(wrappedH - cur.heading) < 1e-4 &&
            Math.abs(clampedA - cur.angle) < 1e-4 &&
            Math.abs(clampedV - cur.velocity) < 1e-4
          ) {
            continue;
          }
          const next = evaluate(wrappedH, clampedA, clampedV);
          if (next.cost + 1e-4 < cur.cost) {
            cur = next;
            improved = true;
          }
        }
        if (!improved || (cur.contact && cur.errorM < 0.35)) break;
      }
    }
    if (cur.cost < overallBest.cost) {
      overallBest = cur;
    }
  }

  // Final lock onto exact integer HUD slider values and their immediate neighbors
  const intH = Math.round(overallBest.heading) % 360;
  const intA = clamp(Math.round(overallBest.angle), 0, 90);
  const intV = clamp(Math.round(overallBest.velocity), minVel, maxVel);
  let locked = evaluate(intH, intA, intV);

  const neighborOffsets = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  for (const [dh, da, dv] of neighborOffsets) {
    const nh = (intH + dh + 360) % 360;
    const na = clamp(intA + da, 0, 90);
    const nv = clamp(intV + dv, minVel, maxVel);
    if (nh === locked.heading && na === locked.angle && nv === locked.velocity) continue;
    const cand = evaluate(nh, na, nv);
    if (cand.cost + 1e-4 < locked.cost) {
      locked = cand;
    }
  }

  const reachable = locked.contact && locked.errorM <= 3.5;
  const capped = locked.velocity >= maxVel && !reachable;

  return {
    heading: Math.round(locked.heading) % 360,
    angle: clamp(Math.round(locked.angle), 0, 90),
    velocity: clamp(Math.round(locked.velocity), minVel, maxVel),
    targetPoint: [...targetPoint],
    impactPoint: [...locked.impactPoint],
    errorM: locked.errorM,
    contact: locked.contact,
    reachable,
    capped,
    evaluations,
  };
}

/** Forecast length that covers a long lob in the world's own gravity. */
export const forecastSamples = (engine) => Math.min(260, Math.ceil(120 * Math.sqrt(12 / engine.getSurfaceGravity())));

/**
 * Quick aim for a gun that follows the pointer. Starts from the last answer and
 * corrects bearing and power by the miss distance, a handful of flights in all.
 * Steeper arcs are tried only when something stands in the way.
 */
export function trackUlgAim({
  engine, origin, targetPoint, weaponId = "missile", maxVelocityPct = 100, shooterId = "local",
  homing = false, players = [], previous = null, samples = forecastSamples(engine),
}) {
  const weapon = getWeaponSpec(weaponId);
  const bearing = computeInitialBearingDeg(origin, targetPoint, "sphere", previous?.heading ?? 0);
  const done = (heading, angle, velocity, errorM, contact) => ({
    heading: Math.round(wrapHeadingDeg(heading)) % 360, angle: Math.round(angle), velocity: Math.round(velocity),
    targetPoint: [...targetPoint], errorM, contact, reachable: contact && errorM <= 3.5,
    capped: errorM > 3.5 && velocity >= maxVelocityPct - 0.5,
  });
  if (weapon.behavior === "laser") {
    const raw = directionToAimAngles(origin, targetPoint.map((v, i) => v - origin[i]));
    return done(raw.headingDeg, raw.angleDeg, previous?.velocity ?? 60, 0, true);
  }
  // Bearing and arc length as a flat vector, so a miss can be added to the aim.
  const n = normalize3(origin);
  const flat = (p) => {
    const arc = Math.acos(clamp(dot3(n, normalize3(p)), -1, 1));
    const h = (computeInitialBearingDeg(origin, p, "sphere", bearing) * Math.PI) / 180;
    return [arc * Math.cos(h), arc * Math.sin(h)];
  };
  const goal = flat(targetPoint);
  let best = null;
  for (const angle of [30, 52]) {
    const s = Math.sin((angle * Math.PI) / 180), c = Math.cos((angle * Math.PI) / 180);
    const near = previous?.targetPoint && previous.angle === angle && dist3(previous.targetPoint, targetPoint) < 3;
    const aim = near && previous.aim ? [...previous.aim] : [...goal];
    for (let i = 0; i < 5; i += 1) {
      const arc = clamp(Math.hypot(...aim), 0.02, 3);
      const heading = (Math.atan2(aim[1], aim[0]) * 180) / Math.PI;
      // Exact range of a free orbit between two points at the same height.
      const t = Math.tan(arc / 2);
      const speed = Math.sqrt(t / (s * c + t * c * c));
      const velocity = clamp(((speed - 0.28) / 0.96) * 100, 10, maxVelocityPct);
      const { points, contact } = engine.predictTrajectory({
        origin, direction: computeLaunchDirection(origin, angle, heading, null, "sphere"),
        velocityPct: velocity, shooterId, weaponId, homing, players, samples,
      });
      const end = points[points.length - 1];
      const errorM = dist3(end, targetPoint) + (contact ? 0 : 20);
      if (!best || errorM < best.errorM) best = { heading, angle, velocity, errorM, contact, aim: [...aim] };
      if (errorM < 0.7) break;
      const got = flat(end);
      aim[0] += (goal[0] - got[0]) * 0.75;
      aim[1] += (goal[1] - got[1]) * 0.75;
    }
    if (best.errorM < 2.5) break;
  }
  const result = done(best.heading, best.angle, best.velocity, best.errorM, best.contact);
  result.aim = best.aim;
  return result;
}
