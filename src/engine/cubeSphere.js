/** Indexed cube sphere with one shared vertex wherever faces meet. */
const AXES = [
  [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
];

/** `grid` holds the shared vertex id of every face node, row by row. */
export function buildCubeSphere(segments) {
  const normals = [];
  const index = [];
  const seen = new Map();
  const row = segments + 1;
  const grid = new Uint32Array(6 * row * row);
  AXES.forEach(([u, v, w], face) => {
    const ids = [];
    for (let y = 0; y <= segments; y += 1) {
      for (let x = 0; x <= segments; x += 1) {
        // Equal angles keep triangles near the cube corners from bunching up.
        const a = Math.tan(((x / segments) * 2 - 1) * Math.PI / 4);
        const b = Math.tan(((y / segments) * 2 - 1) * Math.PI / 4);
        const l = Math.hypot(a, b, 1);
        const p = [0, 1, 2].map((i) => (u[i] * a + v[i] * b + w[i]) / l);
        const edge = x === 0 || y === 0 || x === segments || y === segments;
        const key = edge ? p.map((c) => Math.round(c * 1e5)).join() : null;
        let id = key ? seen.get(key) : undefined;
        if (id === undefined) {
          id = normals.length / 3;
          normals.push(...p);
          if (key) seen.set(key, id);
        }
        ids.push(id);
      }
    }
    grid.set(ids, face * row * row);
    for (let y = 0; y < segments; y += 1) {
      for (let x = 0; x < segments; x += 1) {
        const i = y * row + x;
        const [a, b, c, d] = [ids[i], ids[i + 1], ids[i + row], ids[i + row + 1]];
        index.push(a, b, d, a, d, c);
      }
    }
  });
  return { directions: new Float32Array(normals), index: new Uint32Array(index), grid, segments };
}

/** Bilinear lookup of one value per vertex at a unit direction. */
export function sampleCubeSphere(sphere, values, n) {
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  const face = ax >= ay && ax >= az ? (n[0] > 0 ? 0 : 1) : ay >= az ? (n[1] > 0 ? 2 : 3) : n[2] > 0 ? 4 : 5;
  const [u, v, w] = AXES[face];
  const along = n[0] * w[0] + n[1] * w[1] + n[2] * w[2];
  const s = sphere.segments;
  const cell = (axis) => (Math.atan((n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2]) / along) * 4 / Math.PI + 1) * 0.5 * s;
  const x = Math.max(0, Math.min(s, cell(u))), y = Math.max(0, Math.min(s, cell(v)));
  const i = Math.min(s - 1, Math.floor(x)), j = Math.min(s - 1, Math.floor(y));
  const fx = x - i, fy = y - j, row = s + 1, at = face * row * row + j * row + i;
  const g = sphere.grid;
  const lo = values[g[at]] * (1 - fx) + values[g[at + 1]] * fx;
  const hi = values[g[at + row]] * (1 - fx) + values[g[at + row + 1]] * fx;
  return lo * (1 - fy) + hi * fy;
}

/** Up to four neighbors per vertex, -1 where a cube corner has only three. */
export function cubeSphereNeighbors({ directions, grid, segments }) {
  const out = new Int32Array((directions.length / 3) * 4).fill(-1);
  const link = (a, b) => {
    for (let k = a * 4; k < a * 4 + 4; k += 1) {
      if (out[k] === b) return;
      if (out[k] < 0) { out[k] = b; return; }
    }
  };
  const row = segments + 1;
  for (let f = 0; f < 6; f += 1) for (let y = 0; y < row; y += 1) for (let x = 0; x < row; x += 1) {
    const at = f * row * row + y * row + x, a = grid[at];
    if (x < segments) { link(a, grid[at + 1]); link(grid[at + 1], a); }
    if (y < segments) { link(a, grid[at + row]); link(grid[at + row], a); }
  }
  return out;
}
