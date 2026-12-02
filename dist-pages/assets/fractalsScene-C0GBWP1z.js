const fractalsStrategy = {
  id: "pathtracer",
  measurement: { camera: { type: "pinhole", fov: 0.8 }, maxBounces: 6 },
  estimator: {
    directLighting: "mis",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
export {
  fractalsStrategy as f
};
