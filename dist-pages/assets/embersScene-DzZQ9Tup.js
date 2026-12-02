const measurement = { camera: { type: "pinhole", fov: 0.9 }, maxBounces: 5 };
const view = { tonemap: { type: "reinhard" } };
const embersStrategy = {
  id: "nee-bvh",
  measurement,
  estimator: { directLighting: "nee", lightSelection: "bvh", russianRoulette: { startDepth: 3 }, accumulation: { type: "average" } },
  view
};
const embersMisStrategy = {
  id: "mis-bvh",
  measurement,
  estimator: { directLighting: "mis", lightSelection: "bvh", russianRoulette: { startDepth: 3 }, accumulation: { type: "average" } },
  view
};
const embersPtStrategy = {
  id: "pt",
  measurement,
  estimator: { directLighting: "none", russianRoulette: { startDepth: 3 }, accumulation: { type: "average" } },
  view
};
export {
  embersMisStrategy as a,
  embersStrategy as b,
  embersPtStrategy as e
};
