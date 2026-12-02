const laserScene = {
  lights: [
    // Three beams fanning from the upper left. Radii are thin (laser look);
    // emission is per-beam irradiance E (W/m²) — B2's delta-direction rung.
    { kind: "beam", position: [-2.8, 2.6, 2.4], direction: [1.5, -0.8, -1.6], radius: 0.06, emission: [70, 3, 3] },
    // Aimed exactly at the ball: direction = center − position.
    { kind: "beam", position: [-2.8, 1.8, 2], direction: [3.4, -0.7, -3], radius: 0.06, emission: [4, 70, 4] },
    { kind: "beam", position: [-2.8, 0.9, 1.6], direction: [1.8, -0.15, -1.4], radius: 0.06, emission: [3, 3, 70] },
    // A dim cool wash so the room reads at all outside the shafts.
    { kind: "point", position: [0, 3, 2.2], emission: [0.6, 0.7, 0.9] }
  ]
  // No environment: black — the shafts are the only structure in the air.
};
({
  lights: [
    laserScene.lights[0],
    { kind: "softbeam", position: [-2.8, 1.8, 2], direction: [3.4, -0.7, -3], radius: 0.06, divergence: 0.035, emission: [1040, 18200, 1040] },
    laserScene.lights[2],
    laserScene.lights[3]
  ]
});
const laserNeeStrategy = {
  id: "pt-nee",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.8, min: 0.3, max: 1.4 } },
    maxBounces: 6
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
  // neon cores roll off instead of clipping
};
const laserMisStrategy = {
  ...laserNeeStrategy,
  id: "pt-mis",
  estimator: { ...laserNeeStrategy.estimator, directLighting: "mis" }
};
export {
  laserNeeStrategy as a,
  laserMisStrategy as l
};
