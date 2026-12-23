import * as THREE from "three";
import { thermalGLSL } from "./thermalPalette.js";

// Tiled value noise shared by sky, crust and sea. All coordinates are
// directional so the effects stay continuous across the longitude seam.
export function createNoiseField() {
  const bytes = new Uint8Array(256 * 256);
  let seed = 3499;
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    bytes[i] = seed >>> 24;
  }
  const texture = new THREE.DataTexture(bytes, 256, 256, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export const noiseGLSL = /* glsl */ `
  uniform sampler2D field;
  float grain(vec3 p) {
    vec3 i = floor(p);
    vec3 u = fract(p);
    u = u * u * (3.0 - 2.0 * u);
    vec2 uv = i.xy + u.xy + vec2(37., 17.) * i.z + 0.5;
    return mix(texture2D(field, uv / 256.).r,
               texture2D(field, (uv + vec2(37., 17.)) / 256.).r, u.z);
  }
  float cloud(vec3 p) {
    return .53 * grain(p) + .27 * grain(p * 2.1) + .13 * grain(p * 4.3) + .07 * grain(p * 9.);
  }
`;

// Bake the distant sky once per match. Orbiting the camera then only needs
// one background sample per pixel and never translates the distant moon.
export function createOrbitalSky(renderer, preset, field, spawnNormal, size = 512) {
  const eye = new THREE.Vector3().fromArray(spawnNormal).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(eye).normalize();
  if (!right.lengthSq()) right.set(1, 0, 0);
  const up = eye.clone().cross(right);
  const moon = eye.negate().addScaledVector(right, 0.67).addScaledVector(up, 0.22).normalize();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 32), new THREE.ShaderMaterial({
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      field: { value: field },
      tint: { value: new THREE.Color(preset.atmosphereHex) },
      haze: { value: new THREE.Color(preset.skyHorizonHex) },
      moon: { value: moon },
      north: { value: up },
    },
    vertexShader: /* glsl */ `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${noiseGLSL}
      uniform vec3 tint;
      uniform vec3 haze;
      uniform vec3 moon;
      uniform vec3 north;
      varying vec3 direction;
      float stars(vec2 p, float density) {
        vec2 cell = floor(p);
        vec2 rnd = vec2(texture2D(field, (cell+.5)/256.).r,
                        texture2D(field, (cell+55.5)/256.).r);
        float magnitude = texture2D(field, (cell+7.5)/256.).r;
        vec2 v = fract(p) - .2 - .6 * rnd;
        float d = dot(v, v);
        return smoothstep(1.-density,1.,magnitude) * (.9*exp(-d*430.)+.09*exp(-d*58.));
      }
      void main() {
        vec3 d = normalize(direction);
        float dust = cloud(d * 6. + 3.);
        float ridge = abs(dot(d,normalize(vec3(-.42,1.,.25))) + (dust-.5)*.42);
        float band = exp(-ridge * 6.0);
        float filaments = cloud(d * 36. + dust * 3.);
        float clouds = smoothstep(.32,.9,dust*.55+filaments*.45);
        vec3 color = vec3(.002,.005,.017) + haze * (.11 + clouds*.32);
        color += mix(vec3(.09,.13,.45), tint, dust) * (.026 + band * .52) * clouds;
        color += vec3(.33,.11,.18) * band * pow(filaments, 6.);
        vec3 weights = pow(abs(d), vec3(6.));
        weights /= dot(weights, vec3(1.));
        float lights = dot(weights, vec3(stars(d.yz*52.,.18),stars(d.xz*52.,.18),stars(d.xy*52.,.18)));
        color += (vec3(.6,.75,1.) + tint * .33) * lights * (.52 + band);
        vec3 offset = (d - moon) / .101;
        float radius = length(offset);
        if (radius < 1.85) {
          vec3 sun = normalize(cross(moon,north) + north*.57 + moon*.4);
          float light = max(dot(offset,sun),0.);
          color += vec3(.24,.43,1.)*exp(-abs(radius-1.)*6.)*(.12+light*.5);
          vec3 n = offset - moon*sqrt(max(0.,1.-radius*radius));
          float bands = cloud(vec3(4.,30.,4.)*vec3(n.x,dot(n,north),n.z) + grain(n*4.));
          vec3 rock = mix(vec3(.14,.16,.39),vec3(.68,.49,.42),bands);
          vec3 surface = vec3(.008,.012,.036) + rock*max(dot(n,sun),0.);
          surface += vec3(.24,.5,1.)*pow(min(radius,1.),15.)*(.12+light);
          color = mix(surface,color,smoothstep(.97,1.025,radius));
        }
        gl_FragColor = vec4(color, 1.);
        #include <colorspace_fragment>
      }
    `,
  }));
  const background = new THREE.Scene();
  background.add(sky);
  const target = new THREE.WebGLCubeRenderTarget(size, {
    depthBuffer: false, colorSpace: THREE.SRGBColorSpace,
  });
  new THREE.CubeCamera(.1, 400, target).update(renderer, background);
  sky.geometry.dispose();
  sky.material.dispose();
  return target;
}

export const SUN_DIRECTION = new THREE.Vector3(42, 56, 36).normalize();
export const MAX_WAVES = 6;

/** Uniforms shared by crust, sea and clouds so one shock moves all three. */
export function createWorldUniforms(noiseField, thermal, preset) {
  return {
    field: { value: noiseField },
    thermal: { value: thermal },
    time: { value: 0 },
    simTime: { value: 0 },
    cooling: { value: 0.05 },
    ambientK: { value: preset.ambientTempK },
    air: { value: new THREE.Color(preset.atmosphereHex) },
    sun: { value: SUN_DIRECTION },
    // xyz position, radius in w. power: strength left in the front.
    waves: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
    power: { value: new Float32Array(MAX_WAVES) },
  };
}

const waveGLSL = /* glsl */ `
  uniform vec4 waves[${MAX_WAVES}];
  uniform float power[${MAX_WAVES}];
  // x: height of the passing front, yzw: direction it pushes.
  vec4 shock(vec3 p) {
    vec4 sum = vec4(0.);
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      if (power[i] <= 0.) continue;
      vec3 d = p - waves[i].xyz;
      float r = length(d);
      float x = (r - waves[i].w) / (.35 + waves[i].w * .12);
      float h = exp(-x * x) * power[i];
      sum += vec4(h, d / max(r, .01) * h * -x);
    }
    return sum;
  }
`;

// Reflections of a studio-like rig read better on small metal parts than the
// near-black star field, so the environment map gets its own light sources.
export function createSceneEnvironment(renderer, preset) {
  const rig = new THREE.Scene();
  const air = new THREE.Color(preset.atmosphereHex);
  const ground = new THREE.Color(preset.baseColorHex);
  rig.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { air: { value: air }, ground: { value: ground } },
    vertexShader: "varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `uniform vec3 air, ground; varying vec3 d; void main(){
      float y = normalize(d).y;
      vec3 c = mix(ground * .22, vec3(.05, .07, .12), smoothstep(-.4, .15, y));
      c += air * .55 * exp(-abs(y) * 5.);
      gl_FragColor = vec4(c, 1.); }`,
  })));
  const lamp = (dir, size, color, power) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }),
    );
    mesh.position.copy(dir).setLength(40);
    mesh.lookAt(0, 0, 0);
    rig.add(mesh);
  };
  lamp(SUN_DIRECTION, 16, 0xffe6c2, 14);
  lamp(new THREE.Vector3(-1, 0.4, -0.6), 26, preset.atmosphereHex, 2.4);
  lamp(new THREE.Vector3(0.1, 1, -0.4), 20, 0xcfe2ff, 1.6);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(rig, 0.03);
  pmrem.dispose();
  rig.traverse((node) => { node.geometry?.dispose(); node.material?.dispose(); });
  return target;
}

const BIOMES = { city: 0, alpine: 1, foundry: 2, mars: 3, ice: 4, volcanic: 5, lunar: 6 };

// Each world gets its own ground pattern. `h` drives the bump, `glow` is light
// the ground gives off itself, and `cliff` is how far the slope is from level.
const biomeGLSL = /* glsl */ `
  // Gnomonic cube coordinates in meters. Neighboring faces agree on their edge.
  vec2 blockUv(vec3 n) {
    vec3 a = abs(n);
    if (a.x > a.y && a.x > a.z) return n.yz / a.x * 44.;
    if (a.y > a.z) return n.xz / a.y * 44.;
    return n.xy / a.z * 44.;
  }
  float dice(vec2 c) { return texture2D(field, (mod(c, 251.) + .5) / 256.).r; }
  float lineAt(float x, float w) { return 1. - smoothstep(w, w + .035, abs(x)); }

  float relief(vec3 p) {
    #if BIOME == 0
      return cloud(p * 5.) * .10;
    #elif BIOME == 1
      return cloud(p * 1.7) * .55 + cloud(p * 5.) * .16;
    #elif BIOME == 2
      return grain(p * 6.) * .05;
    #elif BIOME == 3
      float d = cloud(p * .9);
      return sin(p.y * 7. + d * 13. + p.x * 2.) * .05 + cloud(p * 3.) * .3;
    #elif BIOME == 4
      return cloud(p * 1.1) * .22 - smoothstep(.06, 0., abs(cloud(p * .75) - .5)) * .3;
    #elif BIOME == 5
      return cloud(p * 1.5) * .62 + abs(cloud(p * 3.6) - .5) * .5;
    #elif BIOME == 6
      vec3 c = floor(p * .9), f = fract(p * .9) - .5;
      float r = length(f + (dice(c.xy + c.z * 17.) - .5) * .4) * 2.6;
      return cloud(p * 3.) * .2 + smoothstep(.75, 1., r) * smoothstep(1.5, 1., r) * .16 - smoothstep(1., .3, r) * .14;
    #else
      return abs(cloud(p * 1.3) - .5) * .9 + cloud(p * 5.) * .1;
    #endif
  }

  void ground(vec3 p, vec3 n, float cliff, float alt, inout vec3 col, inout float rough, inout float metal, inout vec3 glow) {
    float big = cloud(p * .55);
    float fine = cloud(p * 3.1);
    #if BIOME == 0
      vec2 uv = blockUv(n);
      vec2 cell = floor(uv / 4.), q = fract(uv / 4.) * 4. - 2.;
      float street = max(lineAt(abs(q.x) - 2., .34), lineAt(abs(q.y) - 2., .34));
      float walk = max(lineAt(abs(q.x) - 2., .48), lineAt(abs(q.y) - 2., .48)) - street;
      vec2 lot = floor((q + 1.52) / .76);
      float house = dice(lot + cell * 9.);
      vec2 inLot = fract((q + 1.52) / .76) - .5;
      float roof = step(max(abs(inLot.x), abs(inLot.y)), .37) * step(.22, house);
      float park = step(.82, dice(cell + 40.));
      vec3 lotCol = mix(vec3(.10, .125, .16), vec3(.25, .28, .33), house) * (.75 + fine * .5);
      lotCol = mix(lotCol * .5, lotCol, roof);
      lotCol = mix(lotCol, vec3(.045, .15, .075) * (.6 + fine), park);
      col = mix(lotCol, vec3(.030, .036, .048) + fine * .02, street);
      col = mix(col, vec3(.29, .32, .36), walk * .7);
      vec2 along = abs(abs(q.x) - 2.) < abs(abs(q.y) - 2.) ? q.yx : q.xy;
      float mid = abs(abs(along.y) - 2.);
      float clear = step(abs(along.x), 1.45);
      col = mix(col, vec3(.85, .68, .25), lineAt(mid, .02) * step(.5, fract(along.x * 2.)) * clear * .85);
      rough = mix(.78, .42, street);
      // Traffic: warm one way, red the other.
      float lane = lineAt(mid - .16, .045) * clear;
      float cars = smoothstep(.86, 1., sin(along.x * 5. + time * (dice(cell + 3.) > .5 ? 2.4 : -2.2) + dice(cell) * 40.));
      glow += lane * cars * (dice(cell + 3.) > .5 ? vec3(1.6, 1.2, .7) : vec3(1.6, .13, .05));
      float lamp = exp(-dot(abs(q) - 1.5, abs(q) - 1.5) * 34.);
      glow += vec3(1., .62, .26) * lamp * .75;
      vec2 win = fract(inLot * 5.) - .5;
      glow += mix(vec3(.2, .8, 1.), vec3(1., .66, .3), step(.5, dice(lot + 71.))) * roof * (1. - park)
        * step(.72, dice(floor(inLot * 5.) + lot * 7. + cell * 3.)) * step(max(abs(win.x), abs(win.y)), .3) * .5;
      col = mix(col, vec3(.20, .23, .27) * (.6 + fine * .8), cliff);
      glow *= 1. - cliff;
    #elif BIOME == 1
      vec3 grass = mix(vec3(.045, .105, .035), vec3(.17, .19, .06), big);
      vec3 stone = mix(vec3(.13, .125, .12), vec3(.32, .30, .28), fine);
      stone *= .8 + .4 * sin(alt * 9. + big * 7.);
      float snow = smoothstep(1.9, 2.5, alt + big * .9 - cliff * 1.5);
      col = mix(grass * (.7 + fine * .7), stone, clamp(cliff * 1.7 + smoothstep(1.3, 2., alt) * .6, 0., 1.));
      col = mix(col, vec3(.47, .53, .62) * (.8 + fine * .3), snow);
      rough = mix(.94, .55, snow);
    #elif BIOME == 2
      vec2 uv = blockUv(n);
      vec2 cell = floor(uv / 2.5), q = fract(uv / 2.5) - .5;
      float seam = max(lineAt(abs(q.x) - .5, .012), lineAt(abs(q.y) - .5, .012));
      float tone = dice(cell);
      vec2 tread = fract(uv * 3.) - .5;
      float bars = lineAt(tread.x + tread.y * (mod(floor(uv.x * 3.) + floor(uv.y * 3.), 2.) * 2. - 1.), .09);
      col = mix(vec3(.13, .145, .16), vec3(.30, .31, .32), tone) * (.75 + fine * .5) + bars * .025;
      float rust = smoothstep(.52, .78, cloud(p * 1.3 + 9.));
      col = mix(col, vec3(.27, .10, .035) * (.6 + fine), rust * .75);
      float hazard = step(.86, tone) * step(.4, max(abs(q.x), abs(q.y)));
      col = mix(col, step(.5, fract((uv.x + uv.y) * 1.6)) > .5 ? vec3(.80, .46, .03) : vec3(.02), hazard);
      col *= 1. - seam * .8;
      metal = mix(.8, .15, max(rust, hazard)); rough = mix(.5, .85, max(rust, hazard * .5));
      glow += vec3(1.7, .42, .06) * seam * step(.62, dice(cell + 31.)) * (.6 + .4 * sin(time * 1.4 + tone * 20.)) * (1. - cliff);
    #elif BIOME == 3
      vec3 dust = mix(vec3(.31, .105, .045), vec3(.60, .28, .125), big);
      vec3 rock = mix(vec3(.17, .055, .032), vec3(.45, .19, .10), .5 + .5 * sin(alt * 15. + big * 8.));
      col = mix(dust * (.78 + fine * .45), rock * (.7 + fine * .6), clamp(cliff * 2., 0., 1.));
      col = mix(col, vec3(.72, .42, .24), smoothstep(.62, .8, cloud(p * .4 + 3.)) * .4);
      rough = .93;
    #elif BIOME == 4
      float crack = smoothstep(.05, 0., abs(big - .5)) + smoothstep(.028, 0., abs(cloud(p * 1.7 + 5.) - .5)) * .6;
      col = mix(vec3(.10, .24, .36), vec3(.34, .47, .56), smoothstep(.3, .75, fine * .5 + big * .5));
      col = mix(col, vec3(.02, .16, .26), clamp(crack, 0., 1.));
      col = mix(col, vec3(.35, .19, .13), crack * smoothstep(.55, .75, cloud(p * .5 + 8.)) * .5);
      glow += vec3(.015, .20, .30) * crack * .55 + vec3(.01, .07, .12) * cliff;
      rough = mix(.5, .2, crack);
    #elif BIOME == 5
      vec3 basalt = mix(vec3(.028, .024, .026), vec3(.13, .105, .095), fine);
      vec3 sulfur = vec3(.52, .36, .07);
      col = mix(basalt, sulfur * (.6 + fine * .6), smoothstep(.56, .74, big) * .65 * (1. - cliff));
      float vein = smoothstep(.045, 0., abs(cloud(p * .95 + vec3(0., time * .012, 0.)) - .47)) * smoothstep(.85, .1, alt);
      glow += planck(1500. + 420. * sin(time * .9 + big * 18.)) * vein * 1.2;
      rough = .88;
    #elif BIOME == 6
      col = mix(vec3(.115, .118, .125), vec3(.40, .40, .405), smoothstep(.28, .78, big * .75 + fine * .25));
      col *= .72 + fine * .55;
      rough = .97;
    #else
      float vein = smoothstep(.035, 0., abs(cloud(p * .8 + 2.) - .5));
      col = mix(vec3(.022, .027, .042), vec3(.115, .125, .16), fine) * (1. + cliff * .5);
      glow += vec3(.10, .42, 1.) * vein * (.55 + .45 * sin(time * .8 + big * 25.)) * .95;
      metal = .72; rough = .30 + fine * .25;
    #endif
  }
`;

/**
 * Crust material. Keeps three's standard lighting and shadows and replaces the
 * albedo, bump and emission. Cooling follows the engine's own decay law.
 */
export function createCrustMaterial(preset, shared, { bump = true } = {}) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.1 });
  mat.defines = { ...mat.defines, BIOME: BIOMES[preset.biome] ?? 7, ...(bump ? { CRUST_BUMP: 1 } : {}) };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { shore: { value: preset.seaRadius ?? -100 } });
    shader.vertexShader = `
      attribute vec4 heat;
      attribute vec2 form;
      varying vec3 crustPos, crustNormal;
      varying vec4 vHeat;
      varying vec2 vForm;
    ` + shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      crustPos = position; crustNormal = normal; vHeat = heat; vForm = form;`);
    shader.fragmentShader = `
      uniform vec3 air;
      uniform float shore, simTime, cooling, ambientK, time;
      varying vec3 crustPos, crustNormal;
      varying vec4 vHeat;
      varying vec2 vForm;
      vec3 crustGlow; float crustRough; float crustMetal; vec3 crustRadial;
    ` + noiseGLSL + thermalGLSL + waveGLSL + biomeGLSL + shader.fragmentShader
      .replace("#include <map_fragment>", /* glsl */ `
        crustRadial = normalize(crustPos);
        vec3 face = normalize(crustNormal);
        float cliff = smoothstep(.10, .34, 1. - dot(face, crustRadial));
        float alt = length(crustPos) - 44.;
        vec3 col = vec3(.3);
        crustRough = .85; crustMetal = .04; crustGlow = vec3(0.);
        ground(crustPos, crustRadial, cliff, alt - vForm.x, col, crustRough, crustMetal, crustGlow);
        // Dug or heaped ground shows broken bedrock instead of the surface.
        float broken = smoothstep(.10, .55, abs(vForm.x));
        float rubble = cloud(crustPos * 2.6);
        vec3 raw = mix(diffuse * .30, diffuse * .95, rubble) * (.75 + .5 * sin(alt * 11. + rubble * 5.) * step(vForm.x, 0.));
        col = mix(col, raw, broken * .88);
        crustGlow *= 1. - broken;
        crustMetal *= 1. - broken * .7;
        crustRough = mix(crustRough, .93, broken);
        float soot = clamp(vHeat.z * (.75 + rubble * .6), 0., 1.);
        col = mix(col, vec3(.012, .011, .011), soot * .82);
        crustGlow *= 1. - soot;
        // Melt skins over from its cool edges. Cracks stay hot the longest.
        float left = max(.04, exp(-cooling * max(0., simTime - vHeat.w)));
        float kelvin = ambientK + vHeat.x * left;
        float skin = cloud(crustPos * 2.1 + vec3(0., simTime * .03, 0.));
        float crack = 1. - smoothstep(0., .13, abs(skin - .5));
        float open = smoothstep(.55, 1., left * (.65 + vHeat.y * .6) + skin * .25);
        crustGlow += planck(min(kelvin, 6500.)) * mix(crack * .8 + .05, 1., open) * smoothstep(.02, .25, vHeat.y) * .75;
        crustRough = mix(crustRough, .38, vHeat.y * open);
        float coast = 1. - smoothstep(0., .30, alt + 44. - shore);
        col = mix(col, col * .45 + vec3(.05, .045, .035), coast * .7);
        crustRough = mix(crustRough, .35, coast);
        col *= 1. - vForm.y * .45;
        diffuseColor.rgb = col;
      `)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(crustRough, .06, 1.);")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = crustMetal;")
      .replace("#include <normal_fragment_maps>", /* glsl */ `
        #ifdef CRUST_BUMP
          vec3 side = normalize(cross(face, abs(face.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.)));
          vec3 across = cross(face, side);
          float amp = 1. + broken * 1.8;
          float h0 = relief(crustPos) + rubble * broken * .35;
          float hx = relief(crustPos + side * .07) + cloud((crustPos + side * .07) * 2.6) * broken * .35;
          float hy = relief(crustPos + across * .07) + cloud((crustPos + across * .07) * 2.6) * broken * .35;
          vec3 bent = normalize(face - (side * (hx - h0) + across * (hy - h0)) * amp * 5.);
          normal = normalize((viewMatrix * vec4(bent, 0.)).xyz);
        #endif
      `)
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += crustGlow;")
      .replace("#include <opaque_fragment>", /* glsl */ `
        vec4 front = shock(crustPos);
        outgoingLight += vec3(1., .78, .52) * front.x * .32;
        float limb = 1. - clamp(dot(crustRadial, normalize(cameraPosition - crustPos)), 0., 1.);
        outgoingLight += air * .30 * pow(limb, 3.2) * (.35 + .65 * smoothstep(-.3, .5, dot(crustRadial, vec3(.53, .71, .46))));
        #include <opaque_fragment>
      `);
  };
  return mat;
}

export function createSea(preset, shared) {
  const lava = preset.isLavaSea || preset.biome === "volcanic";
  const geo = new THREE.SphereGeometry(preset.seaRadius, 144, 96);
  geo.setAttribute("bed", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(1), 1));
  const mat = new THREE.ShaderMaterial({
    defines: lava ? { LAVA: 1 } : {},
    uniforms: { ...shared, tint: { value: new THREE.Color(preset.seaColorHex) } },
    vertexShader: /* glsl */ `
      attribute float bed;
      varying vec3 world;
      varying float depth;
      void main() {
        world = position;
        depth = bed;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${noiseGLSL}
      ${thermalGLSL}
      ${waveGLSL}
      uniform float time;
      uniform vec3 tint, sun, air;
      varying vec3 world;
      varying float depth;
      float swell(vec3 p) {
        return cloud(p * 1.1 + vec3(.11, .16, -.09) * time) * .62 + grain(p * 4.6 - vec3(.3, .1, .26) * time) * .2;
      }
      void main() {
        vec3 up = normalize(world);
        vec3 side = normalize(cross(up, vec3(.13, 1., .07)));
        vec3 across = cross(up, side);
        vec4 front = shock(world);
        vec3 eye = normalize(cameraPosition - world);
        vec3 color;
        #ifdef LAVA
          vec3 flow = world + vec3(.05, .02, -.04) * time + front.yzw * .5;
          float plate = cloud(flow * .85 + cloud(flow * .4) * 1.6);
          float seam = 1. - smoothstep(0., .10, abs(plate - .5));
          float hot = clamp(seam + smoothstep(.60, .74, plate) * .8 + front.x * 1.5 + smoothstep(.45, .0, depth) * .35, 0., 1.4);
          float pulse = .9 + .1 * sin(time * 1.1 + plate * 30.);
          color = planck(950. + 1150. * hot * pulse) * (.25 + hot) + vec3(.022, .014, .012) * (1. - min(hot, 1.));
        #else
          float h = swell(world);
          float hx = swell(world + side * .12), hy = swell(world + across * .12);
          vec3 n = normalize(up - (side * (hx - h) + across * (hy - h)) * 1.9 - front.yzw * 1.3);
          float day = .28 + .72 * smoothstep(-.35, .75, dot(up, sun));
          float shallow = exp(-max(depth, 0.) * 1.7);
          vec3 body = mix(tint * .30, tint * .55 + vec3(.0, .20, .22), shallow) * day;
          body += vec3(0., .10, .12) * smoothstep(.45, .8, h) * day;
          float fres = .03 + .97 * pow(1. - max(dot(n, eye), 0.), 5.);
          color = mix(body, air * .5 * day + vec3(.03, .05, .09), fres);
          vec3 halfway = normalize(eye + sun);
          float spec = max(dot(n, halfway), 0.);
          color += vec3(1., .88, .68) * (pow(spec, 420.) * 4.5 + pow(spec, 48.) * .16) * day;
          float lap = sin(depth * 15. - time * 1.5 + h * 9.) * .5 + .5;
          float foam = smoothstep(.36, .03, depth) * (.35 + .65 * lap) * smoothstep(.32, .55, grain(world * 8. + time * .2) + shallow * .15);
          foam += clamp(front.x * 1.1, 0., 1.) * smoothstep(.25, .6, grain(world * 7.));
          color = mix(color, vec3(.62, .72, .78) * day, clamp(foam * .7, 0., .7));
        #endif
        float limb = 1. - max(dot(up, eye), 0.);
        color += air * .22 * pow(limb, 3.2);
        gl_FragColor = vec4(color, 1.);
      }`,
  });
  return new THREE.Mesh(geo, mat);
}

/** Thin weather that thickens toward the limb, so it never hides the target. */
export function createCloudShell(preset, shared, radius) {
  const styles = {
    city: [0xa9c4e8, 0.5], alpine: [0xf2f7ff, 0.62], foundry: [0x8d6f5c, 0.55],
    mars: [0xe0a070, 0.36], ice: [0xdff3ff, 0.3], volcanic: [0x6b4a3c, 0.62],
  };
  const style = styles[preset.biome];
  if (!style) return null;
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 72, 48), new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { ...shared, tint: { value: new THREE.Color(style[0]) }, cover: { value: style[1] } },
    vertexShader: "varying vec3 world; void main(){ world = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: /* glsl */ `
      ${noiseGLSL}
      ${waveGLSL}
      uniform float time, cover;
      uniform vec3 tint, sun;
      varying vec3 world;
      void main() {
        vec3 up = normalize(world);
        float facing = abs(dot(up, normalize(cameraPosition - world)));
        vec4 front = shock(world);
        vec3 p = up * 5.2 + vec3(time * .012, 0., time * .008) + front.yzw * .12;
        float d = cloud(p + cloud(p * 1.7) * .9);
        float a = smoothstep(.50, .72, d) * cover * smoothstep(.92, .35, facing) * smoothstep(0., .2, facing);
        a *= 1. - clamp(front.x * 2., 0., 1.);
        if (a < .004) discard;
        float lit = .16 + .84 * smoothstep(-.35, .7, dot(up, sun)) - (cloud(p + sun * .16) - d) * 1.5;
        gl_FragColor = vec4(tint * clamp(lit, .05, 1.3), a);
      }`,
  }));
  mesh.renderOrder = 3;
  mesh.raycast = () => {};
  return mesh;
}
