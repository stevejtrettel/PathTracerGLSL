import { s as subsurfaceMedium } from "./subsurface-D8VfAoM3.js";
({
  materials: {
    // GLAZED PORCELAIN — a lightly-rough refractive surface over a dense, very
    // high-albedo interior, authored the way the material actually reads: near-white with a
    // warm bias, and light travelling 0.017 units between scatters. That makes the 0.05 wall
    // ~2.9 free paths — a *few*, not a solid — while the 0.52 solid ball beside it is ~31 and
    // therefore opaque. The inversion asks for α ≈ 0.999 to reach this colour, so a trapped
    // path needs thousands of collisions to absorb and escapes through the near wall long
    // before that. THAT is the glow.
    // The glaze roughness is not cosmetic: it is the non-delta exit lobe NEE needs.
    porcelain: {
      medium: subsurfaceMedium({ color: [0.94, 0.92, 0.88], radius: 0.017 })
    },
    // CELADON — a translucent green glaze: light travels ~3× further than in the porcelain,
    // so across the 0.17 tube it is ~3.4 free paths and stays deep and glassy rather than
    // turning chalky. Its red α is 0.76 against green's 0.97, so the green is transport.
    celadon: {
      medium: subsurfaceMedium({ color: [0.3, 0.66, 0.5], radius: 0.05 })
    }
  }
});
const camera = { type: "pinhole", fov: 0.72 };
const porcelainStrategy = {
  id: "lanterns",
  measurement: { camera, maxBounces: 64 },
  estimator: {
    directLighting: "mis",
    // startDepth 10 / maxSurvival 0.98, both deliberately above the defaults: a walk
    // through a few free paths of wall is TENS of events long, and a high-albedo path
    // barely dims, so with the usual settings roulette (rather than the throughput)
    // becomes the terminator and pays for each survivor with a compounding 1/p boost —
    // visible as fireflies. Letting the first 10 events run un-rouletted removes that
    // from exactly the depths this scene lives at. Unbiased either way; variance only.
    russianRoulette: { startDepth: 10, maxSurvival: 0.98 },
    volumeSampling: "analytic",
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const porcelainNoScatterStrategy = {
  ...porcelainStrategy,
  id: "noscatter",
  measurement: { camera, maxBounces: 64, scattering: "ignored" }
};
const porcelainPtStrategy = {
  ...porcelainStrategy,
  id: "lanterns-pt",
  estimator: { ...porcelainStrategy.estimator, directLighting: "none" }
};
export {
  porcelainNoScatterStrategy as a,
  porcelainStrategy as b,
  porcelainPtStrategy as p
};
