const sdfShapesStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: 0.85 },
    maxBounces: 8
  },
  estimator: {
    directLighting: "mis",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const sdfShapesPtStrategy = {
  ...sdfShapesStrategy,
  id: "pt",
  estimator: { ...sdfShapesStrategy.estimator, directLighting: "none" }
};
export {
  sdfShapesStrategy as a,
  sdfShapesPtStrategy as s
};
