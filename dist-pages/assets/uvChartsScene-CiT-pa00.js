const uvChartsNeeStrategy = {
  id: "pt-nee",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.9, min: 0.3, max: 1.4 } },
    maxBounces: 6
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const uvChartsPtStrategy = {
  ...uvChartsNeeStrategy,
  id: "pt",
  estimator: { ...uvChartsNeeStrategy.estimator, directLighting: "none" }
};
export {
  uvChartsNeeStrategy as a,
  uvChartsPtStrategy as u
};
