import * as THREE from "three";
import { box, createKit, drum } from "./modelKit.js";

const FORWARD = new THREE.Vector3(0, 0, 1);
const along = [Math.PI / 2, 0, 0];

function munitionShape(weapon, isSub) {
  if (weapon.behavior === "roller") return "roller";
  if (weapon.behavior === "dirt-add") return "dirt";
  if (weapon.behavior === "digger") return "drill";
  if (weapon.behavior === "napalm" || weapon.behavior === "funky") return "canister";
  return /nuke|deaths/.test(weapon.id) && !isSub ? "bomb" : "missile";
}

/** Shell body plus a camera-facing exhaust ribbon that follows the ULG trail. */
export function createMunitionVisual(weapon, projectile) {
  const body = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.32, metalness: 0.75 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23282f, roughness: 0.6, metalness: 0.6 });
  const mark = new THREE.MeshStandardMaterial({ color: projectile.colorHex, emissive: projectile.colorHex, emissiveIntensity: 1.4, roughness: 0.4 });
  const flame = new THREE.MeshBasicMaterial({ color: new THREE.Color(projectile.trailColorHex).lerp(new THREE.Color(0xffd9a0), 0.5).multiplyScalar(3.6) });
  const kit = createKit();
  const shape = munitionShape(weapon, projectile.isSubmunition);
  if (shape === "missile") {
    kit.add(body, drum(0.16, 0.16, 0.95, 12), [0, 0, 0], along).add(mark, new THREE.ConeGeometry(0.16, 0.42, 12), [0, 0, 0.68], along);
    kit.add(dark, drum(0.13, 0.17, 0.16, 12), [0, 0, -0.54], along).add(mark, drum(0.166, 0.166, 0.09, 12), [0, 0, 0.26], along);
    for (let i = 0; i < 4; i += 1) { const a = (i * Math.PI) / 2; kit.add(dark, box(0.3, 0.025, 0.32), [Math.cos(a) * 0.23, Math.sin(a) * 0.23, -0.42], [0, 0, a]); }
  } else if (shape === "bomb") {
    kit.add(body, new THREE.SphereGeometry(0.42, 18, 14), [0, 0, 0.1], [0, 0, 0], [1, 1, 1.5]).add(mark, drum(0.43, 0.43, 0.12, 18), [0, 0, 0.1], along);
    kit.add(dark, drum(0.13, 0.28, 0.5, 12), [0, 0, -0.62], [-Math.PI / 2, 0, 0]).add(dark, new THREE.TorusGeometry(0.34, 0.035, 6, 18), [0, 0, -0.84]);
    for (let i = 0; i < 4; i += 1) { const a = (i * Math.PI) / 2; kit.add(body, box(0.34, 0.03, 0.34), [Math.cos(a) * 0.2, Math.sin(a) * 0.2, -0.78], [0, 0, a]); }
  } else if (shape === "roller") {
    kit.add(dark, new THREE.IcosahedronGeometry(0.46, 2)).add(mark, new THREE.TorusGeometry(0.47, 0.05, 8, 26));
    for (const v of new THREE.IcosahedronGeometry(1).toNonIndexed().attributes.position.array.reduce((m, _, i, a) => (i % 3 || m.set([a[i], a[i + 1], a[i + 2]].map((n) => n.toFixed(2)).join(), [a[i], a[i + 1], a[i + 2]]), m), new Map()).values()) {
      const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...v)));
      kit.add(body, new THREE.ConeGeometry(0.08, 0.24, 7), v.map((n) => n * 0.52), [e.x, e.y, e.z]);
    }
  } else if (shape === "drill") {
    kit.add(body, drum(0.2, 0.2, 0.6, 12), [0, 0, -0.2], along).add(dark, new THREE.ConeGeometry(0.27, 0.7, 14), [0, 0, 0.42], along);
    for (let i = 0; i < 4; i += 1) kit.add(mark, new THREE.TorusGeometry(0.25 - i * 0.055, 0.03, 5, 16), [0, 0, 0.18 + i * 0.15]);
  } else if (shape === "canister") {
    kit.add(body, drum(0.27, 0.27, 0.6, 14), [0, 0, 0], along);
    for (const z of [-1, 1]) kit.add(mark, new THREE.SphereGeometry(0.27, 14, 8), [0, 0, z * 0.3]).add(dark, new THREE.TorusGeometry(0.28, 0.03, 5, 16), [0, 0, z * 0.14]);
  } else {
    kit.add(new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 1, flatShading: true }), new THREE.IcosahedronGeometry(0.55, 1), [0, 0, 0], [0, 0, 0], [1, 0.86, 1.1]);
  }
  if (["missile", "bomb", "drill"].includes(shape)) kit.add(flame, new THREE.ConeGeometry(0.11, 0.7, 10), [0, 0, shape === "bomb" ? -1.2 : -0.95], [-Math.PI / 2, 0, 0]);
  const { group } = kit.build();
  group.scale.setScalar(projectile.isSubmunition ? 0.85 : 1.3);

  const max = 42;
  const ribbon = new THREE.BufferGeometry();
  const verts = new Float32Array(max * 6);
  const fades = new Float32Array(max * 2);
  const index = [];
  for (let i = 0; i < max - 1; i += 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  ribbon.setIndex(index);
  ribbon.setAttribute("position", new THREE.BufferAttribute(verts, 3).setUsage(THREE.DynamicDrawUsage));
  ribbon.setAttribute("fade", new THREE.BufferAttribute(fades, 1).setUsage(THREE.DynamicDrawUsage));
  const ribbonMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { color: { value: new THREE.Color(projectile.trailColorHex) } },
    vertexShader: "attribute float fade; varying float f; void main(){ f = fade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
    fragmentShader: "uniform vec3 color; varying float f; void main(){ gl_FragColor = vec4(mix(color, vec3(1., .85, .6), f * f * f) * f * f * 1.5, 1.); }",
  });
  const trail = new THREE.Mesh(ribbon, ribbonMat);
  trail.frustumCulled = false;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), side = new THREE.Vector3();

  return {
    group,
    trail,
    shape,
    update(p, camera, timeSec) {
      group.position.fromArray(p.pos);
      a.fromArray(p.vel);
      if (p.rolling) {
        side.crossVectors(b.fromArray(p.pos).normalize(), a).normalize();
        group.rotateOnWorldAxis(side, a.length() * 0.035);
      } else if (a.lengthSq() > 0.01) {
        group.quaternion.setFromUnitVectors(FORWARD, a.normalize());
        if (shape !== "dirt") group.rotateZ(timeSec * (shape === "drill" ? 18 : 3));
      }
      const n = Math.min(max, p.trail.length);
      for (let i = 0; i < n; i += 1) {
        const here = i === n - 1 ? p.pos : p.trail[i];
        a.fromArray(here);
        b.fromArray(p.trail[Math.max(0, i - 1)]).sub(a);
        if (i === 0 && n > 1) b.fromArray(p.trail[1]).sub(a).negate();
        side.copy(camera.position).sub(a).cross(b).normalize();
        const age = (i + 1) / n;
        const w = (0.05 + (1 - age) * 0.24) * (p.isSubmunition ? 0.7 : 1);
        a.addScaledVector(side, w).toArray(verts, i * 6);
        a.addScaledVector(side, -2 * w).toArray(verts, i * 6 + 3);
        fades[i * 2] = fades[i * 2 + 1] = age;
      }
      ribbon.setDrawRange(0, Math.max(0, n - 1) * 6);
      ribbon.attributes.position.needsUpdate = true;
      ribbon.attributes.fade.needsUpdate = true;
    },
    dispose() {
      group.traverse((node) => { node.geometry?.dispose(); node.material?.dispose(); });
      for (const mat of [body, dark, mark, flame, ribbonMat]) mat.dispose();
      ribbon.dispose();
    },
  };
}

/** Enemy relay: a caged core inside two counter-rotating rings. */
export function createTargetVisual() {
  const steel = new THREE.MeshStandardMaterial({ color: 0x59626e, roughness: 0.35, metalness: 0.85 });
  const core = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.24, 0.32) });
  const red = new THREE.MeshStandardMaterial({ color: 0xd22138, roughness: 0.4, metalness: 0.5 });
  const kit = createKit();
  kit.add(core, new THREE.IcosahedronGeometry(0.42, 1)).add(steel, drum(0.34, 0.6, 0.4, 8), [0, -0.98, 0]).add(steel, drum(0.12, 0.2, 0.42, 8), [0, -0.62, 0]);
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2 + 0.4;
    kit.add(red, box(0.13, 1.25, 0.2), [Math.sin(a) * 0.64, -0.18, Math.cos(a) * 0.64], [0, a, 0]).add(steel, box(0.16, 0.13, 0.7), [Math.sin(a) * 0.45, -0.86, Math.cos(a) * 0.45], [0, a, 0]);
  }
  const { group } = kit.build();
  const rings = [0.86, 1.06].map((r, i) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, 0.045, 8, 40), i ? core : steel);
    group.add(mesh);
    return mesh;
  });
  return {
    group,
    update(t) {
      rings[0].rotation.set(t * 1.1, t * 0.7, 0);
      rings[1].rotation.set(Math.PI / 2 + Math.sin(t * 0.9) * 0.3, t * -0.8, 0);
    },
    dispose() {
      group.traverse((node) => node.geometry?.dispose());
      for (const mat of [steel, core, red]) mat.dispose();
    },
  };
}

export function createFuelPodVisual() {
  const shell = new THREE.MeshStandardMaterial({ color: 0x1f7a58, roughness: 0.38, metalness: 0.6 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.45, metalness: 0.85 });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 2.6, 1.3) });
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: "varying float y; void main(){ y = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: "varying float y; void main(){ gl_FragColor = vec4(vec3(.1, 1., .55) * pow(1. - y, 2.) * .34, 1.); }",
  });
  const kit = createKit();
  kit.add(shell, drum(0.4, 0.4, 0.95, 18)).add(glow, drum(0.415, 0.415, 0.07, 18), [0, 0, 0]);
  for (const s of [-1, 1]) kit.add(metal, drum(0.45, 0.45, 0.14, 18), [0, s * 0.46, 0]).add(metal, drum(0.43, 0.43, 0.05, 18), [0, s * 0.2, 0]);
  kit.add(metal, new THREE.TorusGeometry(0.16, 0.035, 6, 14), [0, 0.62, 0]);
  for (let i = 0; i < 3; i += 1) { const a = i * 2.094; kit.add(metal, box(0.09, 1.05, 0.1), [Math.sin(a) * 0.43, 0, Math.cos(a) * 0.43], [0, a, 0]); }
  const { group } = kit.build();
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.42, 4.2, 18, 1, true), beamMat);
  beam.position.y = 2.2;
  beam.raycast = () => {};
  group.add(beam);
  return {
    group,
    dispose() {
      group.traverse((node) => node.geometry?.dispose());
      for (const mat of [shell, metal, glow, beamMat]) mat.dispose();
    },
  };
}

/** White-hot core inside a turbulent plasma sheath, with rings along the path. */
export function createLaserVisual(beam) {
  const start = new THREE.Vector3(...beam.start);
  const end = new THREE.Vector3(...beam.end);
  const length = Math.max(0.5, start.distanceTo(end));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { color: { value: new THREE.Color(beam.colorHex) }, age: { value: 0 }, fade: { value: 1 }, len: { value: length } },
    vertexShader: `varying vec3 n, v; varying float y; void main(){ y = uv.y; vec4 p = modelViewMatrix * vec4(position, 1.);
      n = normalize(normalMatrix * normal); v = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform vec3 color; uniform float age, fade, len; varying vec3 n, v; varying float y; void main(){
      float f = abs(dot(normalize(n), normalize(v))); float s = y * len;
      float wave = .7 + .3 * sin(s * 2.4 - age * 60.) * sin(s * .9 + age * 23.);
      float ring = smoothstep(.93, 1., sin(s * 1.7 - age * 16.));
      gl_FragColor = vec4((color * pow(f, 1.8) * wave * 1.4 + vec3(4.) * pow(f, 14.) + color * ring * 1.6) * fade, 1.); }`,
  });
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, length, 20, 1, true), mat);
  mesh.position.copy(start).lerp(end, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize());
  return {
    mesh,
    update(b) {
      const x = Math.min(1, b.ageS / b.maxAgeS);
      mat.uniforms.age.value = b.ageS;
      mat.uniforms.fade.value = (1 - x) ** 1.4;
      mesh.scale.set(1 + x * 0.7, 1, 1 + x * 0.7);
    },
    dispose() { mesh.geometry.dispose(); mat.dispose(); },
  };
}
