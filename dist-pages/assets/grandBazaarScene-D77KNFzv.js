import { a as instance, s as scatter } from "./instance-BMU60RJ0.js";
import { w as withPose } from "./strategy-C92iY-bB.js";
import { p as parseOBJ, c as cactusObj } from "./cactus-CI8VZDH1.js";
function hueRGB(h, sat, v) {
  const f = (n) => {
    const k = (n + h * 6) % 6;
    return v - v * sat * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}
const cactus = parseOBJ(cactusObj, { material: "flora", smoothNormals: true });
function build() {
  let s = 20260721 >>> 0;
  const rnd = () => {
    s = s * 1664525 + 1013904223 >>> 0;
    return s / 4294967296;
  };
  const materials = {
    ground: { model: "lambert", albedo: [0.4, 0.39, 0.37] },
    flora: { model: "lambert", albedo: [0.2, 0.5, 0.25] },
    accent: { model: "lambert", albedo: [0.8, 0.65, 0.4] },
    chrome: { model: "mirror", f0: [0.9, 0.9, 0.92] }
  };
  for (let i = 0; i < 12; i++) {
    materials[`c${i}`] = { model: "lambert", albedo: hueRGB(i / 12, 0.5 + 0.25 * (i % 3 / 2), 0.78) };
  }
  const mat = () => `c${Math.floor(rnd() * 12)}`;
  const objects = [
    // RESIDUAL: the unbounded floor + a driven orb you can fly with a slider.
    { type: "plane", parameters: { normal: [0, 1, 0], offset: 0 }, material: "ground", backend: "analytic" },
    { type: "sphere", parameters: { radius: 0.5 }, material: "chrome", transform: { position: { param: "grand.orb", default: [0, 3.2, 0] } }, name: "orb" },
    // Three distinct cactus MESHES (each its own table leaf + BLAS).
    { ...cactus, transform: { position: [-4.5, 0, -3], rotation: { axis: [0, 1, 0], angle: 0.8 }, scale: 1.6 }, name: "cactus_a" },
    { ...cactus, transform: { position: [4.2, 0, -4], rotation: { axis: [0, 1, 0], angle: 2.4 }, scale: 2 }, name: "cactus_b" },
    { ...cactus, transform: { position: [0.5, 0, -6], rotation: { axis: [0, 1, 0], angle: 4.1 }, scale: 1.3 }, name: "cactus_c" },
    // A 150-instance pebble batch (ONE table leaf → its own TLAS).
    instance(
      { type: "sphere", parameters: { radius: 0.16 }, material: "accent" },
      scatter(150, 8.5, { y: 0.16, seed: 9, scaleMin: 0.5, scaleMax: 1.4 }),
      "pebbles"
    )
  ];
  for (let i = 0; i < 250; i++) {
    const r = 0.12 + rnd() * rnd() * 0.55;
    objects.push({
      type: "sphere",
      parameters: { center: [(rnd() * 2 - 1) * 9, r + rnd() * 2.2, (rnd() * 2 - 1) * 9], radius: r },
      material: mat()
    });
  }
  for (let i = 0; i < 60; i++) {
    const w = 0.4 + rnd() * 0.9;
    objects.push({
      type: "quad",
      parameters: {
        corner: [(rnd() * 2 - 1) * 8.5, 1.2 + rnd() * 3.2, (rnd() * 2 - 1) * 8.5],
        edge1: [w, 0, (rnd() - 0.5) * 0.4],
        edge2: [(rnd() - 0.5) * 0.4, 0, w]
      },
      material: mat()
    });
  }
  for (let i = 0; i < 40; i++) {
    objects.push({
      type: "disk",
      parameters: {
        center: [(rnd() * 2 - 1) * 8, 0.8 + rnd() * 2.8, (rnd() * 2 - 1) * 8],
        radius: 0.2 + rnd() * 0.35,
        normal: [rnd() - 0.5, 0.6 + rnd() * 0.6, rnd() - 0.5]
      },
      material: mat()
    });
  }
  return { objects, materials };
}
build();
const base = {
  id: "table",
  measurement: { camera: { type: "pinhole", fov: 0.9 }, maxBounces: 5 },
  estimator: { directLighting: "nee", russianRoulette: { startDepth: 3 }, objectDispatch: "table", accumulation: { type: "average" } },
  view: { tonemap: { type: "reinhard" } }
};
const grandBazaarStrategy = withPose(base, [0, 6.5, 13.5], [0, 1.2, 0]);
({
  ...grandBazaarStrategy,
  estimator: { ...grandBazaarStrategy.estimator }
});
