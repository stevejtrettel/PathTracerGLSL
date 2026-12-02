const HOLE_A = [-0.45, 1.1, 0];
const HOLE_B = [0.45, 1.1, 0];
const v3 = (p) => `vec3(${p[0].toFixed(3)}, ${p[1].toFixed(3)}, ${p[2].toFixed(3)})`;
`pow(1.0 + u_bh_mass / max(length(p - ${v3(HOLE_A)}), 0.0001) + u_bh_mass / max(length(p - ${v3(HOLE_B)}), 0.0001), 2.0)`;
const blackholeStrategy = {
  id: "pt",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.9, min: 0.3, max: 1.4 } },
    maxBounces: 24
  },
  estimator: {
    directLighting: "none",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
export {
  blackholeStrategy as b
};
