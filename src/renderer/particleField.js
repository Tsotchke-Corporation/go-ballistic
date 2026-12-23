import * as THREE from "three";
import { thermalGLSL } from "./thermalPalette.js";

export const PARTICLE = { FIRE: 0, SMOKE: 1, SPARK: 2 };

/**
 * Cosmetic smoke, dust, flame and sparks. A particle is written once and its
 * path is solved in the vertex shader, so thousands cost no CPU time per frame.
 * One premultiplied blend covers both glowing fire and occluding smoke.
 */
export function createParticleField({ capacity, thermal, gravityMS2 }) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.attributes.position);
  const lanes = {};
  for (const name of ["origin", "motion", "shape", "tint"]) {
    lanes[name] = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    lanes[name].setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, lanes[name]);
  }
  lanes.origin.array.fill(-1e4);
  geo.instanceCount = capacity;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      time: { value: 0 },
      gravity: { value: gravityMS2 },
      thermal: { value: thermal },
      sun: { value: new THREE.Vector3(0.53, 0.71, 0.46) },
    },
    // origin: xyz, birth. motion: xyz velocity, lifetime.
    // shape: start size, end size, kelvin, kind. tint: rgb, buoyancy.
    vertexShader: /* glsl */ `
      attribute vec4 origin, motion, shape, tint;
      uniform float time, gravity;
      varying vec2 vUv;
      varying vec4 vTint;
      varying float vAge, vKelvin, vKind, vSeed;
      varying vec3 vNormal2;
      void main() {
        float t = time - origin.w;
        vAge = t / motion.w;
        if (vAge < 0. || vAge >= 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
        vKind = shape.w;
        vSeed = fract(origin.w * 7.13 + motion.x * 3.7 + motion.y * 1.9);
        vec3 up = normalize(origin.xyz);
        float drag = vKind > 1.5 ? .7 : 2.1;
        vec3 travel = motion.xyz * (1. - exp(-drag * t)) / drag;
        vec3 p = origin.xyz + travel + up * (tint.w * t - (vKind > 1.5 ? .5 * gravity * t * t : 0.));
        float size = mix(shape.x, shape.y, 1. - (1. - vAge) * (1. - vAge));
        vec4 mv = viewMatrix * vec4(p, 1.);
        vec2 corner = position.xy;
        if (vKind > 1.5) {
          vec3 speed = motion.xyz * exp(-drag * t) - up * gravity * t;
          vec2 dir = (viewMatrix * vec4(speed, 0.)).xy;
          float len = length(dir);
          dir = len > .01 ? dir / len : vec2(0., 1.);
          corner = dir * corner.y * (1. + len * .32) + vec2(-dir.y, dir.x) * corner.x;
        } else {
          float a = vSeed * 6.283 + t * (vSeed - .5) * 1.6;
          corner = mat2(cos(a), sin(a), -sin(a), cos(a)) * corner;
        }
        mv.xy += corner * size;
        // Lift puffs off the crust so their quads do not cut into it.
        mv.z += size * .35;
        vUv = position.xy * 2.;
        vTint = tint;
        vKelvin = shape.z * (1. - vAge * .72);
        vNormal2 = up;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      ${thermalGLSL}
      uniform vec3 sun;
      varying vec2 vUv;
      varying vec4 vTint;
      varying float vAge, vKelvin, vKind, vSeed;
      varying vec3 vNormal2;
      void main() {
        float r = length(vUv);
        if (r > 1.) discard;
        float fade = 1. - smoothstep(.45, 1., vAge);
        if (vKind > 1.5) {
          gl_FragColor = vec4(planck(vKelvin) * pow(1. - r, 1.6) * fade * 1.7 + vTint.rgb * (1. - r) * fade * .5, 0.);
          return;
        }
        float lumps = sin(vUv.x * 5. + vSeed * 40.) * sin(vUv.y * 5.7 - vSeed * 23.) * .17;
        float body = smoothstep(1., .12, r + lumps * r);
        if (vKind < .5) {
          vec3 glow = planck(vKelvin) * body * body * fade;
          gl_FragColor = vec4(glow * .8, body * .18 * fade);
          return;
        }
        float light = .34 + .66 * max(0., dot(vNormal2, sun)) + .16 * (vUv.y - vUv.x);
        float alpha = body * fade * smoothstep(0., .08, vAge) * .46;
        gl_FragColor = vec4((vTint.rgb * light + planck(vKelvin) * .5 * (1. - vAge)) * alpha, alpha);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;

  let cursor = 0;
  let first = capacity;
  let last = -1;
  let time = 0;

  function emit({ pos, vel = [0, 0, 0], life = 1, size = 0.5, endSize = size, tempK = 0, kind = PARTICLE.SMOKE, color = [0.5, 0.5, 0.5], lift = 0, delay = 0 }) {
    const at = cursor * 4;
    lanes.origin.array.set([pos[0], pos[1], pos[2], time + delay], at);
    lanes.motion.array.set([vel[0], vel[1], vel[2], life], at);
    lanes.shape.array.set([size, endSize, tempK, kind], at);
    lanes.tint.array.set([color[0], color[1], color[2], lift], at);
    first = Math.min(first, cursor);
    last = Math.max(last, cursor);
    cursor = (cursor + 1) % capacity;
  }

  return {
    mesh,
    emit,
    update(now) {
      time = now;
      mat.uniforms.time.value = now;
      if (last < first) return;
      for (const lane of Object.values(lanes)) {
        lane.clearUpdateRanges();
        lane.addUpdateRange(first * 4, (last - first + 1) * 4);
        lane.needsUpdate = true;
      }
      first = capacity;
      last = -1;
    },
    clear() {
      lanes.origin.array.fill(-1e4);
      first = 0;
      last = capacity - 1;
    },
    dispose() {
      quad.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
