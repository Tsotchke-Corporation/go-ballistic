/**
 * Biome canvas texture for heightfield worlds, planet limb glow, and the canvas
 * labels that float above tanks.
 */

import * as THREE from "three";

function seededNoise(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Generate a crisp procedural canvas PBR texture tailored to each biome.
 */
export function createBiomeSurfaceTexture(biome = "city") {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#b8b8b8";
  ctx.fillRect(0, 0, size, size);

  if (biome === "city") {
    // Concrete road grid & cyber block pavement
    ctx.fillStyle = "#98a0ad";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "#626d7d";
    ctx.lineWidth = 4;
    for (let i = 0; i <= size; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
    // Subtle street lane dashes
    ctx.strokeStyle = "#dce6f5";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(16, size);
    ctx.moveTo(0, 16);
    ctx.lineTo(size, 16);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (biome === "foundry") {
    // Industrial diamond-plate steel deck with hazard seams
    ctx.fillStyle = "#9aa3ad";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "#5a636e";
    ctx.lineWidth = 3;
    for (let i = 0; i <= size; i += 64) {
      ctx.strokeRect(i, 0, 64, size);
      ctx.strokeRect(0, i, size, 64);
    }
    ctx.fillStyle = "#cfd8e3";
    for (let y = 8; y < size; y += 16) {
      for (let x = 8; x < size; x += 16) {
        ctx.fillRect(x, y, 4, 2);
      }
    }
  } else if (biome === "ice") {
    // Fractured crystalline ice plates
    ctx.fillStyle = "#d8f0ff";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "#88c4e8";
    ctx.lineWidth = 2;
    for (let i = 0; i < 28; i += 1) {
      ctx.beginPath();
      const x0 = seededNoise(i * 3.1) * size;
      const y0 = seededNoise(i * 5.7) * size;
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + (seededNoise(i * 9.3) - 0.5) * 90, y0 + (seededNoise(i * 11.1) - 0.5) * 90);
      ctx.stroke();
    }
  } else {
    // Organic geological grain / craters / alpine stone strata
    for (let i = 0; i < 900; i += 1) {
      const x = seededNoise(i * 1.37) * size;
      const y = seededNoise(i * 2.91) * size;
      const r = 1.5 + seededNoise(i * 4.13) * 6;
      const shade = Math.floor(155 + seededNoise(i * 7.19) * 85);
      ctx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.25)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(biome === "city" || biome === "foundry" ? 10 : 6, biome === "city" || biome === "foundry" ? 10 : 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Custom GLSL Fresnel Atmospheric Limb Halo for Spherical Planets.
 */
export function createFresnelAtmosphereMesh(radius, colorHex = 0x38bdf8) {
  const geo = new THREE.SphereGeometry(radius, 40, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float ndotv = clamp(-dot(vNormal, vViewDir), 0.0, 1.0);
        float halo = pow(ndotv, 4.4) * 3.4;
        gl_FragColor = vec4(uColor * 1.15, clamp(halo, 0.0, 0.5));
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/**
 * Draw crisp floating tactical nameplate (callsign + live HP & Shield bars).
 */
export function createNameplateSprite(callsign, colorHex) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 76;
  const ctx = canvas.getContext("2d");
  const tex = new THREE.CanvasTexture(canvas);

  const redraw = (name, hp = 100, shieldHp = 0, maxShieldHp = 0) => {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(6, 10, 20, 0.84)";
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(8, 6, 240, 62, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 20px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(name || "Pilot").slice(0, 16), 128, 25);

    // HP bar
    const hpFrac = Math.max(0, Math.min(1, hp / 100));
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(24, 42, 208, 10);
    ctx.fillStyle = hpFrac > 0.45 ? "#00e676" : hpFrac > 0.22 ? "#ffab00" : "#ff1744";
    ctx.fillRect(24, 42, Math.round(208 * hpFrac), 10);

    // Shield overlay bar
    if (shieldHp > 0 && maxShieldHp > 0) {
      const sFrac = Math.max(0, Math.min(1, shieldHp / maxShieldHp));
      ctx.fillStyle = "#00e5ff";
      ctx.fillRect(24, 55, Math.round(208 * sFrac), 6);
    }
    tex.needsUpdate = true;
  };

  redraw(callsign, 100, 0, 0);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(5.4, 1.6, 1);
  return { sprite, texture: tex, redraw };
}

/**
 * Floating 3D "Talking Tanks" comic speech bubble sprite!
 */
export function createSpeechBubbleSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(7.4, 1.85, 1);
  sprite.visible = false;

  const setQuip = (text) => {
    if (!ctx) return;
    if (!text) {
      sprite.visible = false;
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(255, 252, 235, 0.96)";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(10, 8, 364, 62, 16);
    ctx.fill();
    ctx.stroke();

    // Pointer triangle
    ctx.beginPath();
    ctx.moveTo(178, 70);
    ctx.lineTo(192, 88);
    ctx.lineTo(206, 70);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 20px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(text).slice(0, 32), 192, 40);
    tex.needsUpdate = true;
    sprite.visible = true;
  };

  return { sprite, texture: tex, setQuip };
}
