// demos/dataScenes.ts — instance-cloud DATA scenes (fable-instance-clouds §7): async
// registry entries whose scenes are built at click-through from untracked `.inst` files
// in test-data/ (served by the dev server; converted from collaborator JSON by
// tools/convert-pointset.mjs). Supersedes the pages/clebsch.ts one-off probe (deleted).
//
// Sizes/colors are BAKED in the files (render-ready — the radius laws live in the
// converter); `height` rides along as a named scalar column, so retuning a law is a
// one-line `size:` hook here + reload, never a re-conversion. The room/lamp/palette
// below are the Aug 7 2026 session's tuned look: dark colored walls (deep teal/wine/
// navy against the warm points), one small bright ceiling quad for crisp shadows.

import type { SceneDescription, RenderStrategy } from '../src/compiler/types.js';
import type { AsyncSceneSuiteEntry } from '../tests/witnesses/types.js';
import { loadInstances, type InstanceTable } from '../src/authoring/loadInstances.js';
import { instanceCloud, type InstanceCloudOptions } from '../src/authoring/instance.js';
import { withPose } from '../src/authoring/strategy.js';

interface CloudSceneConfig {
    /** `.inst` URL (dev-server path into test-data/). */
    url: string;
    pose: { position: [number, number, number]; target: [number, number, number] };
    fov: number;
    room: {
        floorY: number; ceilingY: number; wallX: number; wallZ: number;
        /** Lamp: square half-size, hung just below ceilingY, emitted radiance. */
        lampHalf: number; lampEmission: number;
    };
    /** Batch albedo for files WITHOUT a colors column (steiner: all points one class —
     *  the converter omits the column, the material carries the look). */
    pointAlbedo?: [number, number, number];
    /** Per-entry instanceCloud overrides — size/color HOOKS against the file's scalar
     *  columns (CPU-only at pack time), sizeScale, colorDrives. The retune surface:
     *  edit + reload, never re-convert (c32 is the first user — sizing/colormapping
     *  a limit set by its `hits` density column). */
    cloud?: Partial<InstanceCloudOptions>;
}

const CONFIGS: Record<string, CloudSceneConfig> = {
    clebsch: {
        url: '/test-data/clebsch.inst',
        // 194k points in [-10,10]³ (the Clebsch cubic's algebraic points; 370 white
        // rationals at r=0.15, orange quadratics sized by 0.15/√h).
        pose: { position: [24, 18, 28], target: [0, 0, 0] },
        fov: 0.8,
        room: { floorY: -11.5, ceilingY: 25, wallX: 30, wallZ: 30, lampHalf: 4, lampEmission: 36 },
    },
    croissant: {
        url: '/test-data/croissant.inst',
        // 289k points, x/y ±3, z ±10 — the pink S4 torus shell + the white rational
        // skewer along z; sizes clamp(0.425/√h, 0.01, 0.0225).
        pose: { position: [10, 5, 14], target: [0, 0, 0] },
        fov: 1.0,
        room: { floorY: -4, ceilingY: 10, wallX: 16, wallZ: 16, lampHalf: 2.5, lampEmission: 20 },
    },
    steiner: {
        url: '/test-data/steiner.inst',
        // 724k points of the quartic Steiner surface, ALL one Galois class (no colors
        // column — pointAlbedo below carries the look; SIZE is the only signal, log law
        // over nine height decades). Converter scale ×10 → extent ±7.
        pose: { position: [16, 12, 19], target: [0, 0, 0] },
        fov: 0.8,
        room: { floorY: -8, ceilingY: 18, wallX: 22, wallZ: 22, lampHalf: 3, lampEmission: 30 },
        pointAlbedo: [0.9, 0.88, 0.84],   // warm white
    },
    crixxi: {
        url: '/test-data/crixxi.inst',
        // 744k points of the sextic Crixxi surface, pink-dominant + rare classes
        // (8.8k rationals, 32 green / 40 blue / 8 orange). Converter scale ×5 → ±5–7.
        pose: { position: [13, 8, 17], target: [0, 0, 0] },
        fov: 0.9,
        room: { floorY: -8.5, ceilingY: 16, wallX: 20, wallZ: 20, lampHalf: 2.5, lampEmission: 28 },
    },
    octic: {
        url: '/test-data/octic.inst',
        // 1.4M points of the hyperoctahedral octic — the batch that triggered the
        // DATA_TEX_WIDTH 4096 bump. Gold-recolored (v2); the one-time TLAS build at
        // load is ~4s off-thread (the Aug 8 flat SAH builder + pack worker).
        // Converter scale ×8 (v3: cloud doubled so ALL points — floor-dust included —
        // halve relative to the surface) → extent ±16; room/pose doubled to match.
        pose: { position: [27, 18, 33], target: [0, 0, 0] },
        fov: 0.85,
        room: { floorY: -19, ceilingY: 40, wallX: 50, wallZ: 50, lampHalf: 7, lampEmission: 32 },
    },
    c32: {
        url: '/test-data/c32.inst',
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
                // Ember→gold ramp: rarely-visited points smolder dark, dense core glows.
                return [0.15 + 0.85 * t, 0.04 + 0.66 * Math.pow(t, 1.5), 0.02 + 0.30 * Math.pow(t, 2.5)];
            },
        },
    },
};

async function buildCloudScene(id: string, cfg: CloudSceneConfig): Promise<SceneDescription> {
    const table = await loadInstances(cfg.url);
    const { floorY, ceilingY, wallX, wallZ, lampHalf, lampEmission } = cfg.room;
    return {
        id,
        name: `${id} cloud (${table.count} points)`,
        provenance: table.provenance,
        ambientSpace: { type: 'euclidean' },
        objects: [
            // The room: one-sided planes facing inward (cornellBox pattern). The camera
            // pose must stay INSIDE these bounds.
            { type: 'plane', parameters: { normal: [0, 1, 0], offset: -floorY }, material: 'floor' },
            { type: 'plane', parameters: { normal: [0, -1, 0], offset: ceilingY }, material: 'ceiling' },
            { type: 'plane', parameters: { normal: [1, 0, 0], offset: wallX }, material: 'wine' },   // x = -wallX
            { type: 'plane', parameters: { normal: [-1, 0, 0], offset: wallX }, material: 'teal' },  // x = +wallX
            { type: 'plane', parameters: { normal: [0, 0, 1], offset: wallZ }, material: 'navy' },   // z = -wallZ (facing camera)
            { type: 'plane', parameters: { normal: [0, 0, -1], offset: wallZ }, material: 'teal' },  // z = +wallZ (behind camera)
            instanceCloud(table, { shape: 'sphere', material: 'point', name: 'cloud', ...cfg.cloud }),
        ],
        materials: {
            // Overridden per instance when the file carries colors; THE look otherwise.
            point: { model: 'lambert', albedo: cfg.pointAlbedo ?? [0.85, 0.55, 0.25] },
            floor: { model: 'lambert', albedo: [0.16, 0.15, 0.17] },     // dark slate
            ceiling: { model: 'lambert', albedo: [0.30, 0.30, 0.32] },
            teal: { model: 'lambert', albedo: [0.06, 0.16, 0.18] },
            wine: { model: 'lambert', albedo: [0.20, 0.07, 0.09] },
            navy: { model: 'lambert', albedo: [0.07, 0.09, 0.17] },
        },
        // Ceiling lamp: quad hung just below the ceiling plane (flush would z-fight and
        // self-block shadow rays); cross(edge1, edge2) points DOWN (one-sided pin).
        lights: [{
            kind: 'quad',
            corner: [-lampHalf, ceilingY - 0.1, -lampHalf],
            edge1: [2 * lampHalf, 0, 0],
            edge2: [0, 0, 2 * lampHalf],
            emission: lampEmission,
        }],
    };
}

/** The GLOW variant (fable-light-bvh stage 2/§7.1 at DATA scale): the cloud's points
 *  are EMISSIVE — every instance is its own tree light, and there is no other light
 *  in the scene (lights: [], no lamp). The file's baked LINEAR colors column drives
 *  PER-INSTANCE EMISSION (each point glows its own color — Galois classes as light),
 *  scaled by `glowScale` at scene build (retune = edit + reload; driven emission is
 *  rejected under 'bvh'). Files without colors fall back to one constant emission. */
async function buildGlowScene(id: string, cfg: CloudSceneConfig, glowScale: number, fallback: [number, number, number]): Promise<SceneDescription> {
    const scene = await buildCloudScene(id, cfg);
    const objects = scene.objects.map((o) => {
        if (!('kind' in o && o.kind === 'instanced')) return o;
        const colors = o.attributes?.albedo as Float32Array | undefined;
        if (colors === undefined) return { ...o, attributes: undefined };
        const emission = new Float32Array(colors.length);
        for (let i = 0; i < colors.length; i++) emission[i] = colors[i] * glowScale;
        return { ...o, attributes: { emission } };
    });
    return {
        ...scene,
        id,
        name: `${id} — every point a light`,
        objects,
        materials: {
            ...scene.materials,
            point: {
                model: 'lambert', albedo: [0.05, 0.04, 0.03],
                // Constant fallback for no-colors files; with a colors column the
                // per-instance emission attribute overrides it everywhere.
                emission: fallback,
            },
        },
        lights: [],
    };
}

/** Split an instance table by a per-index predicate (CPU, authoring layer — pin 3: laws
 *  never run on the GPU). The halves become SEPARATE batches so each can carry its own
 *  material — the route around "a batch is ONE glass" (per-instance ior/absorption is
 *  the containment plan's deferred item). The positions-only aabb is a superset bound
 *  for both halves, so it stays valid; scalar columns are subset so hooks keep working. */
function splitTable(table: InstanceTable, pred: (i: number) => boolean): [InstanceTable, InstanceTable] {
    const yes: number[] = [], no: number[] = [];
    for (let i = 0; i < table.count; i++) (pred(i) ? yes : no).push(i);
    const take = (idx: number[]): InstanceTable => {
        const sub = (src: Float32Array | undefined, w: number): Float32Array | undefined => {
            if (src === undefined) return undefined;
            const out = new Float32Array(w * idx.length);
            for (let k = 0; k < idx.length; k++) for (let c = 0; c < w; c++) out[w * k + c] = src[w * idx[k] + c];
            return out;
        };
        return {
            count: idx.length,
            aabb: table.aabb,
            provenance: table.provenance,
            positions: sub(table.positions, 3)!,
            ...(table.sizes !== undefined ? { sizes: sub(table.sizes, 1) } : {}),
            ...(table.colors !== undefined ? { colors: sub(table.colors, 3) } : {}),
            ...(table.orientations !== undefined ? { orientations: sub(table.orientations, 4) } : {}),
            scalars: Object.fromEntries(Object.entries(table.scalars).map(([k, v]) => [k, sub(v, 1)!])),
        };
    };
    return [take(yes), take(no)];
}

/** The GLASS variant (impl-plan-instanced-containment at DATA scale): the cloud's beads
 *  are DIELECTRIC — each batch claims an INTERIOR via the TLAS point descent, so the
 *  beads genuinely refract (the pre-containment behavior was η = 1 air). A batch is ONE
 *  glass, so the two Galois classes become TWO batches split by the baked radius law:
 *  the 370 rationals (r = 0.15 exactly) as clear crystal, the quadratics as AMBER glass
 *  whose colour is an interior ABSORBING medium — tint-at-depth, so the size law turns
 *  into a colour law for free (big low-height beads soak deep amber, tiny high-height
 *  beads stay pale). The .inst colours column is deliberately DROPPED: per-instance
 *  attributes drive schema rows, and a dielectric has no colour row — the classes carry
 *  identity through MATERIAL, not albedo. */
async function buildGlassScene(id: string, cfg: CloudSceneConfig): Promise<SceneDescription> {
    const scene = await buildCloudScene(id, cfg);
    const table = await loadInstances(cfg.url);   // browser-cached — same URL as the line above
    const sizes = table.sizes;
    // Rationals are the max-size class: r = 0.15 baked; quadratics 0.15/√h < 0.15 (h ≥ 2).
    const [rational, quadratic] = splitTable(table, (i) => (sizes?.[i] ?? 0) >= 0.149);
    const beads = [
        ...(rational.count > 0
            ? [instanceCloud({ ...rational, colors: undefined }, { shape: 'sphere', material: 'crystal', name: 'beads_rational' })]
            : []),
        instanceCloud({ ...quadratic, colors: undefined }, { shape: 'sphere', material: 'amber', name: 'beads_quadratic' }),
    ];
    return {
        ...scene,
        id,
        name: `${id} — ${table.count} glass beads`,
        objects: [...scene.objects.filter((o) => !('kind' in o && o.kind === 'instanced')), ...beads],
        materials: {
            ...scene.materials,
            crystal: { model: 'dielectric', ior: 1.52 },
            // Amber = tint-at-depth: σ_a chosen so a mid-size bead (path ~0.06 units)
            // transmits [0.92, 0.62, 0.25] — NOT a reflection albedo (the porcelain
            // category-error lesson): σ_a = −ln(tint)/0.06.
            amber: { model: 'dielectric', ior: 1.5, medium: { sigma_a: [1.4, 8.0, 23.0] } },
        },
        // The lamp works harder here: glass shadow rays are opaque by declared truncation
        // (measurement.shadows), so the cloud self-shadows more than the lambert variant.
        lights: [{
            kind: 'quad',
            corner: [-cfg.room.lampHalf, cfg.room.ceilingY - 0.1, -cfg.room.lampHalf],
            edge1: [2 * cfg.room.lampHalf, 0, 0],
            edge2: [0, 0, 2 * cfg.room.lampHalf],
            emission: cfg.room.lampEmission * 1.4,
        }],
    };
}

function cloudStrategy(id: string, cfg: CloudSceneConfig): RenderStrategy {
    const base: RenderStrategy = {
        id: `pt-nee-${id}`,
        measurement: { camera: { type: 'pinhole', fov: cfg.fov }, maxBounces: 6 },
        estimator: {
            directLighting: 'nee',
            russianRoulette: { startDepth: 3 },
            instanceAccel: 'tlas',
            accumulation: { type: 'average' },
        },
        view: { tonemap: { type: 'reinhard' } },
    };
    return withPose(base, cfg.pose.position, cfg.pose.target);
}

function cloudEntry(id: string, blurb: string): AsyncSceneSuiteEntry {
    const cfg = CONFIGS[id];
    return {
        scene: () => buildCloudScene(id, cfg),
        name: `${id} point cloud (.inst)`,
        strategies: [cloudStrategy(id, cfg)],
        exercises: blurb,
    };
}

export const dataScenes: Record<string, AsyncSceneSuiteEntry> = {
    clebsch: cloudEntry('clebsch',
        'DATA — instance clouds end to end (fable-instance-clouds): 194k algebraic points of the Clebsch cubic from an untracked .inst file (runtime fetch → packed placements → per-instance albedo → per-batch TLAS). Baked sizes encode arithmetic height; the height scalar column enables size: hooks without re-conversion.'),
    'clebsch-glow': {
        scene: () => buildGlowScene('clebsch-glow', CONFIGS.clebsch, 8.0, [4.0, 2.2, 1.0]),
        name: 'clebsch glow (194k instance lights)',
        strategies: [
            { ...cloudStrategy('clebsch-glow', CONFIGS.clebsch), id: 'nee-bvh', estimator: { directLighting: 'nee', lightSelection: 'bvh', russianRoulette: { startDepth: 3 }, instanceAccel: 'tlas', accumulation: { type: 'average' } } },
            { ...cloudStrategy('clebsch-glow', CONFIGS.clebsch), id: 'mis-bvh', estimator: { directLighting: 'mis', lightSelection: 'bvh', russianRoulette: { startDepth: 3 }, instanceAccel: 'tlas', accumulation: { type: 'average' } } },
            { ...cloudStrategy('clebsch-glow', CONFIGS.clebsch), id: 'pt', estimator: { directLighting: 'none', russianRoulette: { startDepth: 3 }, instanceAccel: 'tlas', accumulation: { type: 'average' } } },
        ],
        exercises:
            'DATA — the light tree at DATA scale (fable-light-bvh stage 2/§7.1): the Clebsch cubic\'s 194k points made '
            + 'EMISSIVE, each glowing ITS OWN baked color (the .inst colors column drives PER-INSTANCE emission — white '
            + 'rationals and orange quadratics as individually-colored lights; per-instance Φ from color × r²). Every '
            + 'instance is its own tree light (194k-leaf tree, element-indexed bit trails), no other light in the scene. '
            + 'Keys 1/2 = nee/mis under the tree; key 3 = plain pt (path-found — the "before" picture). glowScale in '
            + 'dataScenes.ts is the brightness dial: edit + reload.',
    },
    'clebsch-glass': {
        scene: () => buildGlassScene('clebsch-glass', CONFIGS.clebsch),
        name: 'clebsch glass (194k dielectric beads)',
        strategies: [
            // Glass chains need headroom: enter+exit per bead is 2 bounces, a sightline
            // through the cloud crosses MANY beads, and TIR loops add more — 48, not the
            // suite's usual 6 (owner-tuned by eye: 12 and 24 both starved the deep-cloud
            // sightlines; RR + the eta_scale metric keep the tail affordable).
            {
                ...withPose({
                    id: 'nee', measurement: { camera: { type: 'pinhole', fov: CONFIGS.clebsch.fov }, maxBounces: 48 },
                    estimator: { directLighting: 'nee', russianRoulette: { startDepth: 3 }, instanceAccel: 'tlas', accumulation: { type: 'average' } },
                    view: { tonemap: { type: 'reinhard' } },
                }, CONFIGS.clebsch.pose.position, CONFIGS.clebsch.pose.target),
            },
            // Key 2 = plain pt: no shadow rays, so light reaches the floor THROUGH the
            // beads by chance-hit delta chains — the picture nee's opaque-dielectric
            // shadow truncation cannot draw (the X-GLASS comparison, at 194k beads).
            {
                ...withPose({
                    id: 'pt', measurement: { camera: { type: 'pinhole', fov: CONFIGS.clebsch.fov }, maxBounces: 48 },
                    estimator: { directLighting: 'none', russianRoulette: { startDepth: 3 }, instanceAccel: 'tlas', accumulation: { type: 'average' } },
                    view: { tonemap: { type: 'reinhard' } },
                }, CONFIGS.clebsch.pose.position, CONFIGS.clebsch.pose.target),
            },
        ],
        exercises:
            'DATA — instanced dielectrics at DATA scale (impl-plan-instanced-containment): the Clebsch cubic\'s 194k '
            + 'points as GLASS BEADS — params-tier sphere batches CLAIMING INTERIORS via the TLAS point descent, so every '
            + 'bead genuinely refracts (pre-containment this rendered as clear air, the η = 1 bug). A batch is ONE glass, '
            + 'so the Galois classes are TWO batches split by the baked radius law: 370 rationals (r = 0.15) as clear '
            + 'crystal, quadratics as amber whose colour is an interior ABSORBING medium — tint-at-depth, the size law '
            + 'becoming a colour law (big beads soak deeper amber). Key 1 = nee (glass shadows opaque by declared '
            + 'truncation); key 2 = plain pt (chance-hit delta chains light the floor through the beads).',
    },
    croissant: cloudEntry('croissant',
        'DATA — the 289k-point arm (fable-instance-clouds): the S4-quartic torus shell + the rational skewer along z.'),
    steiner: cloudEntry('steiner',
        'DATA — the no-colors-column arm (fable-instance-clouds): 724k points of the quartic Steiner surface, ALL one Galois class — the batch material carries the look and SIZE is the only signal (log radius law over NINE height decades, 1→2×10⁹).'),
    crixxi: cloudEntry('crixxi',
        'DATA — 744k points of the sextic Crixxi surface: pink S4 shell with rare classes (8.8k rationals + handfuls of green/blue/orange) — needle-in-haystack coloring at scale.'),
    octic: cloudEntry('octic',
        'DATA — the 1.4M-point ceiling-breaker (fable-instance-clouds §8): the hyperoctahedral octic, the batch that triggered DATA_TEX_WIDTH 2048→4096. One-time TLAS build at load takes tens of seconds (the SoA SAH builder is the deferred fix).'),
    c32: cloudEntry('c32',
        'DATA — the first EXTERNALLY-generated .inst (the inst-onepager interchange working): a Kleinian limit set from the limit-sets tool, 5.6k points. Both HOOKS live against the shipped `hits` scalar column — size + ember→gold colormap by log visitation density; edit the hooks in dataScenes.ts + reload to retune (never re-convert).'),
};
