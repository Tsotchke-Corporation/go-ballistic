import * as THREE from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass";

const MAX_WAVES = 4;

/** Refraction at ULG shock fronts, then a light grade. Runs before tone mapping. */
export function createShockGradePass() {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      waves: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
      aspect: { value: 1 },
      hurt: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec4 waves[${MAX_WAVES}];
      uniform float aspect, hurt;
      varying vec2 vUv;
      void main() {
        vec2 shift = vec2(0.);
        for (int i = 0; i < ${MAX_WAVES}; i++) {
          vec4 w = waves[i];
          if (w.w <= 0.) continue;
          vec2 d = (vUv - w.xy) * vec2(aspect, 1.);
          float r = length(d);
          float x = (r - w.z) / (.012 + w.z * .16);
          shift -= d / max(r, 1e-4) * vec2(1. / aspect, 1.) * exp(-x * x) * w.w;
        }
        vec2 c = vUv - .5;
        float split = dot(shift, shift) > 0. ? .28 : 0.;
        vec3 col = vec3(
          texture2D(tDiffuse, vUv + shift * (1. + split)).r,
          texture2D(tDiffuse, vUv + shift).g,
          texture2D(tDiffuse, vUv + shift * (1. - split)).b);
        float edge = dot(c, c);
        col *= 1. - edge * .62;
        col = mix(vec3(dot(col, vec3(.2126, .7152, .0722))), col, 1.1);
        col += vec3(.75, .04, .03) * hurt * smoothstep(.12, .5, edge);
        gl_FragColor = vec4(max(col, 0.), 1.);
      }`,
  });
  const center = new THREE.Vector3();
  const side = new THREE.Vector3();
  return {
    pass,
    hit(amount) {
      pass.uniforms.hurt.value = Math.min(1, pass.uniforms.hurt.value + amount);
    },
    update(fronts, camera, dt) {
      const u = pass.uniforms;
      u.aspect.value = camera.aspect;
      u.hurt.value *= Math.exp(-3.4 * dt);
      const newest = fronts.slice(-MAX_WAVES);
      for (let i = 0; i < MAX_WAVES; i += 1) {
        const wave = u.waves.value[i];
        const front = newest[i];
        wave.w = 0;
        if (!front || front.isDirtAdd) continue;
        center.fromArray(front.pos);
        // Blasts beyond the horizon must not bend the near side of the planet.
        side.copy(camera.position).sub(center);
        if (side.dot(center) < 0) continue;
        side.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(front.radiusM * 1.15).add(center).project(camera);
        center.project(camera);
        if (center.z > 1) continue;
        const fade = 1 - front.ageS / front.maxAgeS;
        wave.set(
          center.x * 0.5 + 0.5,
          center.y * 0.5 + 0.5,
          Math.abs(side.x - center.x) * 0.5 * camera.aspect,
          0.03 * fade * Math.min(1, 0.35 + Math.log10(1 + front.peakShockGPa) * 0.4),
        );
      }
    },
  };
}
