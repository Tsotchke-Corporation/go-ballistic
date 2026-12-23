/**
 * Procedural PBR Textures, Custom GLSL Atmosphere/Sky Shaders,
 * Articulated 3D Tanks (with Shields, Parachutes & Talking-Tank Bubbles),
 * and Destructible 3D Skyscrapers / Towers for Go Ballistic.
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
 * Generate skyscraper / fortress / foundry architectural facade textures
 * (albedo + glowing emissive window map!).
 */
export function createBuildingFacadeTextures(baseHex = 0x1e293b, windowHex = 0x00e5ff, style = "city") {
  const w = 128;
  const h = 256;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = w;
  colorCanvas.height = h;
  const cCtx = colorCanvas.getContext("2d");

  const emissiveCanvas = document.createElement("canvas");
  emissiveCanvas.width = w;
  emissiveCanvas.height = h;
  const eCtx = emissiveCanvas.getContext("2d");

  if (!cCtx || !eCtx) return { map: null, emissiveMap: null };

  const baseCol = new THREE.Color(baseHex);
  const winCol = new THREE.Color(windowHex);
  const baseCss = `#${baseCol.getHexString()}`;
  const winCss = `#${winCol.getHexString()}`;

  cCtx.fillStyle = baseCss;
  cCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = "#000000";
  eCtx.fillRect(0, 0, w, h);

  if (style === "alpine") {
    // Medieval stone block masonry + warm lit fortress windows
    cCtx.strokeStyle = "rgba(0,0,0,0.32)";
    cCtx.lineWidth = 2;
    for (let y = 0; y < h; y += 20) {
      cCtx.beginPath();
      cCtx.moveTo(0, y);
      cCtx.lineTo(w, y);
      cCtx.stroke();
      const off = (y / 20) % 2 === 0 ? 0 : 16;
      for (let x = off; x < w; x += 32) {
        cCtx.beginPath();
        cCtx.moveTo(x, y);
        cCtx.lineTo(x, y + 20);
        cCtx.stroke();
      }
    }
    for (let row = 0; row < 6; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        if (seededNoise(row * 13 + col * 7 + baseHex) > 0.38) {
          const wx = 18 + col * 38;
          const wy = 24 + row * 40;
          cCtx.fillStyle = "#ffe082";
          cCtx.fillRect(wx, wy, 14, 22);
          eCtx.fillStyle = "#ffb300";
          eCtx.fillRect(wx, wy, 14, 22);
        }
      }
    }
  } else if (style === "foundry") {
    // Industrial steel panels + glowing furnace slits + hazard stripe band
    cCtx.fillStyle = "#262c34";
    for (let y = 0; y < h; y += 32) {
      cCtx.fillRect(0, y, w, 4);
    }
    for (let row = 0; row < 8; row += 1) {
      if (row % 2 === 0) {
        cCtx.fillStyle = winCss;
        cCtx.fillRect(14, 12 + row * 32, w - 28, 7);
        eCtx.fillStyle = winCss;
        eCtx.fillRect(14, 12 + row * 32, w - 28, 7);
      }
    }
    // Hazard diagonal stripe near base
    cCtx.fillStyle = "#f59e0b";
    cCtx.fillRect(0, h - 18, w, 12);
  } else {
    // Cyber-metropolis glowing glass window grid!
    cCtx.fillStyle = "rgba(255,255,255,0.06)";
    for (let y = 0; y < h; y += 24) {
      cCtx.fillRect(0, y, w, 3);
    }
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        const lit = seededNoise(row * 19.3 + col * 7.1 + windowHex * 0.001) > 0.28;
        const wx = 10 + col * 23;
        const wy = 10 + row * 32;
        if (lit) {
          cCtx.fillStyle = winCss;
          cCtx.fillRect(wx, wy, 14, 13);
          eCtx.fillStyle = winCss;
          eCtx.fillRect(wx, wy, 14, 13);
        } else {
          cCtx.fillStyle = "rgba(8, 12, 22, 0.78)";
          cCtx.fillRect(wx, wy, 14, 13);
        }
      }
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  return { map, emissiveMap };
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
function createNameplateSprite(callsign, colorHex) {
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
function createSpeechBubbleSprite() {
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

/**
 * Build a detailed, articulated 3D Scorched Earth / Worms-3D Artillery Tank
 * with dual track pods, armor chassis, neon accents, turret dome, elevating cannon,
 * 3D active shield bubble, deployable parachute canopy, nameplate, and speech bubble!
 */
export function createArticulatedTankVisual(colorHex = "#00ff88", callsign = "", showLabel = true) {
  const group = new THREE.Group();
  const teamColor = new THREE.Color(colorHex);
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x1e2530,
    roughness: 0.45,
    metalness: 0.78,
  });
  const armorMat = new THREE.MeshStandardMaterial({
    color: teamColor,
    roughness: 0.3,
    metalness: 0.65,
    emissive: teamColor.clone().multiplyScalar(0.14),
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: teamColor.clone().lerp(new THREE.Color(0xffffff), 0.35),
    emissive: teamColor,
    emissiveIntensity: 0.95,
    roughness: 0.2,
    metalness: 0.5,
  });

  const ceramic = new THREE.MeshStandardMaterial({ color: 0xf7f2df, roughness: 0.4 });
  const runningLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x66ddff).multiplyScalar(3) });
  const fenderGeo = new THREE.BoxGeometry(0.46, 0.22, 1.72);
  const headlampGeo = new THREE.BoxGeometry(0.3, 0.11, 0.16);
  const stepGeo = new THREE.BoxGeometry(0.43, 0.07, 0.14);
  for (const side of [-1, 1]) {
    const fender = new THREE.Mesh(fenderGeo, ceramic);
    fender.position.set(side * .78, -.1, 0);
    group.add(fender);
    const lamp = new THREE.Mesh(headlampGeo, runningLight);
    lamp.position.set(side * .78, -.08, .9);
    group.add(lamp);
    for (const end of [-1, 1]) {
      const tread = new THREE.Mesh(stepGeo, trimMat);
      tread.position.set(side * .78, -.14, end * .73);
      group.add(tread);
    }
  }

  // Left & Right Armored Track Pods
  const trackGeo = new THREE.BoxGeometry(0.42, 0.52, 2.05);
  const leftTrack = new THREE.Mesh(trackGeo, darkMetal);
  leftTrack.position.set(-0.78, -0.42, 0);
  leftTrack.castShadow = true;
  leftTrack.receiveShadow = true;
  group.add(leftTrack);

  const rightTrack = new THREE.Mesh(trackGeo, darkMetal);
  rightTrack.position.set(0.78, -0.42, 0);
  rightTrack.castShadow = true;
  rightTrack.receiveShadow = true;
  group.add(rightTrack);

  // Sloped Main Chassis Hull
  const hullGeo = new THREE.BoxGeometry(1.38, 0.54, 1.85);
  const hull = new THREE.Mesh(hullGeo, armorMat);
  hull.position.set(0, -0.18, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(hull);

  // Glowing side team-color trim bars
  const trimGeo = new THREE.BoxGeometry(1.46, 0.1, 1.45);
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.position.set(0, -0.1, 0);
  group.add(trim);

  // Turret Cupola
  const turretPivot = new THREE.Group();
  turretPivot.position.set(0, 0.25, 0);
  group.add(turretPivot);

  const domeGeo = new THREE.CylinderGeometry(0.54, 0.74, 0.46, 10);
  const dome = new THREE.Mesh(domeGeo, armorMat);
  dome.castShadow = true;
  turretPivot.add(dome);

  const hatchGeo = new THREE.CylinderGeometry(0.24, 0.28, 0.14, 8);
  const hatch = new THREE.Mesh(hatchGeo, darkMetal);
  hatch.position.set(-0.15, 0.26, -0.1);
  turretPivot.add(hatch);

  // Articulated Cannon Assembly (oriented along local +Y then aimed via quaternion)
  const barrelPivot = new THREE.Group();
  barrelPivot.position.set(0, 0.12, 0);
  turretPivot.add(barrelPivot);

  const barrelShaftGeo = new THREE.CylinderGeometry(0.11, 0.16, 2.35, 8);
  const barrelShaftMat = new THREE.MeshStandardMaterial({
    color: 0xfffaf0,
    roughness: 0.22,
    metalness: 0.45,
  });
  const barrelShaft = new THREE.Mesh(barrelShaftGeo, barrelShaftMat);
  barrelShaft.position.y = 1.15;
  barrelShaft.castShadow = true;
  barrelPivot.add(barrelShaft);

  const muzzleBrakeGeo = new THREE.CylinderGeometry(0.2, 0.17, 0.36, 8);
  const muzzleBrake = new THREE.Mesh(muzzleBrakeGeo, trimMat);
  muzzleBrake.position.y = 2.35;
  barrelPivot.add(muzzleBrake);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(.165, .17, .44, 10), ceramic);
  band.position.y = 1.7;
  barrelPivot.add(band);
  const bore = new THREE.Mesh(new THREE.CylinderGeometry(.14, .14, .04, 10), darkMetal);
  bore.position.y = 2.53;
  barrelPivot.add(bore);
  if (!showLabel) {
    // Broken selection ring leaves the gun and its trajectory unobstructed.
    const arc = new THREE.RingGeometry(1.66, 1.77, 18, 1, .26, 1.05);
    const paint = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    for (let i = 0; i < 4; i++) {
      const segment = new THREE.Mesh(arc, paint);
      segment.rotation.set(-Math.PI / 2, 0, i * Math.PI / 2);
      segment.position.y = -.27;
      group.add(segment);
    }
  }

  // 3D Pulsing Energy / Heavy / Mag Deflector Shield Dome
  const shieldGroup = new THREE.Group();
  shieldGroup.visible = false;
  const shieldOuterMat = new THREE.MeshBasicMaterial({
    color: 0x00e5ff,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const shieldWireMat = new THREE.MeshBasicMaterial({
    color: 0x67e8f9,
    wireframe: true,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  const shieldGeo = new THREE.IcosahedronGeometry(2.15, 2);
  shieldGroup.add(new THREE.Mesh(shieldGeo, shieldOuterMat));
  shieldGroup.add(new THREE.Mesh(shieldGeo, shieldWireMat));
  group.add(shieldGroup);

  // 3D Deployable Parachute Canopy (pops open when falling!)
  const chuteGroup = new THREE.Group();
  chuteGroup.visible = false;
  const canopyGeo = new THREE.SphereGeometry(2.2, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.25,
    side: THREE.DoubleSide,
    roughness: 0.65,
  });
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.y = 3.2;
  chuteGroup.add(canopy);
  const cordMat = new THREE.LineBasicMaterial({ color: 0xe2e8f0 });
  for (let c = 0; c < 4; c += 1) {
    const a = (c / 4) * Math.PI * 2;
    const cordGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.5, 0),
      new THREE.Vector3(Math.cos(a) * 1.9, 3.3, Math.sin(a) * 1.9),
    ]);
    chuteGroup.add(new THREE.Line(cordGeo, cordMat));
  }
  group.add(chuteGroup);

  // Tactical Nameplate & Speech Bubble
  const nameplate = showLabel ? createNameplateSprite(callsign, colorHex) : null;
  if (nameplate) {
    nameplate.sprite.position.set(0, 2, 0);
    nameplate.sprite.center.y = -0.7;
    group.add(nameplate.sprite);
  }
  const speechBubble = createSpeechBubbleSprite();
  speechBubble.sprite.position.set(0, 4.9, 0);
  speechBubble.sprite.center.y = -0.65;
  group.add(speechBubble.sprite);

  let quipHideAtMs = 0;

  function setShieldVisual(shieldType, shieldHp) {
    const active = shieldType && shieldType !== "none" && shieldHp > 0;
    shieldGroup.visible = Boolean(active);
    if (active) {
      const hex =
        shieldType === "mag" ? 0x00ff88 : shieldType === "heavy" ? 0x9c6bff : 0x00e5ff;
      shieldOuterMat.color.setHex(hex);
      shieldWireMat.color.setHex(hex);
    }
  }

  function showQuip(text, durationMs = 3400) {
    speechBubble.setQuip(text);
    quipHideAtMs = Date.now() + durationMs;
  }

  function updateEffects(timeSec) {
    if (shieldGroup.visible) {
      shieldGroup.rotation.y = timeSec * 0.8;
      const pulse = 1.0 + Math.sin(timeSec * 4.5) * 0.035;
      shieldGroup.scale.setScalar(pulse);
    }
    if (chuteGroup.visible) {
      chuteGroup.rotation.z = Math.sin(timeSec * 3.5) * 0.12;
    }
    if (speechBubble.sprite.visible && Date.now() > quipHideAtMs) {
      speechBubble.setQuip("");
    }
  }

  function aimBarrelLocal(localDirVec) {
    barrelPivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), localDirVec.clone().normalize());
  }

  return {
    group,
    hull,
    turretPivot,
    barrelPivot,
    shieldGroup,
    chuteGroup,
    nameplate,
    speechBubble,
    colorHex,
    aimBarrelLocal,
    setShieldVisual,
    setParachuteVisible: (vis) => {
      chuteGroup.visible = Boolean(vis);
    },
    updateNameplate: (name, hp, shieldHp, maxShieldHp) => {
      nameplate?.redraw(name, hp, shieldHp, maxShieldHp);
    },
    showQuip,
    updateEffects,
  };
}

/**
 * Create a destructible 3D building mesh (skyscraper / alpine tower / foundry silo / planetary outpost).
 */
export function createDestructibleBuildingVisual(bldg) {
  const group = new THREE.Group();
  const lights = bldg.style === "city"
    ? [0x70e6ff, 0xffb559, 0x71bfff, 0xfbe2b4, 0x6cefff][Math.floor(bldg.width * 100) % 5]
    : bldg.windowColorHex;
  const { map, emissiveMap } = createBuildingFacadeTextures(
    bldg.colorHex,
    lights,
    bldg.style,
  );

  const sideMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    emissive: new THREE.Color(lights),
    emissiveMap,
    emissiveIntensity: bldg.style === "city" ? 0.85 : 0.58,
    roughness: bldg.style === "foundry" ? 0.42 : 0.65,
    metalness: bldg.style === "foundry" ? 0.68 : 0.28,
  });

  const roofMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(bldg.colorHex).lerp(new THREE.Color(0x94a3b8), 0.25),
    roughness: 0.72,
    metalness: 0.35,
  });

  const bodyGeo = new THREE.BoxGeometry(bldg.width, 1.0, bldg.depth);
  const bodyMesh = new THREE.Mesh(bodyGeo, [
    sideMat,
    sideMat,
    roofMat,
    roofMat,
    sideMat,
    sideMat,
  ]);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Rooftop neon trim / parapet
  const trimGeo = new THREE.BoxGeometry(bldg.width + 0.14, 0.24, bldg.depth + 0.14);
  const trimMat = new THREE.MeshStandardMaterial({
    color: lights,
    emissive: lights,
    emissiveIntensity: .7,
    roughness: 0.3,
  });
  const roofTrim = new THREE.Mesh(trimGeo, trimMat);
  group.add(roofTrim);
  const capGeo = new THREE.BoxGeometry(bldg.width, 0.17, bldg.depth);
  const cap = new THREE.Mesh(capGeo, roofMat);
  cap.position.y = 0.17;
  roofTrim.add(cap);
  const penthouseGeo = new THREE.BoxGeometry(bldg.width * .62, .52, bldg.depth * .65);
  const penthouse = new THREE.Mesh(penthouseGeo, sideMat);
  penthouse.position.y = .49;
  roofTrim.add(penthouse);

  // Structural foundation plinth on spherical planets so bases sit flush into curved crust
  let plinth = null;
  let plinthGeo = null;
  let plinthMat = null;
  if (bldg.topology === "sphere") {
    plinthGeo = new THREE.BoxGeometry(bldg.width + 0.28, 1.8, bldg.depth + 0.28);
    plinthMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(bldg.colorHex).multiplyScalar(0.55),
      roughness: 0.82,
      metalness: 0.45,
    });
    plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.55;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);
  }

  // Optional spire beacon on tall skyscrapers
  let spire = null;
  let spireGeo = null;
  if (bldg.hasSpire) {
    spireGeo = new THREE.CylinderGeometry(0.06, 0.18, 3.2, 6);
    spire = new THREE.Mesh(spireGeo, trimMat);
    group.add(spire);
  }

  // Rubble mound shown once collapsed
  const rubbleGeo = new THREE.ConeGeometry(Math.max(bldg.width, bldg.depth) * 0.62, 1.4, 7);
  const rubbleMat = new THREE.MeshStandardMaterial({
    color: 0x333842,
    roughness: 0.95,
    flatShading: true,
  });
  const rubble = new THREE.Mesh(rubbleGeo, rubbleMat);
  rubble.visible = false;
  rubble.position.y = 0.65;
  group.add(rubble);

  function syncFloors(intactFloors, totalFloors = bldg.floors) {
    if (intactFloors <= 0) {
      bodyMesh.visible = false;
      roofTrim.visible = false;
      if (spire) spire.visible = false;
      rubble.visible = true;
      return;
    }
    const h = intactFloors * bldg.floorHeight;
    bodyMesh.visible = true;
    bodyMesh.scale.y = h;
    bodyMesh.position.y = h * 0.5;
    roofTrim.visible = intactFloors === totalFloors;
    roofTrim.position.y = h;
    if (spire) {
      spire.visible = intactFloors === totalFloors;
      spire.position.y = h + 1.6;
    }
    rubble.visible = intactFloors < totalFloors;
    if (map) {
      map.repeat.set(1, Math.max(1, intactFloors * 0.25));
    }
    if (emissiveMap) {
      emissiveMap.repeat.set(1, Math.max(1, intactFloors * 0.25));
    }
  }

  function syncTransform(nextBldg) {
    // Keep terrain buildings vertical (+Y); orient spherical buildings strictly perpendicular
    // to the planet's outward surface normal using a right-handed orthonormal basis.
    if (nextBldg.topology === "terrain") {
      group.position.set(nextBldg.x, nextBldg.baseY, nextBldg.z);
      group.quaternion.identity();
    } else if (Array.isArray(nextBldg.dir)) {
      const radialDir = new THREE.Vector3(
        nextBldg.dir[0],
        nextBldg.dir[1],
        nextBldg.dir[2],
      ).normalize();
      const up =
        Array.isArray(nextBldg.normal) && nextBldg.normal.length === 3
          ? new THREE.Vector3(
              nextBldg.normal[0],
              nextBldg.normal[1],
              nextBldg.normal[2],
            ).normalize()
          : radialDir;
      group.position.copy(radialDir.clone().multiplyScalar(nextBldg.baseRadius));
      const ref =
        Math.abs(up.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const forward = new THREE.Vector3().crossVectors(ref, up).normalize();
      const right = new THREE.Vector3().crossVectors(up, forward).normalize();
      const rotMat = new THREE.Matrix4().makeBasis(right, up, forward);
      group.quaternion.setFromRotationMatrix(rotMat);
    }
  }

  function dispose() {
    bodyGeo.dispose();
    sideMat.dispose();
    roofMat.dispose();
    capGeo.dispose();
    penthouseGeo.dispose();
    trimGeo.dispose();
    trimMat.dispose();
    if (plinthGeo) plinthGeo.dispose();
    if (plinthMat) plinthMat.dispose();
    if (spireGeo) spireGeo.dispose();
    rubbleGeo.dispose();
    rubbleMat.dispose();
    if (map) map.dispose();
    if (emissiveMap) emissiveMap.dispose();
  }

  syncTransform(bldg);
  syncFloors(bldg.intactFloors, bldg.floors);

  return {
    group,
    syncFloors,
    syncTransform,
    dispose,
    signature: `${bldg.topology}:${bldg.style}:${bldg.width.toFixed(3)}:${bldg.depth.toFixed(3)}:${bldg.floors}:${bldg.hasSpire}`,
  };
}
