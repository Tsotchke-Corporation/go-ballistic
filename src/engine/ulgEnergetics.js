/**
 * Warhead and fuel chemistry. Energy comes from ULG reaction data, never from a
 * tuned yield: balanced equations with NIST-JANAF formation enthalpies where ULG
 * has every species, ULG's own (provisional) combustion estimate for octane, and
 * nuclear binding energies for fission.
 */
import { formulaMolarMassKgPerMol, parseChemicalFormula } from "@ulg-src/runtime/chemistry/formulaCore.js";
import { discoverReactionCandidates } from "@ulg-src/runtime/chemistry/reactionCandidates.js";
import { standardReactionEnthalpyReference } from "@ulg-src/runtime/chemistry/standardFormationEnthalpy.js";
import { nuclearBindingEnergyMeV } from "@ulg-src/runtime/nuclear/nuclearStructureGpu.js";

const GAS_CONSTANT = 8.314462618;
const JOULES_PER_MEV = 1.602176634e-13;
const KG_PER_U = 1.66053906660e-27;

const REACTIONS = {
  methalox: {
    label: "CH4 + 2 O2",
    reactants: [{ formula: "CH4", coefficient: 1, phase: "gas" }, { formula: "O2", coefficient: 2, phase: "gas" }],
    products: [{ formula: "CO2", coefficient: 1, phase: "gas" }, { formula: "H2O", coefficient: 2, phase: "gas" }],
    cpProducts: 2600, activationK: 15000,
  },
  hydrolox: {
    label: "2 H2 + O2",
    reactants: [{ formula: "H2", coefficient: 2, phase: "gas" }, { formula: "O2", coefficient: 1, phase: "gas" }],
    products: [{ formula: "H2O", coefficient: 2, phase: "gas" }],
    cpProducts: 3600, activationK: 9000,
  },
  octane: { label: "C8H18 + O2", pair: ["C8H18", "O2"], cpProducts: 2700, activationK: 15000 },
  fission: { label: "n + U-235 → Ba-141 + Kr-92 + 3 n" },
};

// Charge masses in kilograms. Fission charges are the mass that actually splits.
const WEAPON_CHARGES = {
  "baby-missile": ["methalox", 1.0],
  missile: ["methalox", 2.0],
  "baby-nuke": ["fission", 6.4e-7],
  nuke: ["fission", 1.46e-6],
  mirv: ["methalox", 1.6],
  "deaths-head": ["fission", 7.3e-7],
  "funky-bomb": ["hydrolox", 2.25],
  leapfrog: ["methalox", 2.2],
  roller: ["methalox", 2.2],
  "heavy-roller": ["hydrolox", 3.3],
  napalm: ["octane", 2.6],
  "hot-napalm": ["octane", 4.7],
  digger: ["hydrolox", 1.05],
  "dirt-ball": ["methalox", 0.6],
  "riot-blast": ["methalox", 2.4],
};

const cache = new Map();

/** Specific energy (J/kg of reacting mass) and gas yield of one reaction. */
export function resolveReaction(id) {
  if (cache.has(id)) return cache.get(id);
  const def = REACTIONS[id];
  let out;
  if (id === "fission") {
    const q = nuclearBindingEnergyMeV(56, 141) + nuclearBindingEnergyMeV(36, 92) - nuclearBindingEnergyMeV(92, 235);
    out = { id, label: def.label, specificEnergyJKg: (q * JOULES_PER_MEV) / (235 * KG_PER_U), gasMolPerKg: 0, flameTempK: 12000, provenance: "ulg-nuclear-binding-energy" };
  } else {
    let { reactants, products } = def;
    let enthalpyJ;
    let provenance = "nist-janaf-298K";
    if (def.pair) {
      const found = discoverReactionCandidates(...def.pair).candidates[0];
      ({ reactants, products } = found);
      enthalpyJ = found.energetics.reactionEnthalpyJPerBalancedEquation;
      provenance = `ulg-${found.energetics.status}`;
    } else {
      enthalpyJ = standardReactionEnthalpyReference({ reactants, products }).reactionEnthalpyJPerBalancedEquation;
    }
    const massKg = reactants.reduce((sum, t) => sum + t.coefficient * formulaMolarMassKgPerMol(parseChemicalFormula(t.formula)), 0);
    const specificEnergyJKg = -enthalpyJ / massKg;
    out = {
      id, label: def.label, specificEnergyJKg, provenance, activationK: def.activationK,
      gasMolPerKg: products.reduce((sum, t) => sum + t.coefficient, 0) / massKg,
      // Dissociation keeps real flames near this fraction of the ideal rise.
      flameTempK: 298 + (specificEnergyJKg / def.cpProducts) * 0.82,
    };
  }
  cache.set(id, Object.freeze(out));
  return cache.get(id);
}

/** Arrhenius burn of a premixed charge. Returns the reacted fraction and time. */
function burn(reaction, ignitionTempK) {
  let done = 0;
  let timeS = 0;
  const dt = 2e-6;
  for (let i = 0; i < 400 && done < 0.995; i += 1) {
    const tempK = ignitionTempK + (reaction.flameTempK - ignitionTempK) * done;
    done += (1 - done) * (1 - Math.exp(-4e7 * Math.exp(-reaction.activationK / tempK) * dt));
    timeS += dt;
  }
  return { done, timeS };
}

/** Energy, product temperature and gas released when a weapon goes off. */
export function detonateCharge(weaponId, { igniterTempK = 1900 } = {}) {
  const [reactionId, chargeKg] = WEAPON_CHARGES[weaponId] || [];
  if (!reactionId) return null;
  const key = `${weaponId}:${igniterTempK}`;
  if (cache.has(key)) return cache.get(key);
  const reaction = resolveReaction(reactionId);
  const { done, timeS } = reactionId === "fission" ? { done: 1, timeS: 1e-6 } : burn(reaction, igniterTempK);
  const gasMol = chargeKg * reaction.gasMolPerKg * done;
  const out = Object.freeze({
    reactionId, equation: reaction.label, provenance: reaction.provenance, chargeKg,
    reactedFraction: done, burnTimeS: timeS,
    energyJ: chargeKg * reaction.specificEnergyJKg * done,
    productTempK: reaction.flameTempK,
    // Product gas volume once it has expanded to one atmosphere, still hot.
    gasVolumeM3: (gasMol * GAS_CONSTANT * reaction.flameTempK) / 101325,
  });
  cache.set(key, out);
  return out;
}

/** Heat from leaking tank fuel. Nothing burns where there is no oxygen. */
export function burnLeakedFuel(kg, hasAtmosphere) {
  return hasAtmosphere ? kg * resolveReaction("octane").specificEnergyJKg : 0;
}
