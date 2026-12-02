import { p as parseOBJ, c as cactusObj } from "./cactus-CI8VZDH1.js";
import { w as withPose } from "./strategy-C92iY-bB.js";
const glassCactus = (material) => parseOBJ(cactusObj, { material, smoothNormals: true, closed: true });
const glowCactus = parseOBJ(cactusObj, { material: "glow", smoothNormals: true });
const cactusAt = (mesh, name, position, angle, scale) => ({
  ...mesh,
  name,
  transform: { position, rotation: { axis: [0, 1, 0], angle }, scale }
});
({
  objects: [
    { type: "quad", parameters: { corner: [-8, 0, -8], edge1: [0, 0, 16], edge2: [16, 0, 0] }, material: "ground" },
    // The lamp: an emissive cactus — a REAL mesh light (uniform-area CDF over its 1152
    // triangles; sampleAsLight defaults on). Slightly raised stage center.
    cactusAt(glowCactus, "lantern", [0, 0, 0], 0.4, 1.25),
    // Three colored-glass cacti CLOSE around the lantern — transmitted glow is the
    // point of colored glass, so they stand where the light shines through them.
    cactusAt(glassCactus("glass_green"), "green", [-1.15, 0, 0.5], 2.1, 1),
    cactusAt(glassCactus("glass_amber"), "amber", [1.05, 0, 0.7], -1.2, 0.9),
    cactusAt(glassCactus("glass_blue"), "blue", [0.65, 0, -1], 3.6, 1.05)
  ]
});
const base = {
  id: "pathtracer",
  measurement: { camera: { type: "pinhole", fov: 0.8 }, maxBounces: 12 },
  estimator: { directLighting: "nee", russianRoulette: { startDepth: 5 }, accumulation: { type: "average" } },
  view: { tonemap: { type: "reinhard" } }
};
const cactiStrategy = withPose(base, [0.3, 1.45, 3.9], [0, 0.72, 0]);
({
  ...cactiStrategy,
  estimator: { ...cactiStrategy.estimator }
});
