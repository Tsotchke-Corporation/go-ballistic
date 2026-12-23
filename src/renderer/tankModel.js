import * as THREE from "three";
import { box, createKit, drum, profile } from "./modelKit.js";
import { TANK_PARTS } from "../engine/ulgTankMechanics.js";
import { createGrime } from "./grimeView.js";
import { createNameplateSprite, createSpeechBubbleSprite } from "./proceduralVisuals.js";

const LINKS = 34;
const TRACK = { half: 0.86, radius: 0.33, y: -0.79 };

/** Point and slope on the stadium-shaped track path, for `s` in 0..1. */
function trackPoint(s) {
  const { half, radius, y } = TRACK;
  const arc = Math.PI * radius;
  const total = 4 * half + 2 * arc;
  let d = (((s % 1) + 1) % 1) * total;
  if (d < 2 * half) return [-half + d, y - radius, 0];
  d -= 2 * half;
  if (d < arc) {
    const a = d / radius;
    return [half + Math.sin(a) * radius, y - Math.cos(a) * radius, -a];
  }
  d -= arc;
  if (d < 2 * half) return [half - d, y + radius, Math.PI];
  const a = (d - 2 * half) / radius;
  return [-half - Math.sin(a) * radius, y + Math.cos(a) * radius, Math.PI - a];
}

function createShieldMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { color: { value: new THREE.Color(0x00e5ff) }, time: { value: 0 }, hit: { value: 0 } },
    vertexShader: `varying vec3 n, v, p; void main(){ p = normalize(position); vec4 q = modelViewMatrix * vec4(position, 1.);
      n = normalize(normalMatrix * normal); v = normalize(-q.xyz); gl_Position = projectionMatrix * q; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color; uniform float time, hit; varying vec3 n, v, p;
      float hex(vec2 u) {
        vec2 r = vec2(1., 1.732), a = mod(u, r) - r * .5, b = mod(u - r * .5, r) - r * .5;
        vec2 g = abs(dot(a, a) < dot(b, b) ? a : b);
        return smoothstep(.40, .5, max(dot(g, normalize(r)), g.x));
      }
      void main() {
        float rim = pow(1. - abs(dot(normalize(n), normalize(v))), 2.6);
        vec2 u = vec2(atan(p.z, p.x) * 3.5, asin(clamp(p.y, -1., 1.)) * 4.);
        float cell = hex(u * 1.6);
        float band = smoothstep(.90, 1., sin(p.y * 5. - time * 2.4));
        float a = rim * .75 + cell * (.10 + rim * .5 + band * .5 + hit) + hit * .28 + .02;
        gl_FragColor = vec4(color * a * 1.25, 1.);
      }`,
  });
}

/**
 * Artillery tank. The origin sits 1.15 m above the ground, +Z is forward, and
 * the turret yaws while the gun pitches, matching the ULG launch direction.
 */
export function createArticulatedTankVisual(colorHex = "#00ff88", callsign = "", showLabel = true) {
  const group = new THREE.Group();
  const team = new THREE.Color(colorHex);
  const paint = new THREE.MeshStandardMaterial({ color: team.clone().multiplyScalar(0.62), roughness: 0.42, metalness: 0.35, envMapIntensity: 0.9 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x39424d, roughness: 0.42, metalness: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.7, metalness: 0.5 });
  const pale = new THREE.MeshStandardMaterial({ color: 0xd5d3c6, roughness: 0.55, metalness: 0.2 });
  const glow = new THREE.MeshBasicMaterial({ color: team.clone().multiplyScalar(2.2) });
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 3.1, 2.4) });
  const tail = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.12, 0.06) });
  const materials = [paint, steel, dark, pale, glow, lamp, tail];

  const scorched = new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.92, metalness: 0.45 });
  materials.push(scorched);
  const hull = createKit();
  // Lower tub, sloped glacis and overhanging upper hull.
  hull.add(dark, profile([[-1.02, -0.86], [0.82, -0.86], [1.14, -0.52], [-1.1, -0.52]], 1.02));
  hull.add(paint, profile([[-1.24, -0.52], [1.2, -0.52], [1.3, -0.4], [0.62, -0.02], [-1.12, 0.02], [-1.28, -0.2]], 1.42, 0.05));
  hull.add(paint, box(0.44, 0.07, 2.42), [-0.86, -0.38, 0]).add(paint, box(0.44, 0.07, 2.42), [0.86, -0.38, 0]);
  hull.add(steel, box(0.9, 0.05, 0.5), [0, 0.01, -0.82]);
  for (let i = 0; i < 6; i += 1) hull.add(dark, box(0.82, 0.03, 0.035), [0, 0.045, -1.02 + i * 0.08]);
  hull.add(pale, box(0.9, 0.06, 0.13), [0, -0.16, 0.94], [0.52, 0, 0]);
  for (const side of [-1, 1]) {
    const x = side * 0.86;
    // Skirts leave the lower wheels visible.
    for (let i = 0; i < 4; i += 1) hull.add(i === 1 ? pale : paint, box(0.05, 0.24, 0.52), [side * 1.09, -0.5, -0.84 + i * 0.56], [0, 0, side * 0.09]);
    hull.add(glow, box(0.025, 0.045, 1.9), [side * 1.115, -0.37, 0]);
    for (let i = 0; i < 5; i += 1) {
      const z = -0.8 + i * 0.4;
      hull.add(steel, drum(0.21, 0.21, 0.3, 14), [x, -0.88, z], [0, 0, Math.PI / 2]);
      hull.add(dark, drum(0.13, 0.13, 0.34, 10), [x, -0.88, z], [0, 0, Math.PI / 2]);
      hull.add(pale, drum(0.05, 0.05, 0.38, 6), [x, -0.88, z], [0, 0, Math.PI / 2]);
    }
    for (const z of [-0.88, 0.88]) hull.add(steel, drum(0.25, 0.25, 0.26, 9), [x, -0.79, z], [0, 0, Math.PI / 2]);
    hull.add(steel, box(0.24, 0.13, 0.12), [side * 0.84, -0.28, 1.13]).add(lamp, box(0.17, 0.07, 0.03), [side * 0.84, -0.28, 1.2]);
    hull.add(tail, box(0.18, 0.05, 0.03), [side * 0.8, -0.3, -1.24]);
    hull.add(steel, drum(0.075, 0.09, 0.34, 10), [side * 0.5, 0.02, -1.25], [1.15, 0, 0]);
    hull.add(dark, box(0.3, 0.16, 0.52), [side * 0.88, -0.26, -0.72]);
    hull.add(pale, drum(0.075, 0.075, 0.6, 8), [side * 0.88, -0.26, 0.1], [Math.PI / 2, 0, 0]);
  }
  hull.add(steel, new THREE.TorusGeometry(0.08, 0.025, 6, 10), [-0.4, -0.5, 1.24]).add(steel, new THREE.TorusGeometry(0.08, 0.025, 6, 10), [0.4, -0.5, 1.24]);
  const hullGroup = hull.build().group;
  group.add(hullGroup);

  const linkGeo = box(0.4, 0.055, 0.115);
  const links = new THREE.InstancedMesh(linkGeo, dark, LINKS * 2);
  links.castShadow = true;
  links.frustumCulled = false;
  group.add(links);
  const linkAt = new THREE.Object3D();
  const thrown = [false, false];
  function layTracks(travel) {
    for (let i = 0; i < LINKS * 2; i += 1) {
      const [z, y, a] = trackPoint((i % LINKS) / LINKS - travel);
      linkAt.position.set(i < LINKS ? -0.86 : 0.86, y, z);
      linkAt.rotation.set(a, 0, 0);
      linkAt.scale.setScalar(thrown[i < LINKS ? 0 : 1] ? 0 : 1);
      linkAt.updateMatrix();
      links.setMatrixAt(i, linkAt.matrix);
    }
    links.instanceMatrix.needsUpdate = true;
  }
  layTracks(0);

  const turretPivot = new THREE.Group();
  turretPivot.position.y = 0.04;
  group.add(turretPivot);
  const turret = createKit();
  turret.add(steel, drum(0.58, 0.62, 0.08, 24), [0, 0, 0]);
  turret.add(paint, profile([[-0.82, 0.06], [0.5, 0.05], [0.74, 0.2], [0.42, 0.46], [-0.6, 0.48], [-0.86, 0.32]], 0.98, 0.07));
  for (const side of [-1, 1]) {
    turret.add(paint, box(0.1, 0.3, 0.86), [side * 0.56, 0.26, -0.02], [0, side * -0.16, side * 0.2]);
    turret.add(glow, box(0.03, 0.05, 0.5), [side * 0.635, 0.28, -0.04], [0, side * -0.16, 0]);
    for (let i = 0; i < 3; i += 1) turret.add(dark, drum(0.045, 0.045, 0.2, 7), [side * 0.6, 0.38, 0.24 - i * 0.12], [0.9, 0, side * -0.5]);
  }
  turret.add(steel, box(0.86, 0.26, 0.3), [0, 0.27, -0.95]).add(pale, box(0.7, 0.13, 0.22), [0, 0.45, -0.94]);
  turret.add(steel, drum(0.21, 0.24, 0.11, 14), [-0.24, 0.52, -0.18]).add(pale, drum(0.17, 0.17, 0.03, 14), [-0.24, 0.585, -0.18]);
  turret.add(steel, box(0.17, 0.17, 0.21), [0.27, 0.56, 0.05]).add(lamp, box(0.11, 0.08, 0.02), [0.27, 0.57, 0.165]);
  turret.add(dark, drum(0.013, 0.02, 1.35, 5), [0.36, 1.1, -0.66], [-0.1, 0, 0]).add(glow, new THREE.SphereGeometry(0.04, 8, 6), [0.36, 1.77, -0.727]);
  const turretGroup = turret.build().group;
  turretPivot.add(turretGroup);

  const barrelPivot = new THREE.Group();
  barrelPivot.position.set(0, 0.27, 0.36);
  turretPivot.add(barrelPivot);
  const mantlet = createKit();
  mantlet.add(steel, drum(0.2, 0.2, 0.56, 16), [0, 0, 0], [0, 0, Math.PI / 2]).add(paint, box(0.46, 0.3, 0.26), [0, 0, 0.12]);
  barrelPivot.add(mantlet.build().group);
  const gun = createKit();
  const along = [Math.PI / 2, 0, 0];
  gun.add(steel, drum(0.085, 0.115, 1.8, 16), [0, 0, 1.0], along);
  gun.add(paint, drum(0.135, 0.145, 0.42, 16), [0, 0, 0.92], along).add(pale, drum(0.107, 0.107, 0.1, 16), [0, 0, 1.42], along);
  gun.add(steel, drum(0.145, 0.125, 0.3, 12), [0, 0, 1.95], along).add(dark, box(0.33, 0.07, 0.13), [0, 0, 1.95]);
  gun.add(glow, new THREE.TorusGeometry(0.125, 0.018, 6, 18), [0, 0, 2.1]).add(dark, drum(0.082, 0.082, 0.01, 12), [0, 0, 2.105], along);
  const gunGroup = gun.build().group;
  barrelPivot.add(gunGroup);

  const grime = createGrime(group, turretPivot);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.8, depthWrite: false });
  const ringGeo = new THREE.RingGeometry(1.86, 1.95, 18, 1, 0.26, 1.05);
  const ring = new THREE.Group();
  if (!showLabel) {
    for (let i = 0; i < 4; i += 1) {
      const part = new THREE.Mesh(ringGeo, ringMat);
      part.rotation.set(-Math.PI / 2, 0, (i * Math.PI) / 2);
      ring.add(part);
    }
    ring.position.y = -0.82;
    group.add(ring);
  }

  const shieldMat = createShieldMaterial();
  const shieldGeo = new THREE.SphereGeometry(2.15, 40, 28);
  const shield = new THREE.Mesh(shieldGeo, shieldMat);
  shield.visible = false;
  shield.renderOrder = 7;
  group.add(shield);

  // Gored canopy with alternating panels and a vent at the top.
  const chute = new THREE.Group();
  chute.visible = false;
  const canopyMats = [0xf4f1e4, colorHex].map((color) => new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.8 }));
  const cordMat = new THREE.LineBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.7 });
  const cords = [];
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    const panel = new THREE.Mesh(new THREE.SphereGeometry(2.4, 4, 8, a, Math.PI / 6, 0.14, Math.PI * 0.42), canopyMats[i % 2]);
    panel.castShadow = true;
    chute.add(panel);
    cords.push(-Math.cos(a) * 2.36, 0.42, Math.sin(a) * 2.36, 0, -3.1, 0);
  }
  const cordGeo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(cords, 3));
  chute.add(new THREE.LineSegments(cordGeo, cordMat));
  chute.position.y = 3.6;
  group.add(chute);

  const nameplate = showLabel ? createNameplateSprite(callsign, colorHex) : null;
  if (nameplate) {
    nameplate.sprite.position.set(0, 2, 0);
    nameplate.sprite.center.y = -0.7;
    group.add(nameplate.sprite);
  }
  const speech = createSpeechBubbleSprite();
  speech.sprite.position.set(0, 4.9, 0);
  speech.sprite.center.y = -0.65;
  group.add(speech.sprite);

  let droop = 0;
  let quipHideAtMs = 0;
  let recoil = 0;
  let travel = 0;
  let lastTime = null;
  let shieldLevel = 0;
  let plateKey = "";
  const lastPos = new THREE.Vector3();
  const step = new THREE.Vector3();
  const facing = new THREE.Vector3();
  let placed = false;

  return {
    group,
    grime,
    aimBarrelLocal(dir) {
      if (Math.hypot(dir.x, dir.z) > 1e-3) turretPivot.rotation.y = Math.atan2(dir.x, dir.z);
      barrelPivot.rotation.x = -Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) + droop;
    },
    /** Muzzle position and direction in world space. */
    muzzle() {
      gunGroup.updateWorldMatrix(true, false);
      const pos = new THREE.Vector3(0, 0, 2.15).applyMatrix4(gunGroup.matrixWorld);
      return { pos, dir: new THREE.Vector3(0, 0, 1).transformDirection(gunGroup.matrixWorld) };
    },
    kick() { recoil = 1; },
    /** Show thrown tracks and a gun that has lost its elevation gear. */
    setMechanics(parts) {
      const next = [parts.leftTrack <= 0.02, parts.rightTrack <= 0.02];
      if (next[0] !== thrown[0] || next[1] !== thrown[1]) {
        [thrown[0], thrown[1]] = next;
        layTracks(travel);
      }
      droop = parts.gun < 0.25 ? 0.09 : 0;
    },
    /**
     * Burned-out copies of parts of this tank, in hull coordinates. Geometry is
     * shared with the live model.
     */
    createWreck(which = ["hull", "turret", "leftTrack", "rightTrack"]) {
      const burn = (source, parent) => {
        const copy = source.clone(true);
        copy.traverse((node) => { if (node.isMesh) { node.material = scorched; node.castShadow = true; } });
        copy.applyMatrix4(parent);
        return copy;
      };
      const none = new THREE.Matrix4();
      turretPivot.updateMatrix();
      barrelPivot.updateMatrix();
      const defs = {
        hull: { center: [0, -0.45, 0], half: [0.95, 0.42, 1.15], mass: 5200, node: () => burn(hullGroup, none) },
        turret: {
          center: [0, 0.3, 0.15], half: [0.62, 0.28, 0.95], mass: 2200,
          node: () => {
            const g = burn(turretGroup, turretPivot.matrix);
            const out = new THREE.Group();
            out.add(g, burn(gunGroup, turretPivot.matrix.clone().multiply(barrelPivot.matrix)));
            return out;
          },
        },
      };
      for (const [id, side] of [["leftTrack", -1], ["rightTrack", 1]]) {
        defs[id] = {
          center: [side * 0.86, -0.79, 0], half: [0.2, 0.34, 1.15], mass: 700,
          node: () => {
            const out = new THREE.Group();
            for (let i = 0; i < LINKS; i += 1) {
              const [z, y, a] = trackPoint(i / LINKS);
              const link = new THREE.Mesh(linkGeo, scorched);
              link.position.set(side * 0.86, y, z);
              link.rotation.x = a;
              out.add(link);
            }
            return out;
          },
        };
      }
      return which.map((id) => ({ id, ...defs[id], node: defs[id].node() }));
    },
    setShieldVisual(type, hp) {
      const active = type && type !== "none" && hp > 0;
      shield.visible = Boolean(active);
      if (active) shieldMat.uniforms.color.value.setHex(type === "mag" ? 0x00ff88 : type === "heavy" ? 0x9c6bff : 0x00d5ff);
      if (hp < shieldLevel - 0.5) shieldMat.uniforms.hit.value = 1;
      shieldLevel = hp || 0;
    },
    setParachuteVisible(visible) { chute.visible = Boolean(visible); },
    updateNameplate(name, parts, shieldHp, maxShieldHp) {
      if (!nameplate) return;
      const broken = Object.keys(TANK_PARTS).filter((id) => parts?.[id] <= 0.02).map((id) => TANK_PARTS[id].label);
      const share = maxShieldHp > 0 ? Math.max(0, shieldHp || 0) / maxShieldHp : 0;
      const key = `${name}|${broken}|${share.toFixed(2)}`;
      if (key === plateKey) return;
      plateKey = key;
      nameplate.redraw(name, broken, share);
    },
    showQuip(text, durationMs = 3400) {
      speech.setQuip(text);
      quipHideAtMs = Date.now() + durationMs;
    },
    updateEffects(timeSec, wading = false) {
      const dt = lastTime === null ? 0 : Math.min(0.1, timeSec - lastTime);
      lastTime = timeSec;
      if (recoil > 0.002) {
        recoil *= Math.exp(-7 * dt);
        gunGroup.position.z = -0.42 * recoil;
      }
      step.copy(group.position).sub(lastPos);
      lastPos.copy(group.position);
      const moved = step.length();
      if (placed && moved > 1e-4 && moved < 1) {
        facing.set(0, 0, 1).applyQuaternion(group.quaternion);
        travel += (moved * (step.dot(facing) < 0 ? -1 : 1)) / 5.5;
        layTracks(travel);
      }
      placed = true;
      grime.update(dt, moved < 1 ? moved : 0, wading);
      ring.rotation.y = timeSec * 0.35;
      if (shield.visible) {
        shieldMat.uniforms.time.value = timeSec;
        shieldMat.uniforms.hit.value *= Math.exp(-4 * dt);
      }
      if (chute.visible) chute.rotation.z = Math.sin(timeSec * 3.5) * 0.1;
      if (speech.sprite.visible && Date.now() > quipHideAtMs) speech.setQuip("");
    },
    dispose() {
      group.traverse((node) => node.geometry?.dispose());
      links.dispose();
      grime.dispose();
      for (const mat of [...materials, ...canopyMats, cordMat, ringMat, shieldMat]) mat.dispose();
      ringGeo.dispose();
      for (const label of [nameplate, speech]) { label?.texture.dispose(); label?.sprite.material.dispose(); }
    },
  };
}
