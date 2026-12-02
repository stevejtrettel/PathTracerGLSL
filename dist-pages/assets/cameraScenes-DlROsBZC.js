function fisheyeStrategy(projection) {
  return {
    id: `fisheye-${projection}`,
    measurement: { camera: { type: "fisheye", projection, fov: Math.PI }, maxBounces: 10 },
    estimator: {
      directLighting: "nee",
      russianRoulette: { startDepth: 3 },
      accumulation: { type: "average" }
    },
    view: { tonemap: { type: "reinhard" } }
  };
}
const cornellCylindricalStrategy = {
  id: "cylindrical",
  measurement: { camera: { type: "cylindrical", hfov: 240 }, maxBounces: 10 },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const cornellOrthoStrategy = {
  id: "orthographic",
  measurement: { camera: { type: "orthographic", scale: 1.6 }, maxBounces: 10 },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const cornellEquirectStrategy = {
  id: "equirect",
  measurement: { camera: { type: "equirect" }, maxBounces: 10 },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const cornellThinlensStrategy = {
  id: "thinlens",
  measurement: {
    camera: {
      type: "thinlens",
      fov: { param: "camera.fov", default: 0.8, min: 0.3, max: 1.5 },
      aperture: 0.15,
      focusDistance: 4
    },
    maxBounces: 10
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
export {
  cornellEquirectStrategy as a,
  cornellOrthoStrategy as b,
  cornellCylindricalStrategy as c,
  cornellThinlensStrategy as d,
  fisheyeStrategy as f
};
