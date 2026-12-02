const chromeMisStrategy = {
  id: "pt-mis",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.75, min: 0.3, max: 1.4 } },
    maxBounces: 8
  },
  estimator: {
    directLighting: "mis",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
  // neutral highlight roll-off on the bright disk reflections
};
const chromeNeeStrategy = {
  ...chromeMisStrategy,
  id: "pt-nee",
  estimator: { ...chromeMisStrategy.estimator, directLighting: "nee" }
};
const chromePtStrategy = {
  ...chromeMisStrategy,
  id: "pt",
  estimator: { ...chromeMisStrategy.estimator, directLighting: "none" }
};
export {
  chromeNeeStrategy as a,
  chromeMisStrategy as b,
  chromePtStrategy as c
};
