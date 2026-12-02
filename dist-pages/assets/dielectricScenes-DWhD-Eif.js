const submergedStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: 0.7 },
    maxBounces: 12
    // TIR chains inside the sphere; paths that TIR at the pool walls just die
  },
  estimator: {
    directLighting: "none",
    russianRoulette: null,
    // witness protocol: RR off
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
export {
  submergedStrategy as s
};
