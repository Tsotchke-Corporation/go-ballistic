/**
 * Graphics tiers. Hardware is guessed once, then pixel density follows the
 * measured frame time so a slow device loses sharpness before smoothness.
 */

const TIERS = {
  low: { name: "low", faceSegments: 48, shadowMap: 512, density: 0.7, minimumRatio: 0.45, maxPixelRatio: 1, samples: 0, blastDetail: 1, volumeSteps: 9, particles: 1200, bump: false, clouds: false, sky: 512 },
  medium: { name: "medium", density: 1, minimumRatio: 0.6, faceSegments: 88, shadowMap: 2048, maxPixelRatio: 1.5, samples: 2, blastDetail: 1.7, volumeSteps: 18, particles: 3000, bump: true, clouds: true, sky: 768 },
  high: { name: "high", density: 1, minimumRatio: 0.6, faceSegments: 128, shadowMap: 4096, maxPixelRatio: 2, samples: 4, blastDetail: 3, volumeSteps: 30, particles: 6000, bump: true, clouds: true, sky: 1024 },
};

export function chooseGraphicsTier({ rendererName = "", coarsePointer = false, override = "" } = {}) {
  if (TIERS[override]) return TIERS[override];
  if (/swiftshader|llvmpipe|software|basic render/i.test(rendererName)) return TIERS.low;
  return coarsePointer ? TIERS.medium : TIERS.high;
}

export function detectGraphicsTier(renderer) {
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return chooseGraphicsTier({
    rendererName: String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    coarsePointer: Boolean(globalThis.matchMedia?.("(pointer: coarse)").matches),
    override: new URLSearchParams(globalThis.location?.search || "").get("gfx") || "",
  });
}

export function createResolutionGovernor({ initial, minimum = 0.6, apply }) {
  let ratio = initial;
  let total = 0;
  let frames = 0;
  return {
    get ratio() { return ratio; },
    sample(dtS) {
      // Time spent in a hidden tab says nothing. Truly slow frames count.
      if (dtS > 0.7) return;
      total += dtS;
      frames += 1;
      if (total < 1.5) return;
      const mean = total / frames;
      total = 0;
      frames = 0;
      if (mean > 1 / 42 && ratio > minimum) ratio = Math.max(minimum, ratio * (mean > 1 / 15 ? 0.6 : 0.82));
      else if (mean < 1 / 57 && ratio < initial) ratio = Math.min(initial, ratio * 1.08);
      else return;
      apply(ratio);
    },
  };
}
