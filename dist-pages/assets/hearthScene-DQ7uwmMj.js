const hearthNeeStrategy = {
  id: "pt-nee",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.85, min: 0.3, max: 1.4 } },
    maxBounces: 8
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const hearthPtStrategy = {
  ...hearthNeeStrategy,
  id: "pt",
  estimator: { ...hearthNeeStrategy.estimator, directLighting: "none" }
};
export {
  hearthNeeStrategy as a,
  hearthPtStrategy as h
};
