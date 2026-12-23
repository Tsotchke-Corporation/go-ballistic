import { stepNBodyInterleavedReference } from "@ulg-src/runtime/simulationModuleRegistry.js";

export const PHYSICS_DT = 1 / 60;

// ULG's interleaved layout is [xyz, mass, velocity.xyz, radius]. Each test
// body sees the fixed planet, never other shells or neighboring MPM samples.
// The planet has unit mass in these coordinates, so gravity is the world's GM.
// The heightfield uses a center directly below the body to give uniform down.
export function advanceBody(pos, vel, dt, gm, center = null) {
  const input = new Float32Array(16);
  input.set(pos);
  input[3] = 1;
  input.set(vel, 4);
  if (center) input.set(center, 8);
  input[11] = 1;
  const { bodies } = stepNBodyInterleavedReference(input, { dt, gravity: gm, softening: 1e-6 });
  for (let axis = 0; axis < 3; axis++) {
    pos[axis] = bodies[axis];
    vel[axis] = bodies[axis + 4];
  }
}
