const measurement = { camera: { type: "pinhole", fov: 0.95 }, maxBounces: 4 };
const view = { tonemap: { type: "reinhard" } };
const sdfFieldTableStrategy = {
  id: "table",
  measurement,
  estimator: { directLighting: "nee", objectDispatch: "table", russianRoulette: { startDepth: 3 }, accumulation: { type: "average" } },
  view
};
export {
  sdfFieldTableStrategy as s
};
