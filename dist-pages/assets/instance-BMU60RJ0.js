import { f as foldPlacementIntoParameters } from "./index-Bk-EykXj.js";
function instance(prototype, placements, opts) {
  const o = typeof opts === "string" ? { name: opts } : opts ?? {};
  return {
    kind: "instanced",
    prototype,
    placements,
    ...o.name !== void 0 ? { name: o.name } : {},
    ...o.attributes !== void 0 ? { attributes: o.attributes } : {}
  };
}
function grid(counts, spacing, center = [0, 0, 0], scale) {
  const [nx, ny, nz] = counts;
  const out = [];
  const off = (n) => (n - 1) / 2;
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      for (let z = 0; z < nz; z++) {
        out.push({
          position: [
            center[0] + (x - off(nx)) * spacing,
            center[1] + (y - off(ny)) * spacing,
            center[2] + (z - off(nz)) * spacing
          ],
          ...{}
        });
      }
    }
  }
  return out;
}
const CLOUD_SHAPES = {
  sphere: { type: "sphere", parameters: { radius: 1 } },
  cube: { type: "box", parameters: { halfSize: [1, 1, 1] } }
};
function instanceCloud(table, opts) {
  const proto = CLOUD_SHAPES[opts.shape];
  if (proto === void 0) {
    throw new Error(`instanceCloud: unknown shape '${opts.shape}' — known: ${Object.keys(CLOUD_SHAPES).join(", ")}`);
  }
  const n = table.count;
  let sizes = table.sizes;
  if (opts.size !== void 0) {
    sizes = new Float32Array(n);
    for (let i = 0; i < n; i++) sizes[i] = opts.size(table.scalars, i);
  }
  let parameters = { ...proto.parameters };
  if (opts.sizeScale !== void 0 && opts.sizeScale !== 1) {
    if (sizes !== void 0) {
      const scaled = new Float32Array(n);
      for (let i = 0; i < n; i++) scaled[i] = opts.sizeScale * sizes[i];
      sizes = scaled;
    } else {
      parameters = foldPlacementIntoParameters(proto.type, parameters, {
        rotation: [0, 0, 0, 1],
        translation: [0, 0, 0],
        scale: opts.sizeScale
      });
    }
  }
  let colors = table.colors;
  if (opts.color !== void 0) {
    colors = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const [r, g, b] = opts.color(table.scalars, i);
      colors[3 * i] = r;
      colors[3 * i + 1] = g;
      colors[3 * i + 2] = b;
    }
  }
  return {
    kind: "instanced",
    prototype: { type: proto.type, parameters, material: opts.material },
    placements: {
      count: n,
      positions: table.positions,
      ...sizes !== void 0 ? { sizes } : {},
      ...table.orientations !== void 0 ? { orientations: table.orientations } : {}
    },
    ...colors !== void 0 ? { attributes: { [opts.colorDrives ?? "albedo"]: colors } } : {},
    ...opts.name !== void 0 ? { name: opts.name } : {}
  };
}
function scatter(count, extent, opts = {}) {
  const { y = 0, seed = 1, scaleMin = 1, scaleMax = 1 } = opts;
  let s = seed >>> 0;
  const rnd = () => {
    s = s * 1664525 + 1013904223 >>> 0;
    return s / 4294967296;
  };
  const out = [];
  for (let i = 0; i < count; i++) {
    const px = (rnd() * 2 - 1) * extent;
    const pz = (rnd() * 2 - 1) * extent;
    const angle = rnd() * Math.PI * 2;
    const scale = scaleMin + rnd() * (scaleMax - scaleMin);
    out.push({ position: [px, y, pz], rotation: { axis: [0, 1, 0], angle }, scale });
  }
  return out;
}
export {
  instance as a,
  grid as g,
  instanceCloud as i,
  scatter as s
};
