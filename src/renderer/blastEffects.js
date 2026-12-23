import * as THREE from "three";
import { ULG_PHASE_CODES } from "@ulg-view/renderContract.js";
import { computeUlgThermalColorHex, MAX_MPM_PARTICLES } from "../engine/ulgMpmBlastEngine.js";
import { INCANDESCENCE_THRESHOLD_K } from "@ulg-src/runtime/material/radiationClosure.js";
import { thermalGLSL } from "./thermalPalette.js";
import { PARTICLE } from "./particleField.js";
import { SUN_DIRECTION } from "./orbitalMaterials.js";

const UP = new THREE.Vector3(0, 1, 0);

function createVolumeNoise(size = 40) {
  const data = new Uint8Array(size ** 3);
  let total = new Float32Array(size ** 3);
  let seed = 90210;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  let amp = 0.55;
  for (const cells of [5, 10, 20]) {
    const lattice = Float32Array.from({ length: cells ** 3 }, random);
    const at = (x, y, z) => lattice[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
    const step = cells / size;
    for (let z = 0; z < size; z += 1) for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const p = [x * step, y * step, z * step];
      const [i, j, k] = p.map(Math.floor);
      const [u, v, w] = p.map((c) => { const f = c - Math.floor(c); return f * f * (3 - 2 * f); });
      const mix = (a, b, t) => a + (b - a) * t;
      const plane = (q) => mix(mix(at(i, j, q), at(i + 1, j, q), u), mix(at(i, j + 1, q), at(i + 1, j + 1, q), u), v);
      total[(z * size + y) * size + x] += amp * mix(plane(k), plane(k + 1), w);
    }
    amp *= 0.5;
  }
  for (let i = 0; i < data.length; i += 1) data[i] = Math.min(255, (total[i] / 0.96) * 255);
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** Ray marched fire and smoke for one ULG plume. */
function createPlumeMaterial(noise, thermal, steps) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    defines: { STEPS: steps, ...(steps > 12 ? { SHADED: 1 } : {}) },
    uniforms: {
      noise3: { value: noise }, thermal: { value: thermal }, eye: { value: new THREE.Vector3() },
      planet: { value: new THREE.Vector4() }, sunLocal: { value: new THREE.Vector3() },
      radius: { value: 1 }, rise: { value: 0 }, kelvin: { value: 3000 }, age: { value: 0 },
      fade: { value: 1 }, mega: { value: 0 }, bound: { value: 1 }, soot: { value: new THREE.Color(0.2, 0.18, 0.17) },
    },
    vertexShader: "out vec3 local; uniform float bound, rise; void main(){ local = position * bound + vec3(0., rise * .5, 0.); gl_Position = projectionMatrix * modelViewMatrix * vec4(local, 1.); }",
    fragmentShader: /* glsl */ `
      precision highp sampler3D;
      ${thermalGLSL.replace(/texture2D/g, "texture")}
      uniform sampler3D noise3;
      uniform vec3 eye, sunLocal, soot;
      uniform vec4 planet;
      uniform float radius, rise, kelvin, age, fade, mega, bound;
      in vec3 local;
      out vec4 outColor;
      float shape(vec3 p) {
        float ring = length(p.xz);
        vec3 c = p - vec3(0., rise, 0.);
        if (mega < .5) return 1. - length(c * vec3(1., 1.12, 1.)) / radius;
        // Rolling cap with a hollow underside, a stem, and the base surge.
        vec2 tube = vec2(ring - radius * .52, c.y);
        float cap = max(1. - length(tube / vec2(radius * .50, radius * .46)), 1. - length(c / vec3(radius * .8, radius * .56, radius * .8)));
        float t = clamp(p.y / max(rise, .1), 0., 1.);
        float width = radius * mix(.46, .20, smoothstep(0., .4, t)) * mix(1., 1.4, smoothstep(.7, 1., t));
        float stem = (1. - ring / width) * step(p.y, rise) * step(-.8, p.y);
        float surge = 1. - length(vec2((ring - radius * (.75 + age * .22)) / (radius * .42), p.y / (radius * .26)));
        return max(cap, max(stem * .8, surge * .75 * smoothstep(5., .5, age)));
      }
      float density(vec3 p) {
        float s = shape(p);
        if (s < -.55) return 0.;
        // Thin out before the drawn volume ends, so smoke has no cut edge.
        float inside = smoothstep(1., .8, length(p - vec3(0., rise * .5, 0.)) / bound);
        vec3 q = p / radius;
        vec3 flow = vec3(0., -age * .34, 0.);
        float n = texture(noise3, q * .42 + flow * .5).r * .68 + texture(noise3, q * 1.15 + flow).r * .32;
        return clamp((s + (n - .52) * 1.75) * 2.6, 0., 1.) * inside;
      }
      void main() {
        vec3 dir = normalize(local - eye);
        vec3 mid = vec3(0., rise * .5, 0.);
        vec3 oc = eye - mid;
        float b = dot(oc, dir), h = b * b - dot(oc, oc) + bound * bound;
        if (h < 0.) discard;
        h = sqrt(h);
        float t0 = max(0., -b - h), t1 = -b + h;
        vec3 pc = eye - planet.xyz;
        float pb = dot(pc, dir), ph = pb * pb - dot(pc, pc) + planet.w * planet.w;
        if (ph > 0. && -pb - sqrt(ph) > 0.) t1 = min(t1, -pb - sqrt(ph));
        if (t1 <= t0) discard;
        float stride = (t1 - t0) / float(STEPS);
        float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        vec3 glow = vec3(0.);
        float clear = 1.;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = eye + dir * (t0 + stride * (float(i) + jitter));
          float d = density(p);
          if (d < .01) continue;
          float core = clamp(shape(p) * 1.5 + .18, 0., 1.);
          float heat = kelvin * mix(.38, 1.06, core * d);
          float lit = .5;
          #ifdef SHADED
            lit = 1. - .8 * density(p + sunLocal * radius * .3);
          #endif
          // Soot burns off where the gas is hot, so fire is not greyed by it.
          vec3 smoke = soot * (.12 + 1.15 * lit) * (1. - .85 * smoothstep(1100., 2000., heat));
          float a = 1. - exp(-d * stride * (5.2 / radius) * fade);
          glow += clear * a * (smoke + planck(heat) * .95);
          clear *= 1. - a;
          if (clear < .02) break;
        }
        outColor = vec4(glow, 1. - clear);
      }`,
  });
}

function createShockShellMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { color: { value: new THREE.Color() }, fade: { value: 1 } },
    vertexShader: `varying vec3 n, v; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.);
      n = normalize(normalMatrix * normal); v = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform vec3 color; uniform float fade; varying vec3 n, v; void main(){
      float rim = pow(1. - abs(dot(normalize(n), normalize(v))), 5.);
      gl_FragColor = vec4(color * (rim * 1.5 + .025) * fade, 1.); }`,
  });
}

function chunkGeometry() {
  const geo = new THREE.IcosahedronGeometry(0.36, 1);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i += 1) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 0.78 + 0.34 * Math.sin(x * 17.3 + y * 11.1) * Math.sin(z * 14.7 + x * 5.1) + (y > 0.12 ? -0.14 : 0.08);
    p.setXYZ(i, x * k * 1.18, y * k * 0.82, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Draws ULG blast state: MPM debris from the validated view frame, shock fronts
 * and buoyant plumes. It keeps no physics of its own.
 */
export function createBlastEffects({ scene, thermal, tier, particles }) {
  const noise = createVolumeNoise();
  const volumeGeo = new THREE.SphereGeometry(1, 20, 14);
  const shellGeo = new THREE.SphereGeometry(1, 40, 28);
  const plumeViews = new Map();
  const frontViews = new Map();
  const spare = [];

  const rockGeo = chunkGeometry();
  const rockMat = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.12, flatShading: true });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, MAX_MPM_PARTICLES);
  rocks.castShadow = true;
  const dropGeo = new THREE.IcosahedronGeometry(0.3, 1);
  const dropMat = new THREE.MeshBasicMaterial();
  const drops = new THREE.InstancedMesh(dropGeo, dropMat, MAX_MPM_PARTICLES);
  for (const mesh of [rocks, drops]) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
  }

  const pos = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  let puffClock = 0;

  function syncDebris(snapshot, slice, materials, density, dt) {
    if (!snapshot || !slice?.count) {
      rocks.count = drops.count = 0;
      return;
    }
    puffClock += dt;
    const puff = puffClock > 0.05;
    if (puff) puffClock = 0;
    const n = Math.ceil(Math.min(MAX_MPM_PARTICLES, slice.count) * density);
    let rockCount = 0;
    let dropCount = 0;
    for (let i = 0; i < n; i += 1) {
      const at = slice.offset + Math.floor((i * slice.count) / n);
      pos.fromArray(snapshot.positions, at * 3);
      vel.fromArray(snapshot.velocities, at * 3);
      const r = snapshot.radii[at];
      const kelvin = snapshot.temperatures[at];
      const phase = snapshot.phases[at];
      const row = materials[snapshot.materialIds[at]] || materials[0];
      if (phase === ULG_PHASE_CODES.GAS) {
        if (puff && i % 2 === 0) particles.emit({ pos: pos.toArray(), vel: vel.toArray(), life: 1.5, size: r * 1.6, endSize: r * 5, color: row.boilTempK > 600 ? [0.3, 0.27, 0.25] : [0.62, 0.7, 0.76], tempK: row.boilTempK > 600 ? kelvin : 0, lift: 0.8 });
        continue;
      }
      color.setHex(computeUlgThermalColorHex(kelvin, row, phase));
      if (phase === ULG_PHASE_CODES.SOLID) {
        const speed = vel.length();
        axis.set(Math.sin(at * 1.7), Math.cos(at * 2.3), Math.sin(at * 3.1)).normalize();
        quat.setFromAxisAngle(axis, at * 1.3 + (pos.x + pos.y + pos.z) * Math.min(1.4, speed * 0.2));
        scale.setScalar(r * (1.5 + (at % 5) * 0.32));
        rocks.setMatrixAt(rockCount, matrix.compose(pos, quat, scale));
        rocks.setColorAt(rockCount, color.multiplyScalar(kelvin > INCANDESCENCE_THRESHOLD_K ? 2.4 : 0.8));
        rockCount += 1;
        if (puff && at % 4 === 0 && speed > 3) {
          particles.emit({ pos: pos.toArray(), vel: [vel.x * 0.15, vel.y * 0.15, vel.z * 0.15], life: 0.9, size: r * 1.1, endSize: r * 4.6, color: [0.27, 0.24, 0.22], tempK: Math.min(1500, kelvin) });
        }
        continue;
      }
      // Molten drops stretch along their path and glow at their own heat.
      const speed = vel.length();
      quat.setFromUnitVectors(UP, speed > 0.2 ? vel.divideScalar(speed) : UP);
      const width = r * (phase === ULG_PHASE_CODES.PLASMA ? 1.25 : 1.05);
      scale.set(width, width * (1 + speed * 0.11), width);
      drops.setMatrixAt(dropCount, matrix.compose(pos, quat, scale));
      drops.setColorAt(dropCount, color.multiplyScalar(THREE.MathUtils.clamp((kelvin / 1700) ** 2, 0.5, 5)));
      dropCount += 1;
    }
    rocks.count = rockCount;
    drops.count = dropCount;
    for (const mesh of [rocks, drops]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }

  function releasePlume(view) {
    scene.remove(view);
    spare.push(view);
  }

  function syncPlumes(plumes, camera, dustColor) {
    const live = new Set();
    for (const plume of plumes) {
      if (plume.isDust) continue;
      live.add(plume.id);
      let view = plumeViews.get(plume.id);
      if (!view) {
        view = spare.pop() || new THREE.Mesh(volumeGeo, createPlumeMaterial(noise, thermal, tier.volumeSteps));
        view.frustumCulled = false;
        view.renderOrder = 5;
        view.position.fromArray(plume.pos);
        view.quaternion.setFromUnitVectors(UP, axis.fromArray(plume.normal));
        view.updateMatrixWorld(true);
        const u = view.material.uniforms;
        const groundR = view.position.length() - 0.55;
        pos.set(0, 0, 0);
        view.worldToLocal(pos);
        u.planet.value.set(pos.x, pos.y, pos.z, groundR);
        u.sunLocal.value.copy(SUN_DIRECTION).applyQuaternion(quat.copy(view.quaternion).invert());
        u.mega.value = plume.isMega ? 1 : 0;
        u.soot.value.copy(dustColor).multiplyScalar(0.5).lerp(color.setRGB(0.21, 0.19, 0.18), 0.55);
        plumeViews.set(plume.id, view);
        scene.add(view);
      }
      const u = view.material.uniforms;
      const x = plume.ageS / plume.maxAgeS;
      u.radius.value = plume.radiusM;
      u.rise.value = Math.max(plume.radiusM * 0.35, plume.riseM);
      u.kelvin.value = plume.tempK;
      u.age.value = plume.ageS;
      u.fade.value = 1 - THREE.MathUtils.smoothstep(x, 0.25, 0.95);
      u.bound.value = u.rise.value * 0.5 + plume.radiusM * (plume.isMega ? 2 : 1.45);
      u.eye.value.copy(camera.position);
      view.worldToLocal(u.eye.value);
      const inside = u.eye.value.distanceTo(pos.set(0, u.rise.value * 0.5, 0)) < u.bound.value + camera.near * 2;
      view.material.side = inside ? THREE.BackSide : THREE.FrontSide;
      view.material.depthTest = !inside;
    }
    for (const [id, view] of plumeViews) {
      if (live.has(id)) continue;
      releasePlume(view);
      plumeViews.delete(id);
    }
  }

  function syncFronts(fronts) {
    const live = new Set();
    for (const front of fronts) {
      if (front.isDirtAdd) continue;
      live.add(front.id);
      let view = frontViews.get(front.id);
      if (!view) {
        view = new THREE.Mesh(shellGeo, createShockShellMaterial());
        view.renderOrder = 4;
        view.position.fromArray(front.pos);
        scene.add(view);
        frontViews.set(front.id, view);
      }
      view.scale.setScalar(front.radiusM * 1.15);
      view.material.uniforms.color.value.setHex(front.colorHex);
      view.material.uniforms.fade.value = (1 - front.ageS / front.maxAgeS) ** 1.6;
    }
    for (const [id, view] of frontViews) {
      if (live.has(id)) continue;
      scene.remove(view);
      view.material.dispose();
      frontViews.delete(id);
    }
  }

  /** Dust skirt, sparks and lingering smoke thrown by one impact. */
  function burst({ position, normal, crater, groundColor, wet = false }) {
    const n = new THREE.Vector3(...normal);
    const t1 = new THREE.Vector3().crossVectors(n, Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP).normalize();
    const t2 = new THREE.Vector3().crossVectors(n, t1);
    const size = Math.max(1.4, crater?.radiusM || 3);
    const isDirt = Boolean(crater?.isDirtAdd);
    const amount = Math.round(THREE.MathUtils.clamp(size * 7, 14, 90) * (tier.particles / 3000));
    const ring = (angle, r, up) => new THREE.Vector3().addScaledVector(t1, Math.cos(angle) * r).addScaledVector(t2, Math.sin(angle) * r).addScaledVector(n, up);
    const base = new THREE.Vector3(...position);
    const dust = wet ? [0.72, 0.84, 0.92] : ["r", "g", "b"].map((k, i) => (groundColor[k] * 0.35 + (groundColor.r + groundColor.g + groundColor.b) / 3 * 0.65) * 0.55 + 0.14 - i * 0.012);
    for (let i = 0; i < amount; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const speed = size * (1.1 + Math.random() * 1.9);
      particles.emit({
        pos: ring(a, size * 0.35, 0.3).add(base).toArray(),
        vel: ring(a, speed, speed * (wet ? 1.1 : 0.22) * Math.random()).toArray(),
        life: 1.2 + Math.random() * 1.7, size: 0.5 + size * 0.08, endSize: size * (0.5 + Math.random() * 0.45),
        color: dust, lift: 0.3,
      });
    }
    if (isDirt) return;
    // Burning gas rolls outward and up, then darkens into the smoke below.
    for (let i = 0; i < amount * (wet ? 0.3 : 1); i += 1) {
      const a = Math.random() * 6.283, out = Math.random(), speed = size * (0.5 + Math.random() * 1.5);
      particles.emit({
        pos: ring(a, size * 0.3 * out, 0.4 + Math.random() * size * 0.25).add(base).toArray(),
        vel: ring(a, speed * out, speed * (1.15 - out * 0.7)).toArray(),
        life: 0.55 + Math.random() * 0.9, size: size * 0.22, endSize: size * (0.5 + Math.random() * 0.45),
        tempK: 1900 + Math.random() * 1300, kind: PARTICLE.FIRE, lift: 1.4 + Math.random() * 1.5,
      });
    }
    for (let i = 0; i < amount * 1.5; i += 1) {
      const speed = 6 + Math.random() * 7 * Math.sqrt(size);
      particles.emit({
        pos: ring(0, 0, 0.5).add(base).toArray(),
        vel: ring(Math.random() * 6.283, speed * Math.random(), speed * (0.35 + Math.random() * 0.65)).toArray(),
        life: 0.5 + Math.random() * 1.3, size: 0.12 + Math.random() * 0.13, endSize: 0.03,
        tempK: 2300 + Math.random() * 2200, kind: PARTICLE.SPARK, color: [0.4, 0.16, 0.03],
      });
    }
    for (let i = 0; i < amount * 0.35; i += 1) {
      particles.emit({
        pos: ring(Math.random() * 6.283, size * 0.4 * Math.random(), 0.2).add(base).toArray(),
        life: 2.4 + Math.random() * 2.4, size: 0.5, endSize: size * 0.7, delay: 0.5 + Math.random() * 2.6,
        color: [0.10, 0.095, 0.09], lift: 1.1 + Math.random(), tempK: 950,
      });
    }
  }

  function clear() {
    rocks.count = drops.count = 0;
    for (const view of plumeViews.values()) releasePlume(view);
    plumeViews.clear();
    for (const view of frontViews.values()) { scene.remove(view); view.material.dispose(); }
    frontViews.clear();
  }

  return {
    syncDebris, syncPlumes, syncFronts, burst, clear,
    dispose() {
      clear();
      for (const view of spare) view.material.dispose();
      rocks.dispose();
      drops.dispose();
      for (const item of [noise, volumeGeo, shellGeo, rockGeo, rockMat, dropGeo, dropMat]) item.dispose();
    },
  };
}
