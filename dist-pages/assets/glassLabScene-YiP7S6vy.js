import "./customFieldsScene-Dbdx9QwB.js";
const bounces = (n) => ({
  id: `b${n}`,
  measurement: { camera: { type: "pinhole", fov: 0.85 }, maxBounces: n },
  estimator: {
    directLighting: "mis",
    russianRoulette: { startDepth: 6 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
});
const glassLabStrategies = [bounces(4), bounces(8), bounces(16), bounces(32)];
export {
  glassLabStrategies as g
};
