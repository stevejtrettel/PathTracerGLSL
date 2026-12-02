import { s as subsurfaceMedium } from "./subsurface-D8VfAoM3.js";
const translucent = (medium) => ({
  model: "rough_dielectric",
  ior: 1.4,
  roughness: { param: "sss.roughness", default: 0.18, min: 0, max: 0.7 },
  medium
});
({
  materials: {
    // ---- the row, translucent to dense. Values are chosen to DESCRIBE each material, not
    // to reproduce anything earlier: `color` is what the bead should read as and `radius` is
    // how far light travels inside it. Beads are 0.64 across, so the free-path count in each
    // comment is just 0.64/radius, and the α the inversion asked for is printed with it. ----
    //
    // JADE. Deep green with real absorption in red — the inversion gives red α 0.71 against
    // green's 0.96, so the colour is transport rather than a tint. Generously translucent at
    // 4 free paths across: long clear flights between scatters keep a glassy core instead of
    // turning it chalky.
    jade: translucent(subsurfaceMedium({ color: [0.26, 0.62, 0.4], radius: 0.16 })),
    // SKIN. The defining feature is that its three channels travel very different distances,
    // so the radius is authored per channel in roughly the ratio production uses: red crosses
    // only 1.6 free paths, green 4.6, blue 8.0. Red therefore carries furthest and bleeds
    // through shadow terminators while blue stays a surface effect.
    skin: translucent(subsurfaceMedium({ color: [0.85, 0.6, 0.5], radius: [0.4, 0.14, 0.08] })),
    // ALABASTER. Warm creamy stone, 5.8 free paths across — obviously translucent at the rim
    // and solid through the middle.
    alabaster: translucent(subsurfaceMedium({ color: [0.9, 0.8, 0.62], radius: 0.11 })),
    // PORCELAIN. Dense and near-white: 9.1 free paths across, with α ≈ 0.999. Light enters,
    // forgets its direction entirely, and leaves as glow — a solid white object lit from
    // inside rather than on its surface.
    porcelain: translucent(subsurfaceMedium({ color: [0.94, 0.92, 0.88], radius: 0.07 })),
    // MILK. The densest and most nearly lossless: 12.8 across at α ≈ 0.9997, which is
    // ~3000 collisions before absorption. This is the slow bead, and it is the one where
    // key 2's truncation shows first. Deliberately kept just under the inversion's clamp —
    // a pure-white target would ask for a medium that never absorbs at all.
    milk: translucent(subsurfaceMedium({ color: [0.95, 0.96, 0.97], radius: 0.05 })),
    // The smooth-shell control: identical interior to `porcelain`, delta boundary.
    porcelain_smooth: {
      medium: subsurfaceMedium({ color: [0.94, 0.92, 0.88], radius: 0.07 })
    }
  }
});
const camera = { type: "pinhole", fov: 0.85 };
const rr = { startDepth: 8, maxSurvival: 0.98 };
const sssStrategy = {
  id: "sss",
  measurement: { camera, maxBounces: 128 },
  estimator: {
    directLighting: "mis",
    russianRoulette: rr,
    volumeSampling: "analytic",
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const sssShortStrategy = {
  ...sssStrategy,
  id: "sss-8",
  measurement: { camera, maxBounces: 8 }
};
const sssNoScatterStrategy = {
  ...sssStrategy,
  id: "noscatter",
  measurement: { camera, maxBounces: 128, scattering: "ignored" }
};
const sssPtStrategy = {
  ...sssStrategy,
  id: "sss-pt",
  estimator: { ...sssStrategy.estimator, directLighting: "none" }
};
export {
  sssNoScatterStrategy as a,
  sssShortStrategy as b,
  sssStrategy as c,
  sssPtStrategy as s
};
