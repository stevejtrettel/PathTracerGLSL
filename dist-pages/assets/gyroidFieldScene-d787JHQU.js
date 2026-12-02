import "./customFieldsScene-Dbdx9QwB.js";
const gyroidFieldStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: 0.9 },
    maxBounces: 6
  },
  estimator: {
    directLighting: "mis",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
export {
  gyroidFieldStrategy as g
};
