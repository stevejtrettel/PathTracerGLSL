const skyPtStrategy = {
  id: "pt",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.9, min: 0.3, max: 1.5 } },
    maxBounces: 6
  },
  estimator: {
    directLighting: "none",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
({
  estimator: { ...skyPtStrategy.estimator }
});
const skyMisStrategy = {
  ...skyPtStrategy,
  id: "pt-mis",
  estimator: { ...skyPtStrategy.estimator, directLighting: "mis" }
};
const furnaceSkyNeeStrategy = {
  estimator: {
    directLighting: "nee",
    russianRoulette: null,
    accumulation: { type: "average" }
  }
};
({
  estimator: { ...furnaceSkyNeeStrategy.estimator }
});
({
  estimator: { ...furnaceSkyNeeStrategy.estimator }
});
({
  estimator: { ...skyPtStrategy.estimator }
});
({
  estimator: { ...skyPtStrategy.estimator }
});
const procSkyMisStrategy = { ...skyMisStrategy };
({
  estimator: { ...skyMisStrategy.estimator }
});
({
  estimator: { ...procSkyMisStrategy.estimator }
});
const TONEMAPS = ["agx", "aces", "khronos", "reinhard", "hable", "gt", "none"];
const baseStrategy = {
  id: "agx",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.9, min: 0.3, max: 1.5 } },
    maxBounces: 6
  },
  estimator: {
    directLighting: "mis",
    // the sky env is samplable → cleanest estimate
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const tonemapStrategies = TONEMAPS.map((type) => ({
  ...baseStrategy,
  id: type,
  view: { tonemap: { type } }
}));
export {
  tonemapStrategies as t
};
