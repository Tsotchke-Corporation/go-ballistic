/**
 * What is inside a tank, and what happens when it breaks.
 *
 * Each part is made of a ULG material, sits somewhere in the hull, and is
 * covered by armor plates. A hit loads the parts it can reach. Broken parts then
 * change how the machine runs: power flows engine -> gearbox -> tracks, coolant
 * carries heat away, and leaking fuel burns where there is air.
 */
import { getFallbackMaterialRow } from "./ulgMaterialCatalog.js";
import { burnLeakedFuel } from "./ulgEnergetics.js";

// at: [right, up, forward] in meters. weak: share of a hit that reaches the part.
export const TANK_PARTS = Object.freeze({
  engine: { label: "ENGINE", symbol: "SerpentiniteSteel", at: [0, -0.2, -0.85], weak: 1.0 },
  cooling: { label: "COOLING", symbol: "Zr97_5Nb2_5", at: [0, 0, -1.1], weak: 1.5 },
  gearbox: { label: "GEARBOX", symbol: "SerpentiniteSteel", at: [0, -0.5, 0.9], weak: 0.95 },
  leftTrack: { label: "L TRACK", symbol: "Fe70Cr19Ni11", at: [-0.9, -0.75, 0], weak: 1.55 },
  rightTrack: { label: "R TRACK", symbol: "Fe70Cr19Ni11", at: [0.9, -0.75, 0], weak: 1.55 },
  gun: { label: "GUN", symbol: "TungstenFilament", at: [0, 0.3, 1.1], weak: 1.7 },
  fuelTank: { label: "FUEL", symbol: "Fe70Cr19Ni11", at: [0.6, -0.3, -0.5], weak: 0.95 },
  ammo: { label: "AMMO", symbol: "SerpentiniteSteel", at: [0, 0.2, -0.7], weak: 0.6 },
});
const PART_IDS = Object.keys(TANK_PARTS);
const PLATES = { front: [0, 0, 1], rear: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0], belly: [0, -1, 0] };
const PLATE_THICKNESS = { front: 1, rear: 0.45, left: 0.65, right: 0.65, top: 0.4, belly: 0.35 };

const MASS_KG = 9000;
const SPROCKET_M = 0.33;
const GEARS = [40, 24, 14.4];
const TOP_SPEED_MS = 7.2;
const COOLANT_BOIL_K = 393;
const SEIZE_K = 520;
const COOK_OFF_K = 520;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function createTankMechanics({ ambientTempK = 295 } = {}) {
  const parts = Object.fromEntries(PART_IDS.map((id) => [id, 1]));
  const plates = Object.fromEntries(Object.keys(PLATES).map((id) => [id, 1]));
  // Sealed coolant loops keep the machinery usable on the hottest worlds.
  ambientTempK = Math.min(ambientTempK, 325);
  return {
    parts, plates, ambientTempK, speedMS: 0, rpm: 700, gear: 0,
    frame: 1, lost: null, engineTempK: ambientTempK + 40, bayTempK: ambientTempK, fireKg: 0, repairing: null,
  };
}

/**
 * Load the machine with a hit. `dir` points from the blast to the tank in the
 * tank's own frame [right, up, forward]. `damage` is the ULG shock result.
 * Returns the parts that broke because of this hit.
 */
export function damageTankMechanics(tank, { dir, damage }) {
  const armor = getFallbackMaterialRow("B4C");
  const load = Math.max(0, damage) / 100;
  if (!load) return [];
  const facing = {};
  for (const [id, n] of Object.entries(PLATES)) facing[id] = Math.max(0, -(n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]));
  // Armor left on the struck side soaks up part of the hit and wears down.
  let cover = 0;
  let total = 0;
  for (const id of Object.keys(PLATES)) {
    cover += facing[id] * PLATE_THICKNESS[id] * tank.plates[id];
    total += facing[id];
    tank.plates[id] = Math.max(0, tank.plates[id] - load * facing[id] * 0.7);
  }
  const passed = 1 - 0.55 * clamp(cover / Math.max(0.01, total), 0, 1);
  const broke = [];
  for (const id of PART_IDS) {
    const { at, weak, symbol } = TANK_PARTS[id];
    const len = Math.hypot(...at) || 1;
    const side = -(at[0] * dir[0] + at[1] * dir[1] + at[2] * dir[2]) / len;
    const reach = clamp(0.38 + 0.62 * side, 0.06, 1);
    const strength = Math.sqrt((getFallbackMaterialRow(symbol).yieldSigma || 2.5e8) / armor.yieldSigma);
    const loss = (load * passed * weak * reach * 1.45) / Math.max(0.35, strength);
    if (loss < 0.02) continue;
    const before = tank.parts[id];
    tank.parts[id] = Math.max(0, before - loss);
    if (before > 0 && tank.parts[id] < 0.05) { tank.parts[id] = 0; broke.push(id); }
  }
  // The welded frame takes what gets past the armor. Racked plates carry less.
  const seams = Object.values(tank.plates).reduce((sum, p) => sum + p, 0) / 6;
  tank.frame = Math.max(0, tank.frame - load * passed * (0.95 - 0.3 * seams));
  tank.repairing = null;
  tank.lost = tankLoss(tank);
  return broke;
}

/**
 * Why a tank is out of the fight, or null while it can still go on. There are no
 * hit points: the frame tears apart, or a tank that can neither move nor shoot
 * is abandoned by its crew. Ammunition fires and drowning set `lost` directly.
 */
export function tankLoss(tank) {
  if (tank.lost) return tank.lost;
  if (tank.frame <= 0) return "HULL BROKEN";
  const { engine, gearbox, leftTrack, rightTrack, gun } = tank.parts;
  const stuck = engine <= 0 || gearbox <= 0 || (leftTrack <= 0 && rightTrack <= 0);
  return stuck && gun <= 0 ? "ABANDONED" : null;
}

/** Burning lava or fuel soaks heat into the engine bay and eats the radiator. */
export function scorchTank(tank, damage) {
  tank.engineTempK = Math.min(700, tank.engineTempK + damage * 7);
  tank.bayTempK += damage * 9;
  tank.frame = Math.max(0, tank.frame - damage * 0.0035);
  for (const id of ["cooling", "leftTrack", "rightTrack"]) tank.parts[id] = Math.max(0, tank.parts[id] - damage * 0.004);
  tank.lost = tankLoss(tank);
}

/** How well the gun still works. A damaged tube leaks gas and loads slowly. */
export function gunState(tank) {
  const h = tank.parts.gun;
  return { velocityScale: 0.62 + 0.38 * Math.min(1, h / 0.6), cooldownScale: h > 0.6 ? 1 : 1 + (0.6 - h) * 2.4 };
}

/** Engine torque in newton meters: a broad diesel curve. */
function torqueAt(rpm) {
  return 2600 * Math.max(0, 1 - ((rpm - 1700) / 1900) ** 2);
}

/**
 * Advance the drivetrain. `throttle` is 0..1 and `slope` the climb (sine).
 * Returns the ground speed as a share of top speed and the pull toward a dead
 * track in radians per second, plus fire damage and fuel lost.
 */
export function stepTankMechanics(tank, dt, { throttle = 0, slope = 0, gravityMS2 = 12, hasFuel = true, hasAtmosphere = true } = {}) {
  const { parts } = tank;
  const out = { drive: 0, pull: 0, fuelLeak: 0, fireDamage: 0, cookOff: false, stalled: false, repaired: null };

  // Engine: loses torque with damage and heat, and stops when it seizes.
  const seized = parts.engine <= 0 || tank.engineTempK >= SEIZE_K;
  out.stalled = seized || !hasFuel;
  const heatLoss = clamp((SEIZE_K - tank.engineTempK) / (SEIZE_K - COOLANT_BOIL_K), 0, 1);
  const health = out.stalled ? 0 : (0.3 + 0.7 * parts.engine) * heatLoss;

  // Gearbox: teeth go from the top gear down. A dead box passes nothing.
  const gears = parts.gearbox <= 0 ? 0 : parts.gearbox < 0.35 ? 1 : parts.gearbox < 0.65 ? 2 : 3;
  tank.gear = clamp(tank.gear, 0, Math.max(0, gears - 1));
  const wheelRpm = (tank.speedMS / SPROCKET_M) * 9.549;
  tank.rpm = out.stalled ? tank.rpm * Math.exp(-4 * dt) : clamp(wheelRpm * GEARS[tank.gear], 700 + throttle * 900, 3400);
  if (tank.rpm > 2700 && tank.gear < gears - 1) tank.gear += 1;
  else if (tank.rpm < 1250 && tank.gear > 0) tank.gear -= 1;

  const grip = (parts.leftTrack > 0 ? 0.5 : 0) + (parts.rightTrack > 0 ? 0.5 : 0);
  const worn = (Math.min(1, parts.leftTrack + 0.35) + Math.min(1, parts.rightTrack + 0.35)) / 2;
  const topRpmSpeed = gears ? (3400 / GEARS[gears - 1] / 9.549) * SPROCKET_M : 0;
  const limit = Math.min(TOP_SPEED_MS, topRpmSpeed) * worn * (grip === 0.5 ? 0.38 : 1)
    // A worn or hot engine cannot hold its revs under load.
    * (0.3 + 0.7 * Math.min(1, parts.engine / 0.8)) * (0.4 + 0.6 * heatLoss);
  const force = gears && grip
    ? torqueAt(tank.rpm) * throttle * health * GEARS[tank.gear] * 0.6 * (0.6 + 0.4 * parts.gearbox) * grip / SPROCKET_M
    : 0;
  // A thrown track digs in and drags.
  const drag = MASS_KG * gravityMS2 * (0.05 + (1 - grip) * 0.16);
  const accel = (force - drag * Math.min(1, tank.speedMS * 4 + throttle) - MASS_KG * gravityMS2 * slope * throttle) / MASS_KG;
  tank.speedMS = clamp(tank.speedMS + accel * dt, 0, limit);
  // Off the throttle the brakes bite. Without power the tracks only grind down.
  if (!throttle) tank.speedMS *= Math.exp(-26 * dt);
  else if (!force) tank.speedMS *= Math.exp(-9 * dt);
  out.drive = tank.speedMS / TOP_SPEED_MS;
  out.pull = (parts.rightTrack - parts.leftTrack) * 1.1 * Math.min(1, out.drive * 2);

  // Heat: burning fuel for power warms the block, the radiator removes it.
  const watts = out.stalled ? 0 : 55e3 + 260e3 * throttle;
  const cooling = 3400 * (0.08 + 0.92 * parts.cooling);
  tank.engineTempK += ((watts - cooling * (tank.engineTempK - tank.ambientTempK)) / 32e3) * dt;
  tank.engineTempK = clamp(tank.engineTempK, tank.ambientTempK, 700);
  if (tank.engineTempK > 440) parts.engine = Math.max(0, parts.engine - 0.035 * dt);

  // Fuel: a holed tank leaks. The spill burns only with air and a hot engine.
  if (parts.fuelTank < 0.55 && hasFuel) {
    out.fuelLeak = (0.55 - parts.fuelTank) * 3.2 * dt;
    if (hasAtmosphere && (tank.engineTempK > COOLANT_BOIL_K || parts.fuelTank < 0.2)) tank.fireKg = Math.min(1.5, tank.fireKg + out.fuelLeak * 0.12);
  }
  const burned = Math.min(tank.fireKg, 0.05 * dt);
  tank.fireKg -= burned;
  const fireWatts = burnLeakedFuel(burned, hasAtmosphere) / dt;
  if (!hasAtmosphere) tank.fireKg = 0;
  tank.bayTempK += ((fireWatts * 0.12 - 260 * (tank.bayTempK - tank.ambientTempK)) / 5200) * dt;
  if (fireWatts > 1e4) {
    out.fireDamage = 2.2 * dt;
    parts.cooling = Math.max(0, parts.cooling - 0.01 * dt);
  }
  // Ammunition behind torn armor goes off when the bay gets hot enough.
  out.cookOff = parts.ammo < 0.3 && tank.bayTempK > COOK_OFF_K;

  // A parked crew patches the worst drive part, but never back to new.
  if (!throttle && tank.fireKg <= 0.01) {
    const worst = ["leftTrack", "rightTrack", "gearbox", "engine", "cooling", "fuelTank", "gun"]
      .filter((id) => parts[id] < 0.45).sort((a, b) => parts[a] - parts[b])[0];
    tank.repairing = worst || null;
    if (worst) {
      parts[worst] = Math.min(0.45, parts[worst] + 0.055 * dt);
      if (parts[worst] >= 0.45) out.repaired = worst;
    }
  } else tank.repairing = null;
  return out;
}

/** Compact form for the network, and back. */
export const encodeMechanics = (tank) => [...PART_IDS.map((id) => Math.ceil(tank.parts[id] * 15).toString(16)), tank.fireKg > 0.01 ? "1" : "0"].join("");
export function decodeMechanics(code) {
  if (typeof code !== "string" || !/^[0-9a-f]{9}$/.test(code)) return null;
  return { parts: Object.fromEntries(PART_IDS.map((id, i) => [id, parseInt(code[i], 16) / 15])), fireKg: Number(code[8]) };
}
