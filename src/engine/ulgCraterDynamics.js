/**
 * Crater shape and growth, derived from the ULG material row and blast result.
 *
 * The profile is the ground truth used for tanks, shells and drawing. The
 * formation curve only describes how the visible crust gets there, so peers
 * never disagree about where the ground finally is.
 */

const TAU = Math.PI * 2;
// Shocked rock keeps only a small part of its intact yield strength.
const FRAGMENTED_STRENGTH = 2e-3;
const RIM_START = 0.62;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function hashText(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Fixed per-crater terms. The lobes come from the shared id, so peers match. */
export function deriveUlgCraterDynamics({ id, dir, radiusM, depthM, melt = 0, gravityMS2 = 12, material }) {
  const g = Math.max(0.5, gravityMS2);
  const depth = Math.max(0.1, Math.abs(depthM));
  const overburdenPa = Math.max(1, (material?.rho0 || 3000) * g * depth);
  const strength = ((material?.yieldSigma || 1e8) * FRAGMENTED_STRENGTH) / overburdenPa;
  const seed = hashText(String(id));
  const ref = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let ax = dir[1] * ref[2] - dir[2] * ref[1];
  let ay = dir[2] * ref[0] - dir[0] * ref[2];
  let az = dir[0] * ref[1] - dir[1] * ref[0];
  const l = Math.hypot(ax, ay, az) || 1;
  ax /= l; ay /= l; az /= l;
  return {
    // Gravity sets the time needed to open a cavity of this diameter.
    formationS: clamp(0.62 * Math.sqrt((2 * radiusM) / g), 0.22, 1.6),
    slump: 1 / (1 + strength),
    melt: clamp(melt, 0, 1),
    phaseA: ((seed & 1023) / 1024) * TAU,
    phaseB: (((seed >>> 10) & 1023) / 1024) * TAU,
    t1: [ax, ay, az],
    t2: [dir[1] * az - dir[2] * ay, dir[2] * ax - dir[0] * az, dir[0] * ay - dir[1] * ax],
  };
}

/** Cavity depth and rim height relative to the final crater at `ageS`. */
export function evaluateUlgCraterFormation(dynamics, ageS) {
  if (!dynamics) return { depth: 1, rim: 1, settled: true };
  const x = Math.max(0, ageS) / dynamics.formationS;
  if (x >= 5) return { depth: 1, rim: 1, settled: true };
  const over = 0.08 + 0.3 * dynamics.slump;
  if (x < 1) {
    const open = 1 - (1 - x) ** 3;
    const lift = clamp((x - 0.25) / 0.75, 0, 1);
    return { depth: open * (1 + over), rim: lift * lift * (1 + over * 1.6), settled: false };
  }
  // The steep transient walls slide inward. A molten floor also sloshes.
  const relax = Math.exp(-1.5 * (x - 1));
  const slosh = dynamics.melt * 0.16 * Math.sin((x - 1) * 5) * relax;
  return { depth: 1 + over * relax - slosh, rim: 1 + over * 1.6 * relax, settled: false };
}

/**
 * Height change of one crater or dirt mound at unit direction `n`. Returns null
 * outside its reach. `edge` runs from 0 in the middle to 1 at the outer rim.
 */
export function evaluateCraterProfile(c, n, planetRadiusM, formation = null) {
  const cos = n[0] * c.dir[0] + n[1] * c.dir[1] + n[2] * c.dir[2];
  const reach = c.radiusM / planetRadiusM;
  if (cos <= 0 && reach < 1.5) return null;
  const arc = Math.acos(clamp(cos, -1, 1)) * planetRadiusM;
  if (arc >= c.radiusM) return null;
  if (c.isDirtAdd || c.depthM < 0) {
    const u = 1 - arc / c.radiusM;
    return { delta: Math.abs(c.depthM) * u * u * (3 - 2 * u) * (formation?.depth ?? 1), heat: 0, char: 0, edge: 1 - u };
  }
  let lobes = 1;
  const d = c.dynamics;
  if (d) {
    const a = Math.atan2(
      n[0] * d.t2[0] + n[1] * d.t2[1] + n[2] * d.t2[2],
      n[0] * d.t1[0] + n[1] * d.t1[1] + n[2] * d.t1[2],
    );
    lobes = 0.91 + 0.055 * Math.sin(3 * a + d.phaseA) + 0.035 * Math.sin(7 * a + d.phaseB);
  }
  const x = arc / (c.radiusM * lobes);
  if (x >= 1) return null;
  const depth = c.depthM * (formation?.depth ?? 1);
  const rim = c.rimM * (formation?.rim ?? 1);
  if (x < RIM_START) {
    const u = x / RIM_START;
    const bowl = (1 - u * u) ** 2;
    return { delta: -depth * bowl, heat: bowl, char: 0.45 + 0.55 * bowl, edge: x };
  }
  const u = (x - RIM_START) / (1 - RIM_START);
  return { delta: rim * Math.sin(u * Math.PI) ** 2, heat: 0, char: 0.5 * (1 - u), edge: x };
}
