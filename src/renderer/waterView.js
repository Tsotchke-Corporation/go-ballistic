import * as THREE from "three";
import { PLANET_RADIUS_M } from "../engine/ulgTectonics.js";
import { waterSphere } from "../engine/ulgHydrology.js";
import { noiseGLSL, waveGLSL } from "./orbitalMaterials.js";
import { thermalGLSL } from "./thermalPalette.js";

const CAPACITY = 16000;

/** Triangles touching each vertex. */
let rings = null;
function vertexTriangles() {
  if (rings) return rings;
  const { index, count } = waterSphere();
  const start = new Uint32Array(count + 1);
  for (const v of index) start[v + 1] += 1;
  for (let i = 0; i < count; i += 1) start[i + 1] += start[i];
  const at = start.slice(), list = new Uint32Array(index.length);
  for (let t = 0; t < index.length; t += 1) list[at[index[t]]++] = Math.floor(t / 3);
  return (rings = { start, list });
}

/**
 * Draws the running water. Only wet cells and their rim become triangles. The
 * rim is tucked under the bank, so the ground itself cuts the shoreline.
 */
export function createWaterView({ sim, shared }) {
  const { index, directions, neighbors, count } = waterSphere();
  const { start, list } = vertexTriangles();
  const position = new THREE.BufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const flow = new THREE.BufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const faces = new THREE.BufferAttribute(new Uint16Array(CAPACITY * 7), 1).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", position);
  geometry.setAttribute("flow", flow);
  geometry.setIndex(faces);
  geometry.setDrawRange(0, 0);
  const lava = sim.kind === "lava";
  const tint = new THREE.Color(sim.kind === "brine" ? 0x5fb9c9 : 0x1d5f78);
  const material = new THREE.ShaderMaterial({
    transparent: !lava,
    defines: lava ? { LAVA: 1 } : {},
    uniforms: { ...shared, tint: { value: tint } },
    vertexShader: `attribute vec4 flow; varying vec3 p; varying vec4 vFlow;
      void main(){ p = position; vFlow = flow; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sun, tint, air; uniform float time;
      varying vec3 p; varying vec4 vFlow;
      ${noiseGLSL}
      ${thermalGLSL}
      ${waveGLSL}
      // Two layers of ripples carried by the current, faded in and out in turn.
      float ripple(vec3 q, vec3 v, float scale) {
        float a = fract(time * .55), b = fract(time * .55 + .5);
        float one = cloud((q - v * a * 1.8) * scale), two = cloud((q - v * b * 1.8) * scale + 13.7);
        return mix(one, two, abs(a * 2. - 1.));
      }
      void main() {
        float deep = vFlow.w;
        if (deep < .006) discard;
        vec3 up = normalize(p), eye = normalize(cameraPosition - p);
        vec3 v = vFlow.xyz; float speed = length(v);
        v *= min(1., 1.6 / max(speed, .01));
        vec4 front = shock(p);
        #ifdef LAVA
          float skin = ripple(p, v, 1.5);
          float seam = 1. - smoothstep(0., .12, abs(skin - .5));
          float hot = clamp(seam + smoothstep(.55, .72, skin) * .8 + smoothstep(.2, 1.4, speed) * .6 + front.x, 0., 1.4);
          gl_FragColor = vec4(planck(980. + hot * 1150.) * (hot + .22) + vec3(.022, .014, .012), 1.);
        #else
          vec3 side = normalize(cross(up, vec3(.13, 1., .07))), across = cross(up, side);
          float h = ripple(p, v, 2.6);
          float hx = ripple(p + side * .06, v, 2.6) - h, hy = ripple(p + across * .06, v, 2.6) - h;
          float chop = .8 + min(speed, 2.) * .9;
          vec3 n = normalize(up - (side * hx + across * hy) * chop * 3.2 - front.yzw);
          float day = .28 + .72 * smoothstep(-.35, .75, dot(up, sun));
          vec3 body = mix(tint * 1.5 + vec3(.0, .05, .04), tint * .45, smoothstep(.1, 1.3, deep)) * day;
          float fresnel = .03 + .97 * pow(1. - max(dot(n, eye), 0.), 5.);
          vec3 c = mix(body, (air * .45 + vec3(.05, .08, .12)) * day, fresnel);
          float spec = max(dot(n, normalize(eye + sun)), 0.);
          c += vec3(1., .9, .72) * (pow(spec, 380.) * 4. + pow(spec, 44.) * .14) * day;
          // White water where the current runs fast or thin.
          float churn = ripple(p, v, 5.5);
          float foam = smoothstep(.5, .72, churn + smoothstep(.7, 2.6, speed) * .34) * smoothstep(.45, 1.6, speed)
            + smoothstep(.10, .03, deep) * .25 * smoothstep(.4, .6, churn);
          c = mix(c, vec3(.74, .82, .86) * day, clamp(foam, 0., .85));
          float a = smoothstep(.006, .10, deep) * mix(.62, .95, smoothstep(.1, .9, deep));
          gl_FragColor = vec4(c, clamp(a + fresnel * .4 + foam * .4, 0., 1.));
        #endif
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.raycast = () => {};

  const slot = new Int32Array(count).fill(-1);
  const drawn = new Int32Array(index.length / 3).fill(-1);
  let used = [];
  let pass = 0;

  function update() {
    const { ground, depth, pipes } = sim;
    for (const i of used) slot[i] = -1;
    used = [];
    pass += 1;
    let tris = 0;
    const take = (i) => { if (slot[i] < 0) { slot[i] = used.length; used.push(i); } return slot[i]; };
    for (const i of sim.getWet()) {
      if (depth[i] < 0.012) continue;
      for (let k = start[i]; k < start[i + 1]; k += 1) {
        const t = list[k];
        if (drawn[t] === pass) continue;
        if (used.length > CAPACITY - 3 || tris * 3 + 3 > faces.array.length) break;
        drawn[t] = pass;
        for (let c = 0; c < 3; c += 1) faces.array[tris * 3 + c] = take(index[t * 3 + c]);
        tris += 1;
      }
    }
    used.forEach((i, s) => {
      const d = depth[i];
      const wet = d >= 0.012;
      let level = ground[i] + d;
      const v = [0, 0, 0];
      let sum = 0, near = 0;
      for (let k = 0; k < 4; k += 1) {
        const j = neighbors[i * 4 + k];
        if (j < 0) continue;
        if (depth[j] >= 0.012) { sum += ground[j] + depth[j]; near += 1; }
        const q = pipes[i * 4 + k];
        if (q > 0) for (let a = 0; a < 3; a += 1) v[a] += (directions[j * 3 + a] - directions[i * 3 + a]) * q;
      }
      if (!wet) level = Math.min(near ? sum / near : ground[i], ground[i] - 0.04);
      const r = PLANET_RADIUS_M + level + (wet ? 0.03 : 0);
      const toSpeed = wet ? PLANET_RADIUS_M / (sim.cellM * sim.cellM * Math.max(0.06, d)) : 0;
      for (let a = 0; a < 3; a += 1) {
        position.array[s * 3 + a] = directions[i * 3 + a] * r;
        flow.array[s * 4 + a] = v[a] * toSpeed;
      }
      flow.array[s * 4 + 3] = wet ? d : 0;
    });
    geometry.setDrawRange(0, tris * 3);
    for (const [attribute, size] of [[position, used.length * 3], [flow, used.length * 4], [faces, tris * 3]]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, size);
      attribute.needsUpdate = true;
    }
  }

  return { mesh, update, dispose() { geometry.dispose(); material.dispose(); } };
}
