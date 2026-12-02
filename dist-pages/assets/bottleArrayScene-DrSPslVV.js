import { s as subsurfaceMedium } from "./subsurface-D8VfAoM3.js";
const SHELL = {
  baseRadius: 0.26,
  baseHeight: 0.34,
  neckRadius: 0.13,
  neckHeight: 0.22,
  thickness: 0.05,
  rounded: 0.06,
  smoothJoin: 0.13,
  punt: 0.1
};
const TARGET_COLOR = [0.94, 0.92, 0.88];
const COLUMNS = [0.08, 0.04, 0.02, 0.01];
const ROWS = [
  { tag: "fwd", g: 0.8, z: 1.3, offset: 0 },
  // forward  — needs the highest α
  { tag: "iso", g: 0, z: 0.1, offset: 0.42 },
  // isotropic — the reference row
  { tag: "back", g: -0.6, z: -1.1, offset: 0 }
  // backward — needs the lowest α
];
const SPACING = 0.85;
const columnX = (i) => (i - (COLUMNS.length - 1) / 2) * SPACING;
const objects = [
  {
    type: "plane",
    name: "table",
    parameters: { normal: [0, 1, 0], offset: 0 },
    material: "slate"
  }
];
const lights = [];
for (const row of ROWS) {
  for (let c = 0; c < COLUMNS.length; c++) {
    const name = `p${c + 1}_${row.tag}`;
    const x = columnX(c) + row.offset;
    subsurfaceMedium({
      color: TARGET_COLOR,
      radius: COLUMNS[c],
      anisotropy: row.g
    });
    objects.push({
      type: "bottle",
      name: `b${c + 1}_${row.tag}`,
      parameters: { ...SHELL },
      material: name,
      transform: { position: [x, SHELL.baseHeight, row.z] }
    });
    lights.push({
      kind: "sphere",
      position: [x, SHELL.baseHeight + 0.14, row.z],
      radius: 0.06,
      emission: [40, 26, 15]
    });
  }
}
lights.push({
  kind: "quad",
  corner: [-3, 3.6, -2.4],
  edge1: [6, 0, 0],
  edge2: [0, 0, 4.4],
  emission: [1.1, 1.2, 1.5]
});
const camera = { type: "pinhole", fov: 0.82 };
const bottleArrayStrategy = {
  id: "wedge",
  measurement: { camera, maxBounces: 64 },
  estimator: {
    directLighting: "mis",
    // See sssLabScene.ts: a high-albedo walk barely dims, so the usual roulette ceiling
    // becomes the terminator and pays each survivor a compounding boost. Unbiased either
    // way — this is a variance choice, and these walls are tens of events deep.
    russianRoulette: { startDepth: 10, maxSurvival: 0.98 },
    volumeSampling: "analytic",
    // Twelve marched shells: each ray descends the scene TLAS to the one leaf it hits
    // instead of min-marching all twelve fields at every step.
    objectDispatch: "table",
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const bottleArrayNoScatterStrategy = {
  ...bottleArrayStrategy,
  id: "noscatter",
  measurement: { camera, maxBounces: 64, scattering: "ignored" }
};
const bottleArrayDeepStrategy = {
  ...bottleArrayStrategy,
  id: "wedge-128",
  measurement: { camera, maxBounces: 128 }
};
const bottleArrayUnrolledStrategy = {
  ...bottleArrayStrategy,
  id: "unrolled",
  estimator: { ...bottleArrayStrategy.estimator, objectDispatch: "unrolled" }
};
export {
  bottleArrayDeepStrategy as a,
  bottleArrayUnrolledStrategy as b,
  bottleArrayNoScatterStrategy as c,
  bottleArrayStrategy as d
};
