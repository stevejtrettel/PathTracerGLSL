const cornellBox = {
  objects: [
    // Floor
    {
      type: "plane",
      parameters: { normal: [0, 1, 0], offset: 0 },
      material: "white"
    },
    // Ceiling at y=2
    {
      type: "plane",
      parameters: { normal: [0, -1, 0], offset: 2 },
      material: "white"
    },
    // Back wall at z=-2
    {
      type: "plane",
      parameters: { normal: [0, 0, 1], offset: 2 },
      material: "white"
    },
    // Left wall at x=-1.5 (red)
    {
      type: "plane",
      parameters: { normal: [1, 0, 0], offset: 1.5 },
      material: "red"
    },
    // Right wall at x=1.5 (green)
    {
      type: "plane",
      parameters: { normal: [-1, 0, 0], offset: 1.5 },
      material: "green"
    },
    // Front wall at z=5 (behind camera)
    {
      type: "plane",
      parameters: { normal: [0, 0, -1], offset: 5 },
      material: "white"
    },
    // Tall box
    {
      type: "box",
      parameters: { center: [-0.5, 0.6, -0.5], halfSize: [0.3, 0.6, 0.3] },
      material: "white"
    },
    // Sphere
    {
      type: "sphere",
      parameters: { center: [0.5, 0.4, 0.3], radius: 0.4 },
      material: "clay"
    }
  ]
};
const cornellStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.8, min: 0.3, max: 1.5 } },
    maxBounces: 10
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const fogcubeStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: 0.8 },
    maxBounces: 6
  },
  estimator: {
    directLighting: "none",
    russianRoulette: null,
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const rayleighStrategy = {
  id: "pathtracer",
  measurement: { camera: { type: "pinhole", fov: 0.8 }, maxBounces: 8 },
  estimator: { directLighting: "none", russianRoulette: { startDepth: 4 }, accumulation: { type: "average" } },
  view: { tonemap: { type: "reinhard" } }
};
const groundfogStrategy = {
  id: "pt-nee-het",
  measurement: { camera: { type: "pinhole", fov: 0.9 }, maxBounces: 24 },
  estimator: {
    directLighting: "nee",
    volumeSampling: "delta-tracking",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
({
  // Walls only — the blobs are the subject.
  objects: cornellBox.objects.filter((o) => "type" in o && o.type === "plane")
});
const fogblobsStrategy = {
  id: "pt-nee-het",
  measurement: { camera: { type: "pinhole", fov: 0.9 }, maxBounces: 24 },
  estimator: {
    directLighting: "nee",
    volumeSampling: "delta-tracking",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
({
  objects: [
    ...cornellBox.objects.filter((o) => "type" in o && o.type === "plane")
  ]
});
const glowblobsStrategy = {
  id: "pt-nee-het",
  measurement: { camera: { type: "pinhole", fov: 0.9 }, maxBounces: 24 },
  estimator: {
    directLighting: "nee",
    volumeSampling: "delta-tracking",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const glowblobsPtStrategy = {
  ...glowblobsStrategy,
  id: "pt-het",
  estimator: { ...glowblobsStrategy.estimator, directLighting: "none" }
};
export {
  glowblobsPtStrategy as a,
  glowblobsStrategy as b,
  fogcubeStrategy as c,
  cornellStrategy as d,
  fogblobsStrategy as f,
  groundfogStrategy as g,
  rayleighStrategy as r
};
