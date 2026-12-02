const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_VERTS = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1]
].map(normalize);
const ICO_FACES = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1]
];
function normalize(v) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}
function mid(a, b) {
  return normalize([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
}
function icosahedron(radius) {
  const pos = [];
  const idx = [];
  for (const f of ICO_FACES) {
    const base = pos.length / 3;
    for (const vi of f) pos.push(ICO_VERTS[vi][0] * radius, ICO_VERTS[vi][1] * radius, ICO_VERTS[vi][2] * radius);
    idx.push(base, base + 1, base + 2);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}
function icosphere(radius, subdiv) {
  let tris = ICO_FACES.map((f) => [ICO_VERTS[f[0]], ICO_VERTS[f[1]], ICO_VERTS[f[2]]]);
  for (let s = 0; s < subdiv; s++) {
    const next = [];
    for (const [a, b, c] of tris) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    tris = next;
  }
  const pos = [];
  const nrm = [];
  const idx = [];
  const map = /* @__PURE__ */ new Map();
  const vert = (v) => {
    const key = `${v[0].toFixed(6)},${v[1].toFixed(6)},${v[2].toFixed(6)}`;
    const hit = map.get(key);
    if (hit !== void 0) return hit;
    const id = pos.length / 3;
    pos.push(v[0] * radius, v[1] * radius, v[2] * radius);
    nrm.push(v[0], v[1], v[2]);
    map.set(key, id);
    return id;
  };
  for (const [a, b, c] of tris) idx.push(vert(a), vert(b), vert(c));
  return { positions: new Float32Array(pos), normals: new Float32Array(nrm), indices: new Uint32Array(idx) };
}
icosahedron(0.85);
icosphere(0.85, 1);
const meshDemoNeeStrategy = {
  id: "pathtracer",
  measurement: { camera: { type: "pinhole", fov: 0.7 }, maxBounces: 6 },
  estimator: { directLighting: "nee", russianRoulette: { startDepth: 4 }, accumulation: { type: "average" } },
  view: { tonemap: { type: "reinhard" } }
};
const meshDemoPtStrategy = {
  ...meshDemoNeeStrategy,
  id: "pt",
  estimator: { ...meshDemoNeeStrategy.estimator, directLighting: "none" }
};
export {
  meshDemoNeeStrategy as a,
  meshDemoPtStrategy as m
};
