import { a as instance } from "./instance-BMU60RJ0.js";
function hueRGB(h, s, v) {
  const f = (n) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}
function sphereCloud(count, seed) {
  let s = seed >>> 0;
  const rnd = () => {
    s = s * 1664525 + 1013904223 >>> 0;
    return s / 4294967296;
  };
  const placements = [];
  const albedos = [];
  for (let i = 0; i < count; i++) {
    placements.push({
      position: [(rnd() * 2 - 1) * 4.5, 0.5 + rnd() * 4, (rnd() * 2 - 1) * 4.5],
      scale: 0.35 + rnd() * 0.75
    });
    albedos.push(hueRGB(rnd(), 0.45 + rnd() * 0.3, 0.8));
  }
  return { placements, albedos };
}
const cloud = sphereCloud(500, 12345);
({
  objects: [
    { type: "quad", parameters: { corner: [-12, 0, -12], edge1: [0, 0, 24], edge2: [24, 0, 0] }, material: "floor" },
    // 500 spheres from ONE prototype + a placement texture + a per-instance albedo
    // table — the whole cloud is one batch with ONE material.
    instance(
      { type: "sphere", parameters: { radius: 1 }, material: "orb" },
      cloud.placements,
      { name: "cloud", attributes: { albedo: cloud.albedos } }
    )
  ]
});
const spheresStrategy = {
  id: "tlas",
  measurement: { camera: { type: "pinhole", fov: 0.85 }, maxBounces: 5 },
  estimator: { directLighting: "nee", russianRoulette: { startDepth: 4 }, instanceAccel: "tlas", accumulation: { type: "average" } },
  view: { tonemap: { type: "reinhard" } }
};
const spheresLinearStrategy = {
  ...spheresStrategy,
  id: "linear",
  estimator: { ...spheresStrategy.estimator, instanceAccel: "linear" }
};
export {
  spheresStrategy as a,
  spheresLinearStrategy as s
};
