import { a as instance } from "./instance-BMU60RJ0.js";
const P = 2, Q = 3;
const R_MAJOR = 3.2, R_MINOR = 1.05;
const COUNT = 3e3;
function knotPoint(t) {
  const r = R_MAJOR + R_MINOR * Math.cos(Q * t);
  return [r * Math.cos(P * t), R_MINOR * Math.sin(Q * t), r * Math.sin(P * t)];
}
function knotTangent(t) {
  const h = 1e-4;
  const a = knotPoint(t - h), b = knotPoint(t + h);
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const n = Math.hypot(d[0], d[1], d[2]);
  return [d[0] / n, d[1] / n, d[2] / n];
}
function alignYTo(dir) {
  const dot = Math.max(-1, Math.min(1, dir[1]));
  const axis = [dir[2], 0, -dir[0]];
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len < 1e-8) return { axis: [1, 0, 0], angle: dot > 0 ? 0 : Math.PI };
  return { axis: [axis[0] / len, axis[1] / len, axis[2] / len], angle: Math.acos(dot) };
}
function knotPlacements(phase, count) {
  const out = [];
  for (let i = phase; i < count; i += 3) {
    const t = i / count * Math.PI * 2;
    out.push({
      position: knotPoint(t),
      rotation: alignYTo(knotTangent(t)),
      scale: 0.55 + 0.28 * Math.sin(7 * t) * Math.cos(3 * t)
    });
  }
  return out;
}
function knotObjects(count) {
  return [
    // The floor is ANALYTIC (shape-not-backend picks it): an unbounded plane has no
    // march bound to declare, so a marched one would be visited by every ray.
    { type: "plane", parameters: { normal: [0, 1, 0], offset: 2.4 }, material: "floor" },
    instance(
      { type: "cylinder", parameters: { radius: 0.16, halfHeight: 0.34 }, material: "brass", backend: "sdf" },
      knotPlacements(0, count),
      "knot_links"
    ),
    instance(
      { type: "box", parameters: { halfSize: [0.13, 0.3, 0.13] }, material: "jade", backend: "sdf" },
      knotPlacements(1, count),
      "knot_rungs"
    ),
    instance(
      { type: "sphere", parameters: { radius: 0.17 }, material: "coral", backend: "sdf" },
      knotPlacements(2, count),
      "knot_beads"
    )
  ];
}
({
  objects: knotObjects(COUNT)
});
const sdfKnotStrategy = {
  id: "knot",
  measurement: { camera: { type: "pinhole", fov: 0.85 }, maxBounces: 4 },
  estimator: { directLighting: "nee", objectDispatch: "table", russianRoulette: { startDepth: 3 }, accumulation: { type: "average" } },
  view: { tonemap: { type: "reinhard" } }
};
export {
  sdfKnotStrategy as s
};
