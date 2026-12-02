const cylinderStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: 0.8 },
    maxBounces: 6
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
export {
  cylinderStrategy as c
};
