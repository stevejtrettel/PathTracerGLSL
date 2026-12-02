import { P as PRIMITIVES } from "./index-Bk-EykXj.js";
const BOUND_FIELDS = {
  sphere: (p, v) => {
    const c = v.center;
    return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - v.radius;
  },
  box: (p, v) => {
    const c = v.center, h = v.halfSize;
    const d = [0, 1, 2].map((i) => Math.abs(p[i] - c[i]) - h[i]);
    return Math.hypot(...d.map((x) => Math.max(x, 0))) + Math.min(Math.max(d[0], Math.max(d[1], d[2])), 0);
  },
  cylinder: (p, v) => {
    const c = v.center;
    const dx = Math.hypot(p[0] - c[0], p[2] - c[2]) - v.radius;
    const dy = Math.abs(p[1] - c[1]) - v.halfHeight;
    return Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  }
};
const IDENT = /^[a-z][a-zA-Z0-9]*$/;
const rowsKey = (params) => JSON.stringify(params.map((p) => [p.name, p.kind, p.shape, p.required, p.default ?? null]));
function defineSDF(spec) {
  const { name } = spec;
  if (!IDENT.test(name)) {
    throw new Error(`defineSDF('${name}'): name must be a lower-camel identifier (it becomes the GLSL symbol prefix and struct name)`);
  }
  const structName = name[0].toUpperCase() + name.slice(1);
  const existing = PRIMITIVES[name];
  if (existing !== void 0) {
    if (existing.local === true && existing.glsl === spec.glsl && rowsKey(existing.params) === rowsKey(spec.params)) {
      registerLocal(spec);
      return name;
    }
    throw new Error(existing.local === true ? `defineSDF('${name}'): a DIFFERENT scene-local field is already registered under this name — scene-local names are global to the session, pick a distinct one` : `defineSDF('${name}'): collides with the registry primitive '${name}' — pick a distinct name`);
  }
  if (spec.params.length === 0) {
    throw new Error(`defineSDF('${name}'): declare at least one parameter row (a zero-field GLSL struct is illegal — a 'size' length row is the usual minimum)`);
  }
  for (const row of spec.params) {
    if (!IDENT.test(row.name)) throw new Error(`defineSDF('${name}'): row '${row.name}' is not a lower-camel identifier`);
    if (row.kind === "point") {
      throw new Error(`defineSDF('${name}'): row '${row.name}' is kind 'point' — scene-local fields are CANONICAL (fable-sdf-contract §2): author the field at the origin and place it with transform.position`);
    }
    if (row.required === (row.default !== void 0)) {
      throw new Error(`defineSDF('${name}'): row '${row.name}' must be required XOR carry a default`);
    }
    if ((row.kind === "vector" || row.kind === "direction") && row.shape !== "vec3") {
      throw new Error(`defineSDF('${name}'): row '${row.name}' (${row.kind}) must be shape 'vec3'`);
    }
  }
  if (spec.glsl.includes("__")) {
    throw new Error(`defineSDF('${name}'): '__' is reserved in GLSL identifiers (ANGLE rejects it)`);
  }
  if (!new RegExp(`float\\s+${name}_sdf\\s*\\(\\s*vec3\\s+\\w+\\s*,\\s*${structName}\\b`).test(spec.glsl)) {
    throw new Error(`defineSDF('${name}'): glsl must define float ${name}_sdf(vec3 p, ${structName} s)`);
  }
  if (new RegExp(`${name}_sdf_(intersect|refine)\\s*\\(`).test(spec.glsl)) {
    throw new Error(`defineSDF('${name}'): ${name}_sdf_intersect / ${name}_sdf_refine are GENERATED (fable-sdf-contract §4) — delete the hand copies`);
  }
  if (spec.uvChart === true && !new RegExp(`vec2\\s+${name}_uv\\s*\\(\\s*vec3\\s+\\w+\\s*,\\s*${structName}\\b`).test(spec.glsl)) {
    throw new Error(`defineSDF('${name}'): uvChart declared but glsl does not define vec2 ${name}_uv(vec3 p, ${structName} s)`);
  }
  const mb = spec.marchBound;
  if (mb !== "unbounded") {
    const bd = PRIMITIVES[mb.type];
    if (bd === void 0 || !bd.provides.analytic || BOUND_FIELDS[mb.type] === void 0) {
      throw new Error(`defineSDF('${name}'): marchBound type '${mb.type}' must be a registry analytic bounding primitive (${Object.keys(BOUND_FIELDS).join(", ")})`);
    }
  }
  registerLocal(spec);
  return name;
}
function registerLocal(spec, _structName) {
  const d = {
    type: spec.name,
    params: spec.params,
    glsl: spec.glsl,
    provides: { sdf: true, analytic: false },
    similarityClosed: false,
    marchBound: spec.marchBound,
    ...spec.stepBudget !== void 0 ? { stepBudget: spec.stepBudget } : {},
    ...spec.refine !== void 0 ? { refine: spec.refine } : {},
    ...spec.uvChart === true ? { uvChart: true } : {},
    local: true,
    ...spec.field !== void 0 ? { fieldTwin: spec.field } : {}
  };
  PRIMITIVES[spec.name] = d;
}
defineSDF({
  name: "tangle",
  params: [
    { name: "size", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    // The quartic's constant c — the morph dial. 11.8 is the classic tangle cube.
    { name: "shape", kind: "scalar", shape: "number", required: false, default: 11.8 }
  ],
  glsl: `
float tangle_sdf(vec3 p, Tangle t) {
    vec3 q = p / t.size;
    vec3 q2 = q * q;
    float f = dot(q2, q2) - 5.0 * dot(q, q) + t.shape;
    float g = length(4.0 * q2 * q - 10.0 * q);
    // Curvature-safe step (2nd-order envelope): the Hessian is diag(12q_i^2 - 10),
    // norm <= 54 on the clip cell (H = 60 with margin), so
    // d = (sqrt(g^2 + 2H|f|) - g)/H NEVER overestimates the distance to {f = 0} --
    // ~f/g near the surface (fast), ~sqrt(2|f|/H) far from it (safe). Replaces the
    // WRONG 0.5*f/|grad f|_local step, whose overshoot where the gradient steepens
    // ahead of the ray was the concentric-ring artifact (glass-lab, Aug 11).
    float H = 60.0;
    float d = (sqrt(g * g + 2.0 * H * abs(f)) - g) / H * sign(f);
    float clip = (max(abs(q.x), max(abs(q.y), abs(q.z))) - 2.3) * t.size;
    return max(d * t.size, clip);
}
`,
  field: (p, v) => {
    const s = v.size;
    const q = p.map((x) => x / s);
    const f = q[0] ** 4 + q[1] ** 4 + q[2] ** 4 - 5 * (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]) + v.shape;
    const g = Math.hypot(...q.map((x) => 4 * x * x * x - 10 * x));
    const H = 60;
    const d = (Math.sqrt(g * g + 2 * H * Math.abs(f)) - g) / H * Math.sign(f);
    const clip = (Math.max(Math.abs(q[0]), Math.abs(q[1]), Math.abs(q[2])) - 2.3) * s;
    return Math.max(d * s, clip);
  },
  marchBound: { type: "box", values: (v) => ({ halfSize: [2.3 * v.size, 2.3 * v.size, 2.3 * v.size] }) },
  refine: 4
});
defineSDF({
  name: "gyroid",
  params: [
    { name: "radius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    // Lattice period — one full gyroid cell per `cell` of world distance.
    { name: "cell", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "thickness", kind: "length", shape: "number", required: false, default: 0.03, constraint: { kind: "positive" } }
  ],
  // w = sin kx cos ky + sin ky cos kz + sin kz cos kx, k = 2π/cell.
  // |∂w/∂x| ≤ k(|cos kx cos ky| + |sin kz sin kx|) ≤ k(|cos kx| + |sin kx|) ≤ √2·k per
  // axis ⇒ |∇w| ≤ √6·k ≈ 2.45k, so w/(2.5k) never overestimates the distance to the
  // level set (the sdf clauses). NOTE the coupled scale this forces on the shell:
  // |w| ≤ √(3/2)·... maxes ≈ 1.5, so the estimate tops out at ~0.6/k — a `thickness`
  // above that makes the shell swallow the whole ball (the first render of this very
  // scene was a solid sphere). |·| − thickness shells it; max() with the exact ball
  // field clips it, and a max of conservative fields is conservative — the sphere
  // bound below is exact by construction.
  glsl: `
float gyroid_sdf(vec3 p, Gyroid g) {
    float k = TWO_PI / g.cell;
    float w = sin(k * p.x) * cos(k * p.y) + sin(k * p.y) * cos(k * p.z) + sin(k * p.z) * cos(k * p.x);
    float shell = abs(w) / (2.5 * k) - g.thickness;
    return max(shell, length(p) - g.radius);
}
`,
  field: (p, v) => {
    const k = 2 * Math.PI / v.cell;
    const w = Math.sin(k * p[0]) * Math.cos(k * p[1]) + Math.sin(k * p[1]) * Math.cos(k * p[2]) + Math.sin(k * p[2]) * Math.cos(k * p[0]);
    const shell = Math.abs(w) / (2.5 * k) - v.thickness;
    return Math.max(shell, Math.hypot(p[0], p[1], p[2]) - v.radius);
  },
  marchBound: { type: "sphere", values: (v) => ({ radius: v.radius }) },
  // A conservative estimate converges geometrically (ratio 1 − 1/3.5 per step), so
  // the default 512 is far more than this smooth field needs.
  stepBudget: 256
});
const customFieldsStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: 0.85 },
    maxBounces: 8
  },
  estimator: {
    directLighting: "mis",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
export {
  customFieldsStrategy as c
};
