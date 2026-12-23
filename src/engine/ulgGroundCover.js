/** What grows or stands on the ground. Pure functions of world and seed. */
import { fbm } from "./ulgTectonics.js";

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** `wetM` is the distance to fresh water in meters. */
export function sampleGroundCover(biome, seed, n, wetM = 99) {
  const s = (seed ^ 0x3c1d) >>> 0;
  const dry = smooth(1.6, 3.2, wetM);
  const bank = 1 - smooth(0.2, 3.4, wetM);
  const urban = biome === "city" ? smooth(0.5, 0.56, fbm(n, 2.1, s)) * dry : 0;
  const woods = smooth(0.47, 0.6, fbm(n, 4.3, s + 11)) * (1 - urban);
  return { urban, forest: Math.max(woods, bank * 0.35 * (1 - urban)), bank };
}
