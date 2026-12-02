import { i as instanceCloud } from "./instance-BMU60RJ0.js";
import { w as withPose } from "./strategy-C92iY-bB.js";
const MAGIC = 1414745673;
const VERSION = 1;
const NAME_BYTES = 32;
function parseInstances(buffer) {
  if (buffer.byteLength < 48) throw new Error(`inst: buffer too small for a header (${buffer.byteLength} bytes)`);
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC) throw new Error("inst: bad magic — not a '.inst' file");
  const version = view.getUint32(4, true);
  if (version !== VERSION) throw new Error(`inst: unsupported version ${version} (loader speaks ${VERSION})`);
  const count = view.getUint32(8, true);
  if (count === 0) throw new Error("inst: count is 0 — nothing to place");
  const flags = view.getUint32(12, true);
  if ((flags & -8) !== 0) {
    throw new Error(`inst: unknown flag bits 0x${(flags & -8).toString(16)} — file written by a newer format version`);
  }
  const aabbF = new Float32Array(buffer, 16, 6);
  const aabb = {
    min: [aabbF[0], aabbF[1], aabbF[2]],
    max: [aabbF[3], aabbF[4], aabbF[5]]
  };
  if (!aabbF.every(Number.isFinite) || aabb.min.some((v, a) => v > aabb.max[a])) {
    throw new Error("inst: header AABB is non-finite or empty");
  }
  const k = view.getUint32(40, true);
  const namesEnd = 44 + k * NAME_BYTES;
  if (buffer.byteLength < namesEnd + 4) throw new Error("inst: buffer truncated in the column-name table");
  const dec = new TextDecoder();
  const names = [];
  for (let c = 0; c < k; c++) {
    const raw = new Uint8Array(buffer, 44 + c * NAME_BYTES, NAME_BYTES);
    const end = raw.indexOf(0);
    const name = dec.decode(raw.subarray(0, end === -1 ? NAME_BYTES : end));
    if (name.length === 0) throw new Error(`inst: scalar column ${c} has an empty name`);
    names.push(name);
  }
  if (new Set(names).size !== names.length) throw new Error("inst: duplicate scalar column names");
  const provLen = view.getUint32(namesEnd, true);
  const provPadded = provLen + 3 & -4;
  const headerBytes = namesEnd + 4 + provPadded;
  if (buffer.byteLength < headerBytes) throw new Error("inst: buffer truncated in the provenance string");
  const provenance = dec.decode(new Uint8Array(buffer, namesEnd + 4, provLen));
  const expectFloats = 3 * count + ((flags & 1) !== 0 ? count : 0) + ((flags & 2) !== 0 ? 3 * count : 0) + ((flags & 4) !== 0 ? 4 * count : 0) + k * count;
  if (buffer.byteLength !== headerBytes + expectFloats * 4) {
    throw new Error(`inst: byte length ${buffer.byteLength} does not match header arithmetic (${headerBytes} header + ${expectFloats} floats) — truncated or corrupt`);
  }
  let off = headerBytes;
  const block = (floats) => {
    const a = new Float32Array(buffer, off, floats);
    off += floats * 4;
    return a;
  };
  const positions = block(3 * count);
  const sizes = (flags & 1) !== 0 ? block(count) : void 0;
  const colors = (flags & 2) !== 0 ? block(3 * count) : void 0;
  const orientations = (flags & 4) !== 0 ? block(4 * count) : void 0;
  const scalars = {};
  for (const name of names) scalars[name] = block(count);
  return {
    count,
    aabb,
    provenance,
    positions,
    ...sizes !== void 0 ? { sizes } : {},
    ...colors !== void 0 ? { colors } : {},
    ...orientations !== void 0 ? { orientations } : {},
    scalars
  };
}
async function loadInstances(src) {
  if (typeof src === "string") {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`inst: failed to fetch '${src}' (${res.status})`);
    return parseInstances(await res.arrayBuffer());
  }
  return parseInstances(await src.arrayBuffer());
}
const CONFIGS = {
  clebsch: {
    url: "/test-data/clebsch.inst",
    // 194k points in [-10,10]³ (the Clebsch cubic's algebraic points; 370 white
    // rationals at r=0.15, orange quadratics sized by 0.15/√h).
    pose: { position: [24, 18, 28], target: [0, 0, 0] },
    fov: 0.8,
    room: { floorY: -11.5, ceilingY: 25, wallX: 30, wallZ: 30, lampHalf: 4, lampEmission: 36 }
  },
  croissant: {
    url: "/test-data/croissant.inst",
    // 289k points, x/y ±3, z ±10 — the pink S4 torus shell + the white rational
    // skewer along z; sizes clamp(0.425/√h, 0.01, 0.0225).
    pose: { position: [10, 5, 14], target: [0, 0, 0] },
    fov: 1,
    room: { floorY: -4, ceilingY: 10, wallX: 16, wallZ: 16, lampHalf: 2.5, lampEmission: 20 }
  },
  steiner: {
    url: "/test-data/steiner.inst",
    // 724k points of the quartic Steiner surface, ALL one Galois class (no colors
    // column — pointAlbedo below carries the look; SIZE is the only signal, log law
    // over nine height decades). Converter scale ×10 → extent ±7.
    pose: { position: [16, 12, 19], target: [0, 0, 0] },
    fov: 0.8,
    room: { floorY: -8, ceilingY: 18, wallX: 22, wallZ: 22, lampHalf: 3, lampEmission: 30 },
    pointAlbedo: [0.9, 0.88, 0.84]
    // warm white
  },
  crixxi: {
    url: "/test-data/crixxi.inst",
    // 744k points of the sextic Crixxi surface, pink-dominant + rare classes
    // (8.8k rationals, 32 green / 40 blue / 8 orange). Converter scale ×5 → ±5–7.
    pose: { position: [13, 8, 17], target: [0, 0, 0] },
    fov: 0.9,
    room: { floorY: -8.5, ceilingY: 16, wallX: 20, wallZ: 20, lampHalf: 2.5, lampEmission: 28 }
  },
  octic: {
    url: "/test-data/octic.inst",
    // 1.4M points of the hyperoctahedral octic — the batch that triggered the
    // DATA_TEX_WIDTH 4096 bump. Gold-recolored (v2); the one-time TLAS build at
    // load is ~4s off-thread (the Aug 8 flat SAH builder + pack worker).
    // Converter scale ×8 (v3: cloud doubled so ALL points — floor-dust included —
    // halve relative to the surface) → extent ±16; room/pose doubled to match.
    pose: { position: [27, 18, 33], target: [0, 0, 0] },
    fov: 0.85,
    room: { floorY: -19, ceilingY: 40, wallX: 50, wallZ: 50, lampHalf: 7, lampEmission: 32 }
  },
  c32: {
    url: "/test-data/c32.inst",
    // 5.6k points of a Kleinian limit set (limit-sets sp6/c32, depth 14) — the FIRST
    // externally-generated .inst (the one-pager doing its job). Flat cloud (x ±10,
    // y ±0.3, z ±2.2); baked sizes are a uniform 0.01 floor, but the file ships a
    // `hits` density column (1 → 234k) — hooks below size AND colormap by log-hits.
    // Floor sits close under the flat set for shadow contact.
    pose: { position: [5, 4, 8], target: [0, 0, 0] },
    fov: 0.85,
    room: { floorY: -1.5, ceilingY: 12, wallX: 16, wallZ: 16, lampHalf: 3, lampEmission: 14 },
    cloud: {
      // t = log-normalized visitation density in [0,1] (max hits 234598 → log10 ≈ 5.37).
      size: (cols, i) => 0.018 + 0.022 * (Math.log10(cols.hits[i]) / 5.37),
      color: (cols, i) => {
        const t = Math.log10(cols.hits[i]) / 5.37;
        return [0.15 + 0.85 * t, 0.04 + 0.66 * Math.pow(t, 1.5), 0.02 + 0.3 * Math.pow(t, 2.5)];
      }
    }
  }
};
async function buildCloudScene(id, cfg) {
  const table = await loadInstances(cfg.url);
  const { floorY, ceilingY, wallX, wallZ, lampHalf, lampEmission } = cfg.room;
  return {
    id,
    name: `${id} cloud (${table.count} points)`,
    provenance: table.provenance,
    ambientSpace: { type: "euclidean" },
    objects: [
      // The room: one-sided planes facing inward (cornellBox pattern). The camera
      // pose must stay INSIDE these bounds.
      { type: "plane", parameters: { normal: [0, 1, 0], offset: -floorY }, material: "floor" },
      { type: "plane", parameters: { normal: [0, -1, 0], offset: ceilingY }, material: "ceiling" },
      { type: "plane", parameters: { normal: [1, 0, 0], offset: wallX }, material: "wine" },
      // x = -wallX
      { type: "plane", parameters: { normal: [-1, 0, 0], offset: wallX }, material: "teal" },
      // x = +wallX
      { type: "plane", parameters: { normal: [0, 0, 1], offset: wallZ }, material: "navy" },
      // z = -wallZ (facing camera)
      { type: "plane", parameters: { normal: [0, 0, -1], offset: wallZ }, material: "teal" },
      // z = +wallZ (behind camera)
      instanceCloud(table, { shape: "sphere", material: "point", name: "cloud", ...cfg.cloud })
    ],
    materials: {
      // Overridden per instance when the file carries colors; THE look otherwise.
      point: { model: "lambert", albedo: cfg.pointAlbedo ?? [0.85, 0.55, 0.25] },
      floor: { model: "lambert", albedo: [0.16, 0.15, 0.17] },
      // dark slate
      ceiling: { model: "lambert", albedo: [0.3, 0.3, 0.32] },
      teal: { model: "lambert", albedo: [0.06, 0.16, 0.18] },
      wine: { model: "lambert", albedo: [0.2, 0.07, 0.09] },
      navy: { model: "lambert", albedo: [0.07, 0.09, 0.17] }
    },
    // Ceiling lamp: quad hung just below the ceiling plane (flush would z-fight and
    // self-block shadow rays); cross(edge1, edge2) points DOWN (one-sided pin).
    lights: [{
      kind: "quad",
      corner: [-lampHalf, ceilingY - 0.1, -lampHalf],
      edge1: [2 * lampHalf, 0, 0],
      edge2: [0, 0, 2 * lampHalf],
      emission: lampEmission
    }]
  };
}
function cloudStrategy(id, cfg) {
  const base = {
    id: `pt-nee-${id}`,
    measurement: { camera: { type: "pinhole", fov: cfg.fov }, maxBounces: 6 },
    estimator: {
      directLighting: "nee",
      russianRoulette: { startDepth: 3 },
      instanceAccel: "tlas",
      accumulation: { type: "average" }
    },
    view: { tonemap: { type: "reinhard" } }
  };
  return withPose(base, cfg.pose.position, cfg.pose.target);
}
function cloudEntry(id, blurb) {
  const cfg = CONFIGS[id];
  return {
    scene: () => buildCloudScene(id, cfg),
    name: `${id} point cloud (.inst)`,
    strategies: [cloudStrategy(id, cfg)],
    exercises: blurb
  };
}
({
  clebsch: cloudEntry(
    "clebsch",
    "DATA — instance clouds end to end (fable-instance-clouds): 194k algebraic points of the Clebsch cubic from an untracked .inst file (runtime fetch → packed placements → per-instance albedo → per-batch TLAS). Baked sizes encode arithmetic height; the height scalar column enables size: hooks without re-conversion."
  ),
  "clebsch-glow": {
    strategies: [
      { ...cloudStrategy("clebsch-glow", CONFIGS.clebsch), id: "nee-bvh", estimator: { directLighting: "nee", lightSelection: "bvh", russianRoulette: { startDepth: 3 }, instanceAccel: "tlas", accumulation: { type: "average" } } },
      { ...cloudStrategy("clebsch-glow", CONFIGS.clebsch), id: "mis-bvh", estimator: { directLighting: "mis", lightSelection: "bvh", russianRoulette: { startDepth: 3 }, instanceAccel: "tlas", accumulation: { type: "average" } } },
      { ...cloudStrategy("clebsch-glow", CONFIGS.clebsch), id: "pt", estimator: { directLighting: "none", russianRoulette: { startDepth: 3 }, instanceAccel: "tlas", accumulation: { type: "average" } } }
    ]
  },
  "clebsch-glass": {
    strategies: [
      // Glass chains need headroom: enter+exit per bead is 2 bounces, a sightline
      // through the cloud crosses MANY beads, and TIR loops add more — 48, not the
      // suite's usual 6 (owner-tuned by eye: 12 and 24 both starved the deep-cloud
      // sightlines; RR + the eta_scale metric keep the tail affordable).
      {
        ...withPose({
          id: "nee",
          measurement: { camera: { type: "pinhole", fov: CONFIGS.clebsch.fov }, maxBounces: 48 },
          estimator: { directLighting: "nee", russianRoulette: { startDepth: 3 }, instanceAccel: "tlas", accumulation: { type: "average" } },
          view: { tonemap: { type: "reinhard" } }
        }, CONFIGS.clebsch.pose.position, CONFIGS.clebsch.pose.target)
      },
      // Key 2 = plain pt: no shadow rays, so light reaches the floor THROUGH the
      // beads by chance-hit delta chains — the picture nee's opaque-dielectric
      // shadow truncation cannot draw (the X-GLASS comparison, at 194k beads).
      {
        ...withPose({
          id: "pt",
          measurement: { camera: { type: "pinhole", fov: CONFIGS.clebsch.fov }, maxBounces: 48 },
          estimator: { directLighting: "none", russianRoulette: { startDepth: 3 }, instanceAccel: "tlas", accumulation: { type: "average" } },
          view: { tonemap: { type: "reinhard" } }
        }, CONFIGS.clebsch.pose.position, CONFIGS.clebsch.pose.target)
      }
    ]
  },
  croissant: cloudEntry(
    "croissant",
    "DATA — the 289k-point arm (fable-instance-clouds): the S4-quartic torus shell + the rational skewer along z."
  ),
  steiner: cloudEntry(
    "steiner",
    "DATA — the no-colors-column arm (fable-instance-clouds): 724k points of the quartic Steiner surface, ALL one Galois class — the batch material carries the look and SIZE is the only signal (log radius law over NINE height decades, 1→2×10⁹)."
  ),
  crixxi: cloudEntry(
    "crixxi",
    "DATA — 744k points of the sextic Crixxi surface: pink S4 shell with rare classes (8.8k rationals + handfuls of green/blue/orange) — needle-in-haystack coloring at scale."
  ),
  octic: cloudEntry(
    "octic",
    "DATA — the 1.4M-point ceiling-breaker (fable-instance-clouds §8): the hyperoctahedral octic, the batch that triggered DATA_TEX_WIDTH 2048→4096. One-time TLAS build at load takes tens of seconds (the SoA SAH builder is the deferred fix)."
  ),
  c32: cloudEntry(
    "c32",
    "DATA — the first EXTERNALLY-generated .inst (the inst-onepager interchange working): a Kleinian limit set from the limit-sets tool, 5.6k points. Both HOOKS live against the shipped `hits` scalar column — size + ember→gold colormap by log visitation density; edit the hooks in dataScenes.ts + reload to retune (never re-convert)."
  )
});
