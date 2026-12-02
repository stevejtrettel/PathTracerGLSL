const marbleStrategy = {
  id: "pt",
  measurement: {
    camera: { type: "pinhole", fov: 0.7 },
    maxBounces: 32
  },
  estimator: {
    directLighting: "none",
    // no explicit lights; the panel is a path-only emitter
    russianRoulette: { startDepth: 4 },
    volumeSampling: "analytic",
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const marbleNoScatterStrategy = {
  ...marbleStrategy,
  id: "pt-noscatter",
  measurement: { ...marbleStrategy.measurement, scattering: "ignored" }
};
const mistStrategy = {
  id: "pt-nee",
  measurement: {
    camera: { type: "pinhole", fov: 1 },
    maxBounces: 12
    // shafts are 1–2 scatter events; ground bounce adds a few
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    volumeSampling: "analytic",
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
export {
  marbleNoScatterStrategy as a,
  marbleStrategy as b,
  mistStrategy as m
};
