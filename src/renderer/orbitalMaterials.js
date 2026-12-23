import * as THREE from "three";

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

const noiseGLSL = /* glsl */ `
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
export function createOrbitalSky(renderer, preset, field, spawnNormal) {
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
  const target = new THREE.WebGLCubeRenderTarget(512, {
    depthBuffer: false, colorSpace: THREE.SRGBColorSpace,
  });
  new THREE.CubeCamera(.1, 400, target).update(renderer, background);
  sky.geometry.dispose();
  sky.material.dispose();
  return target;
}

export function createSea(preset, field) {
  const lava = preset.isLavaSea || preset.biome === "volcanic";
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      field: { value: field },
      time: { value: 0 },
      sea: { value: new THREE.Color(preset.seaColorHex) },
      lava: { value: lava },
    },
    vertexShader: /* glsl */ `
      varying vec3 world;
      void main() {
        world = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${noiseGLSL}
      uniform float time;
      uniform bool lava;
      uniform vec3 sea;
      varying vec3 world;
      void main() {
        vec3 n = normalize(world);
        vec3 v = normalize(cameraPosition - world);
        float rim = 1. - max(dot(n,v),0.);
        float ripple = cloud(world * 1.5 + vec3(.07, .14, .12) * time);
        float wave = grain(world * 5. + ripple * 2.);
        float light = dot(n, normalize(vec3(.6, 1., .25))) * .35 + .65;
        vec3 color;
        if (lava) {
          float crust = smoothstep(.40,.63,ripple + .1*wave);
          color = mix(vec3(2.8,.62,.025),sea*.18,crust);
          color += vec3(1.1,.23,.01)*smoothstep(.80,.98,wave);
        } else {
          color = mix(sea*.56, vec3(.018,.33,.54), ripple*ripple) * light;
          color += vec3(.045,.35,.56)*rim*rim;
          float glint = pow(max(0.,dot(n,normalize(v + normalize(vec3(.55,.8,.1))))),36.);
          color += vec3(.64,.87,1.) * glint * (.09+smoothstep(.52,.84,wave));
        }
        gl_FragColor = vec4(color,1.);
      }
    `,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(preset.seaRadius, 96, 64), mat);
}

// Preserve the standard lighting, shadow and optical material pipeline. Only
// albedo, coast highlights and atmospheric scattering are art directed here.
export function shadeCrust(mat, preset, field) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.field = { value: field };
    shader.uniforms.air = { value: new THREE.Color(preset.atmosphereHex) };
    shader.uniforms.shore = { value: preset.seaRadius ?? -100 };
    shader.vertexShader = "varying vec3 crustPos;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\n crustPos = position;",
    );
    shader.fragmentShader = noiseGLSL + /* glsl */ `
      uniform vec3 air;
      uniform float shore;
      varying vec3 crustPos;
    ` + shader.fragmentShader.replace("#include <map_fragment>", /* glsl */ `
      vec3 radial = normalize(crustPos);
      vec3 weight = pow(abs(radial), vec3(8.));
      weight /= dot(weight,vec3(1.));
      vec3 p = crustPos * .063;
      vec3 rock = texture2D(map,p.yz).rgb * weight.x +
                  texture2D(map,p.xz).rgb * weight.y +
                  texture2D(map,p.xy).rgb * weight.z;
      float veins = cloud(crustPos * 1.2);
      float cracks = grain(crustPos * 4. + veins * 3.);
      diffuseColor.rgb *= (.37 + rock * 1.52) * (.48 + veins*.74 + cracks*.45);
      float coast = 1. - smoothstep(.0,.23,length(crustPos)-shore);
      diffuseColor.rgb += vec3(.17,.15,.12)*coast;
    `).replace("#include <opaque_fragment>", /* glsl */ `
      float edge = 1.-clamp(dot(radial,normalize(cameraPosition - crustPos)),0.,1.);
      outgoingLight += air*(.33*pow(edge,3.) + .085*coast);
      #include <opaque_fragment>
    `);
  };
}
