const C = [0, 1.25, 0];
const v3 = (p) => `vec3(${p[0].toFixed(3)}, ${p[1].toFixed(3)}, ${p[2].toFixed(3)})`;
`pow(1.0 + u_bh_mass / max(length(p - ${v3(C)}), 0.0001), 2.0)`;
`8.0 * exp(-pow((length(vec2(p.x - ${C[0].toFixed(3)}, p.z - ${C[2].toFixed(3)})) - 0.55) / 0.18, 2.0)) * exp(-pow((p.y - ${C[1].toFixed(3)}) / 0.05, 2.0))`;
const accretionStrategy = {
  id: "pt",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.85, min: 0.3, max: 1.4 } },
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
  accretionStrategy as a
};
