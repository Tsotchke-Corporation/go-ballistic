import * as THREE from "three";
import { GPU_DEBRIS_CAPACITY } from "../engine/ulgGpuDebris.js";
import { thermalGLSL } from "./thermalPalette.js";

/**
 * Draws the WebGPU debris frame as lit, tumbling grains that glow at their own
 * temperature. All motion and heat come from the solver.
 */
export function createDebrisView({ scene, thermal, preset }) {
  const source = new THREE.IcosahedronGeometry(1, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", source.attributes.position);
  geo.setAttribute("normal", source.attributes.normal);
  const frame = new THREE.InstancedInterleavedBuffer(new Float32Array(GPU_DEBRIS_CAPACITY * 8), 8);
  frame.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("grain", new THREE.InterleavedBufferAttribute(frame, 4, 0));
  geo.setAttribute("drift", new THREE.InterleavedBufferAttribute(frame, 4, 4));
  geo.instanceCount = 0;

  const material = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0.05, flatShading: true });
  const ground = new THREE.Color(preset.baseColorHex).lerp(new THREE.Color(preset.rimColorHex), 0.3);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { thermal: { value: thermal }, ground: { value: ground }, masonry: { value: new THREE.Color(0x8d867b) } });
    shader.vertexShader = `
      attribute vec4 grain, drift;
      varying float kelvin, kind, tone;
      mat3 tumble(vec3 a) {
        vec3 s = sin(a), c = cos(a);
        return mat3(c.y * c.z, c.y * s.z, -s.y, s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y,
          c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y);
      }
    ` + shader.vertexShader
      .replace("#include <beginnormal_vertex>", `
        float id = float(gl_InstanceID);
        tone = fract(sin(id * 12.9898) * 43758.5453);
        kelvin = grain.w;
        kind = floor(drift.w / 4.);
        float size = drift.w - kind * 4.;
        mat3 turn = tumble(vec3(id * 1.7, id * 2.3, id * .9) + grain.xyz * 1.6);
        vec3 objectNormal = turn * normal;`)
      .replace("#include <begin_vertex>", `
        vec3 grainShape = vec3(1., .62 + tone * .4, .8);
        vec3 transformed = turn * (position * grainShape) * size;
        // Hot, fast droplets smear along their path.
        float speed = length(drift.xyz);
        if (speed > 1. && kelvin > 1300.) { vec3 d = drift.xyz / speed; transformed += d * dot(transformed, d) * min(2.5, speed * .16); }
        transformed += grain.xyz;`);
    shader.fragmentShader = `varying float kelvin, kind, tone; uniform vec3 ground, masonry;` + thermalGLSL + shader.fragmentShader
      .replace("#include <color_fragment>", "diffuseColor.rgb = mix(ground, masonry, step(.5, kind)) * (.35 + tone * .75) * (1. - .55 * smoothstep(500., 1100., kelvin));")
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += planck(kelvin) * smoothstep(780., 1250., kelvin) * 1.3;");
  };
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.visible = false;
  mesh.raycast = () => {};
  scene.add(mesh);
  let last = null;

  return {
    sync(next) {
      const count = next?.count || 0;
      mesh.visible = count > 0;
      geo.instanceCount = count;
      if (!count || next === last) return;
      last = next;
      frame.array.set(next.data.subarray(0, count * 8));
      frame.clearUpdateRanges();
      frame.addUpdateRange(0, count * 8);
      frame.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      source.dispose();
      geo.dispose();
      material.dispose();
    },
  };
}
