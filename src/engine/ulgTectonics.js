/**
 * Plate tectonics for the small worlds.
 *
 * Every world is cut into rigid plates. Each plate turns about its own Euler
 * pole, so the crust has a velocity everywhere. Plate weights are blended
 * smoothly, which gives the velocity field an exact divergence: where it is
 * negative plates collide and raise mountains or pull down a trench, where it is
 * positive they part and open a rift. Volcanoes stand on the strongest arcs.
 *
 * All of it is a pure function of the world and the seed, so peers agree.
 */
export const PLANET_RADIUS_M = 44;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

function random(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(x, y, z, seed) {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise(x, y, z, seed) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  let u = x - i, v = y - j, w = z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const row = (b, c) => { const p = hash(i, j + b, k + c, seed); return p + (hash(i + 1, j + b, k + c, seed) - p) * u; };
  const a = row(0, 0), b = row(0, 1);
  const lo = a + (row(1, 0) - a) * v;
  return lo + (b + (row(1, 1) - b) * v - lo) * w;
}
export const fbm = (n, f, seed) => noise(n[0] * f, n[1] * f, n[2] * f, seed) * 0.58
  + noise(n[0] * f * 2.07, n[1] * f * 2.07, n[2] * f * 2.07, seed + 131) * 0.28
  + noise(n[0] * f * 4.3, n[1] * f * 4.3, n[2] * f * 4.3, seed + 262) * 0.14;

// Heights in meters from the mean radius. `land` is the share of continental
// plates. `terrace` cuts the land into decks. `scars` are ancient impacts.
const WORLDS = {
  city: { plates: 9, land: 0.78, floor: -2.9, plain: 0.9, rough: 0.9, belt: 3.6, trench: 1.6, rift: 2.4, terrace: 0.7, volcanoes: 1, melt: "lava" },
  alpine: { plates: 11, land: 0.68, floor: -3.1, plain: 0.9, rough: 1.7, belt: 7.2, trench: 1.8, rift: 2.6, volcanoes: 2, melt: "lava" },
  foundry: { plates: 13, land: 0.74, floor: -2.6, plain: 1.1, rough: 0.35, belt: 3.4, trench: 1.2, rift: 3, terrace: 1, volcanoes: 2, melt: "lava" },
  iron: { plates: 12, land: 0.6, floor: -1.7, plain: 0.7, rough: 1.1, belt: 5.2, trench: 1.8, rift: 2.6, volcanoes: 2, melt: "lava" },
  mars: { plates: 6, land: 0.6, floor: -1.6, plain: 1, rough: 1.5, belt: 3, trench: 1, rift: 5, volcanoes: 2, shield: 1.45, melt: "lava", scars: 10 },
  ice: { plates: 14, land: 0.72, floor: -1.7, plain: 0.6, rough: 0.7, belt: 2.4, trench: 1, rift: 2.2, volcanoes: 3, melt: "brine" },
  volcanic: { plates: 13, land: 0.68, floor: -2.7, plain: 0.7, rough: 1.4, belt: 4, trench: 1.5, rift: 2.6, volcanoes: 6, melt: "lava" },
  lunar: { plates: 5, land: 0.55, floor: -1.6, plain: 0.7, rough: 1.2, belt: 0.9, trench: 0.4, rift: 0.8, volcanoes: 0, melt: "lava", scars: 34 },
};
const SHARPNESS = 12;

function build(biome, seed) {
  const cfg = WORLDS[biome] || WORLDS.iron;
  const rng = random(seed ^ 0x51a7e5);
  const spin = () => unit([rng() - 0.5, rng() - 0.5, rng() - 0.5]);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const spread = (i, n) => {
    const y = 1 - ((i + 0.5) / n) * 2, r = Math.sqrt(1 - y * y);
    return [Math.cos(golden * i) * r, y, Math.sin(golden * i) * r];
  };
  const plates = Array.from({ length: cfg.plates }, (_, i) => {
    const at = spread(i, cfg.plates), off = spin();
    const pole = spin(), speed = 0.35 + rng() * 0.65;
    return {
      center: unit(at.map((v, k) => v + off[k] * 0.42)),
      omega: pole.map((v) => v * speed),
      land: 0, tone: rng(),
    };
  });
  // Hand out continents in a seeded order, so every seed has enough dry land.
  const order = plates.map((p) => [rng(), p]).sort((a, b) => a[0] - b[0]);
  order.forEach(([, p], i) => { p.land = i < Math.round(cfg.land * plates.length) ? 1 : 0; });

  const weights = new Float64Array(plates.length);
  /** Smooth plate motion at a unit direction. */
  function motion(n) {
    let top = -2;
    const d = plates.map((p) => { const v = dot(n, p.center); if (v > top) top = v; return v; });
    let total = 0;
    for (let i = 0; i < d.length; i += 1) { weights[i] = Math.exp((d[i] - top) * SHARPNESS); total += weights[i]; }
    let land = 0, tone = 0, cv = 0, cu = 0;
    const C = [0, 0, 0], V = [0, 0, 0];
    for (let i = 0; i < d.length; i += 1) {
      const w = weights[i] / total;
      if (w < 1e-4) continue;
      const p = plates[i], v = cross(p.omega, n);
      land += w * p.land; tone += w * p.tone;
      cv += w * dot(p.center, v);
      cu += w * dot(cross(p.center, v), n);
      for (let a = 0; a < 3; a += 1) { C[a] += w * p.center[a]; V[a] += w * v[a]; }
    }
    // div v = k (sum w c.v - C.V), from the exact gradient of the weights.
    return { land, tone, converge: clamp((dot(C, V) - cv) * 4.6, -1, 1), shear: clamp((cu - dot(cross(C, V), n)) * 4.6, -1, 1), velocity: V };
  }

  function warp(n) {
    const f = 3.1;
    return unit([
      n[0] + (noise(n[0] * f + 9, n[1] * f, n[2] * f, seed + 5) - 0.5) * 0.2,
      n[1] + (noise(n[0] * f, n[1] * f + 9, n[2] * f, seed + 6) - 0.5) * 0.2,
      n[2] + (noise(n[0] * f, n[1] * f, n[2] * f + 9, seed + 7) - 0.5) * 0.2,
    ]);
  }

  function relief(n) {
    const m = motion(warp(n));
    const wide = fbm(n, 2.6, seed);
    const land = smooth(0.24, 0.7, m.land + (wide - 0.5) * 0.75);
    let height = cfg.plain + (wide - 0.42) * cfg.rough * 2.6;
    if (cfg.terrace) {
      // Decks with steep but drivable edges.
      const s = (height + 2) / 0.8, whole = Math.floor(s);
      height += ((whole + smooth(0.32, 0.68, s - whole)) * 0.8 - 2 - height) * cfg.terrace;
    }
    height = cfg.floor + (height - cfg.floor) * land;
    const push = Math.max(0, m.converge), part = Math.max(0, -m.converge);
    if (push > 0.02) {
      const crest = 1 - Math.abs(fbm(n, 6.2, seed + 55) * 2 - 1);
      height += push * land * cfg.belt * (0.25 + 0.95 * crest * crest) - push * (1 - land) * cfg.trench;
    }
    // A rift is a sunken floor between raised shoulders. Under the sea the same
    // spreading builds a ridge.
    const floor = smooth(0.34, 0.72, part);
    height += land * (part * (1 - floor) * cfg.rift * 0.7 - floor * cfg.rift) + (1 - land) * part * 1.3;
    height += Math.abs(m.shear) * (noise(n[0] * 11, n[1] * 11, n[2] * 11, seed + 77) - 0.5) * cfg.rough * 0.8;
    return { height, land, rift: floor * (0.35 + 0.65 * land), belt: push * land, tone: m.tone, shear: m.shear, converge: m.converge };
  }

  // Old impacts. Seeded like everything else, so they need no network traffic.
  const scars = Array.from({ length: cfg.scars || 0 }, () => {
    const radiusM = 2.2 + rng() ** 2.4 * 9;
    return { dir: spin(), radiusM, depth: radiusM * 0.17, cos: Math.cos((radiusM * 1.5) / PLANET_RADIUS_M) };
  });

  const volcanoes = [];
  if (cfg.volcanoes) {
    const scale = cfg.shield || 1;
    const sites = Array.from({ length: 320 }, (_, i) => {
      const dir = spread(i, 320), g = relief(dir);
      return { dir, score: g.converge * 0.8 + (g.land > 0.5 ? 0.35 : 0) + rng() * 0.45 };
    }).sort((a, b) => b.score - a.score);
    for (const { dir } of sites) {
      if (volcanoes.length >= cfg.volcanoes) break;
      if (volcanoes.some((v) => dot(v.dir, dir) > 0.72)) continue;
      const radiusM = (7.5 + rng() * 3.5) * scale;
      volcanoes.push({
        id: `volcano-${volcanoes.length + 1}`, dir, radiusM, ventM: radiusM * 0.19,
        heightM: radiusM * (0.56 + rng() * 0.12) / scale, melt: cfg.melt,
        periodS: 58 + rng() * 60, phaseS: rng() * 100, cos: Math.cos(radiusM / PLANET_RADIUS_M),
      });
    }
  }

  function cone(v, t, ridges) {
    const vent = v.ventM / v.radiusM;
    const flank = (x) => (1 - x) ** 1.55;
    if (t >= vent) return v.heightM * flank(t) * (1 + (ridges - 0.5) * 0.35 * Math.min(1, (t - vent) * 6));
    const q = t / vent;
    return v.heightM * (flank(vent) - 0.3 * (1 - q * q) * (1 - q * q));
  }

  /** Ground height in meters over the mean radius, and what shaped it. */
  function sample(n) {
    const g = relief(n);
    for (const s of scars) {
      const c = dot(n, s.dir);
      if (c < s.cos) continue;
      const q = (Math.acos(Math.min(1, c)) * PLANET_RADIUS_M) / s.radiusM;
      g.height += q < 1 ? s.depth * (1.28 * q * q * q * q - 1) : s.depth * 0.28 * (1 - (q - 1) * 2) ** 2;
    }
    g.lava = 0;
    for (const v of volcanoes) {
      const c = dot(n, v.dir);
      if (c < v.cos) continue;
      const t = (Math.acos(Math.min(1, c)) * PLANET_RADIUS_M) / v.radiusM;
      const ridges = noise(n[0] * 26, n[1] * 26, n[2] * 26, seed + 91);
      // The cone stands on a level base, so it never inherits a cliff.
      const base = v.base ?? (v.base = Math.max(-0.4, relief(v.dir).height));
      const hold = smooth(1, 0.55, t);
      g.height = g.height + (base - g.height) * hold + cone(v, t, ridges);
      g.rift *= 1 - hold;
      g.lava = Math.max(g.lava, 1 - t);
    }
    return g;
  }

  return { biome, seed, config: cfg, plates, volcanoes, scars, motion, sample };
}

const worlds = new Map();
export function getTectonics(biome = "city", seed = 20261222) {
  const key = `${biome}:${seed}`;
  let world = worlds.get(key);
  if (!world) {
    if (worlds.size > 6) worlds.delete(worlds.keys().next().value);
    world = build(biome, seed >>> 0);
    worlds.set(key, world);
  }
  return world;
}
