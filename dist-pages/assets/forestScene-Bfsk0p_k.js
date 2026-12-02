import { p as parseOBJ, c as cactusObj } from "./cactus-CI8VZDH1.js";
import { a as instance, s as scatter, g as grid } from "./instance-BMU60RJ0.js";
const cactus = parseOBJ(cactusObj, { material: "cactus" });
({
  objects: [
    { type: "quad", parameters: { corner: [-20, 0, -20], edge1: [0, 0, 40], edge2: [40, 0, 0] }, material: "sand" },
    // 300 cacti from ONE prototype BLAS — a random-Y-rotated, size-varied scatter, TLAS-traversed.
    instance(cactus, scatter(300, 16, { seed: 7, scaleMin: 0.6, scaleMax: 1.6 }), "cacti"),
    // A back row of instanced analytic spheres (same placement machinery, analytic prototype).
    instance(
      { type: "sphere", parameters: { radius: 0.6 }, material: "stone" },
      grid([7, 1, 1], 2.6, [0, 0.6, -10]),
      "stones"
    )
  ]
});
const forestStrategy = {
  id: "tlas",
  measurement: { camera: { type: "pinhole", fov: 0.8 }, maxBounces: 5 },
  estimator: { directLighting: "nee", russianRoulette: { startDepth: 4 }, instanceAccel: "tlas", accumulation: { type: "average" } },
  view: { tonemap: { type: "reinhard" } }
};
const forestLinearStrategy = {
  ...forestStrategy,
  id: "linear",
  estimator: { ...forestStrategy.estimator, instanceAccel: "linear" }
};
export {
  forestStrategy as a,
  forestLinearStrategy as f
};
