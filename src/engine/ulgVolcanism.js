/**
 * Volcanoes that erupt. Magma collects gas until the plug fails, then throws out
 * bombs that fly under the world's own gravity, cool by radiation and leave
 * burning lava where they land. The schedule comes from a shared clock, so all
 * peers see the same eruption. A blast near the vent sets one off early.
 */
import { advanceBody } from "./ulgMotion.js";
import { PLANET_RADIUS_M } from "./ulgTectonics.js";

const STEFAN = 5.670374e-8;
const MAX_BOMBS = 28;
export const ERUPTION_S = 11;

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const swell = (t) => Math.max(0, Math.min(1, t / 1.6)) * Math.max(0, Math.min(1, (ERUPTION_S - t) / 3.5));

function hash01(n) {
  let t = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}

export function createVolcanism({ getVolcanoes, getSurfaceGravity, sampleGround, getMelt, isAirless = () => false, onLanding, clock }) {
  const states = new Map();
  let bombs = [];
  let bombSeq = 0;

  const stateOf = (v) => {
    let s = states.get(v.id);
    if (!s) states.set(v.id, s = { activity: 0, forcedAtS: -1e9, due: 0 });
    return s;
  };

  /** Set off every volcano whose vent the blast can reach. */
  function trigger(pos, radiusM, simTimeS) {
    const hit = [];
    for (const v of getVolcanoes()) {
      const s = stateOf(v);
      const vent = v.dir.map((x) => x * (PLANET_RADIUS_M + v.heightM));
      if (Math.hypot(...vent.map((x, i) => x - pos[i])) > v.ventM * 1.6 + radiusM * 0.6) continue;
      if (simTimeS - s.forcedAtS < ERUPTION_S) continue;
      s.forcedAtS = simTimeS;
      hit.push(v.id);
    }
    return hit;
  }

  function throwBomb(v, activity, key) {
    const side = unit(cross(v.dir, Math.abs(v.dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const ahead = cross(v.dir, side);
    const turn = hash01(key * 7 + 1) * Math.PI * 2;
    const lean = 0.12 + hash01(key * 7 + 2) * 0.5;
    // Fast enough to clear the cone, never fast enough to leave the world.
    const speed = Math.sqrt(getSurfaceGravity() * PLANET_RADIUS_M) * (0.34 + hash01(key * 7 + 3) * 0.26) * (0.75 + activity * 0.25);
    const out = side.map((x, i) => x * Math.cos(turn) + ahead[i] * Math.sin(turn));
    const vent = sampleGround(v.dir) + 0.6;
    bombs.push({
      id: `bomb-${bombSeq += 1}`, volcanoId: v.id, melt: v.melt,
      pos: v.dir.map((x) => x * vent),
      vel: v.dir.map((x, i) => (x * Math.cos(lean) + out[i] * Math.sin(lean)) * speed),
      radiusM: 0.22 + hash01(key * 7 + 4) ** 2 * 0.42,
      tempK: v.melt === "brine" ? 262 : Math.max(1450, getMelt().tMelt * 0.95), ageS: 0,
    });
  }

  function step(dt, simTimeS) {
    const now = clock ? clock() : simTimeS;
    const gm = getSurfaceGravity() * PLANET_RADIUS_M ** 2;
    for (const [index, v] of getVolcanoes().entries()) {
      const s = stateOf(v);
      const cycle = Math.floor((now + v.phaseS) / v.periodS);
      const into = now + v.phaseS - cycle * v.periodS;
      s.activity = Math.max(cycle > 0 || !clock ? swell(into - (v.periodS - ERUPTION_S)) : 0, swell(simTimeS - s.forcedAtS));
      // Pressure keeps building between eruptions. The glow in the vent shows it.
      s.pressure = Math.min(1, into / (v.periodS - ERUPTION_S));
      if (s.activity <= 0.15) { s.due = 0; continue; }
      s.due += dt * s.activity * 4.2;
      while (s.due >= 1) {
        s.due -= 1;
        s.count = (s.count || 0) + 1;
        if (bombs.length < MAX_BOMBS) throwBomb(v, s.activity, ((cycle % 65536) * 977 + s.count * 31 + index * 7919) | 0);
      }
    }
    const melt = getMelt();
    const drag = isAirless() ? 0 : 0.05;
    bombs = bombs.filter((b) => {
      b.ageS += dt;
      const slow = Math.exp(-drag * dt);
      for (let i = 0; i < 3; i += 1) b.vel[i] *= slow;
      advanceBody(b.pos, b.vel, dt, gm);
      // The skin radiates. The core feeds it, so only a share of the mass cools.
      b.tempK -= (3 * 0.9 * STEFAN * b.tempK ** 4) / ((melt.rho0 || 3000) * (melt.cp || 900) * b.radiusM) * 14 * dt;
      const r = Math.hypot(...b.pos);
      if (b.ageS > 0.5 && r <= sampleGround(b.pos) + b.radiusM * 0.5) { onLanding(b); return false; }
      return b.ageS < 20 && r < PLANET_RADIUS_M * 5;
    });
  }

  return {
    step, trigger,
    getBombs: () => bombs,
    getActivity: (id) => states.get(id)?.activity || 0,
    getPressure: (id) => states.get(id)?.pressure || 0,
    clear() { bombs = []; states.clear(); },
  };
}
