const absorbFor = (tint, depth) => tint.map((c) => -Math.log(Math.max(c, 1e-4)) / depth);
function gFromBlur(blur) {
  if (blur <= 0) return 1;
  if (blur >= 1) return 0;
  const r = blur * blur;
  const a = 1 - r;
  const f = (mu) => (a + r * mu) / Math.sqrt(a * a + 2 * r * a * mu + r * r);
  const N = 2e4;
  const h = 2 / N;
  let s = f(-1) + f(1);
  for (let i = 1; i < N; i++) s += f(-1 + i * h) * (i % 2 ? 4 : 2);
  return s * h / 3 / 2;
}
function preset(s) {
  const sigma_s = 1 / s.mfp;
  const medium = {
    sigma_s: [sigma_s, sigma_s, sigma_s],
    sigma_a: absorbFor(s.tint, s.depth),
    phase_g: gFromBlur(s.blur)
  };
  return s.roughness > 0 ? { model: "rough_dielectric", ior: s.ior, roughness: s.roughness, medium } : { model: "dielectric", ior: s.ior, medium };
}
const JADE = { tint: [0.22, 0.68, 0.52], depth: 0.3, mfp: 0.1, blur: 0.8, ior: 1.5, roughness: 0 };
const PORCELAIN = { tint: [0.94, 0.92, 0.87], depth: 0.5, mfp: 0.02, blur: 1, ior: 1.5, roughness: 0 };
const WAX = { tint: [0.95, 0.55, 0.28], depth: 0.5, mfp: 0.12, blur: 0.9, ior: 1.5, roughness: 0.45 };
const MILK = { tint: [0.93, 0.95, 1], depth: 3, mfp: 0.03, blur: 1, ior: 1.35, roughness: 0 };
const MARBLE = { tint: [0.93, 0.91, 0.86], depth: 1, mfp: 0.06, blur: 1, ior: 1.5, roughness: 0.08 };
({
  materials: {
    porcelain: preset(PORCELAIN),
    milk: preset(MILK),
    marble: preset(MARBLE),
    jade: preset(JADE),
    wax: preset(WAX),
    // The nested pair's own two materials, from the original's scene knobs:
    //   core:  subsurface({absorb: absorbFor(coreTint, coreDepth), ior: 1.4, mfp: 0.12, blur: 1.0})
    //   shell: glass({absorb: absorbFor([0.9, 0.93, 0.96], 3.0), ior: 1.5})
    core: preset({
      tint: [0.22, 0.68, 0.52],
      depth: 0.4,
      mfp: 0.12,
      blur: 1,
      ior: 1.4,
      roughness: 0
    }),
    shell_glass: {
      medium: { sigma_a: absorbFor([0.9, 0.93, 0.96], 3) }
    }
  }
});
const camera = { type: "pinhole", fov: 0.75 };
const walkRoulette = { startDepth: 12, maxSurvival: 0.999 };
const originalPresetsStrategy = {
  id: "presets",
  measurement: { camera, maxBounces: 256 },
  estimator: {
    directLighting: "mis",
    russianRoulette: walkRoulette,
    volumeSampling: "analytic",
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const originalPresetsDeepStrategy = {
  ...originalPresetsStrategy,
  id: "presets-1024",
  measurement: { camera, maxBounces: 1024 }
};
const originalPresetsNoScatterStrategy = {
  ...originalPresetsStrategy,
  id: "noscatter",
  measurement: { camera, maxBounces: 256, scattering: "ignored" }
};
export {
  originalPresetsDeepStrategy as a,
  originalPresetsStrategy as b,
  originalPresetsNoScatterStrategy as o
};
