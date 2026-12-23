import * as THREE from "three";
import { blackbodyColorSrgb, incandescenceFactor } from "@ulg-src/runtime/material/radiationClosure.js";

const WIDTH = 256;
export const PALETTE_MAX_K = 12000;

/** ULG's Planck color by temperature, in linear light with extra headroom. */
export function createThermalPalette() {
  const data = new Uint16Array(WIDTH * 4);
  const color = new THREE.Color();
  for (let i = 0; i < WIDTH; i += 1) {
    const tempK = (i / (WIDTH - 1)) * PALETTE_MAX_K;
    const glow = incandescenceFactor(tempK);
    const bb = blackbodyColorSrgb(Math.max(800, tempK));
    color.setRGB(bb.r, bb.g, bb.b, THREE.SRGBColorSpace);
    const power = glow * Math.min(7, 0.05 + (tempK / 2150) ** 3);
    data[i * 4] = THREE.DataUtils.toHalfFloat(color.r * power);
    data[i * 4 + 1] = THREE.DataUtils.toHalfFloat(color.g * power);
    data[i * 4 + 2] = THREE.DataUtils.toHalfFloat(color.b * power);
    data[i * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const texture = new THREE.DataTexture(data, WIDTH, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export const thermalGLSL = /* glsl */ `
  uniform sampler2D thermal;
  vec3 planck(float kelvin) {
    return texture2D(thermal, vec2(clamp(kelvin / ${PALETTE_MAX_K.toFixed(1)}, .002, .998), .5)).rgb;
  }
`;
