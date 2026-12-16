// pages/sections.ts — the gallery's display taxonomy: every scene in the merged
// registry (pages/registry.ts) filed into one purpose-shaped section. This is a VIEW
// concern only — the witness registry stays display-free; nothing here affects the
// lab, the witness runner, or any test.
//
// An entry is either a plain id (one gallery row) or { id, partners } — partners are
// fixture ref arms (a twin's other half) folded into the primary's row instead of
// getting their own card. They stay fully renderable via lab.html?scene=<id>; the
// gallery just stops spending a card on them.
//
// The guard at the bottom fails loudly (same stance as registry.ts's collision
// check): every registry id must appear exactly once, and no section may reference
// an id that doesn't exist — a new scene breaks the gallery until it is filed here.

import { sceneSuite } from './registry.js';

export interface SectionEntry {
    id: string;
    /** Fixture ref arms folded into this row (rendered as links, not rows). */
    partners?: string[];
}

export interface GallerySection {
    title: string;
    /** One-line section subtitle. */
    blurb: string;
    comparison?: string;
    entries: SectionEntry[];
}

const e = (id: string, ...partners: string[]): SectionEntry =>
    partners.length ? { id, partners } : { id };

export const gallerySections: GallerySection[] = [
    {
        title: 'Curved space showcase',
        blurb: 'A mirrored garden in H³ and a porcelain spiral in S³',
        entries: [e('h3-sevenfold'), e('s3-nautilus')],
    },
    {
        title: 'Mathematical illustration',
        blurb: 'deterministic surface shading, hard shadows, reflections and refraction',
        entries: [e('hopf-ink'), e('illustration-rays')],
    },
    {
        title: 'Compare geometries',
        blurb: 'Shared scenes in negative, zero and positive curvature',
        comparison: 'compare.html',
        entries: [e('horizon-h3'), e('horizon-e3'), e('horizon-s3'),
            e('parallels-h3'), e('parallels-e3'), e('parallels-s3'),
            e('colonnade-h3'), e('colonnade-e3'), e('colonnade-s3'),
            e('cornell-h3'), e('cornell-e3'), e('cornell-s3'),
            e('disk-cornell-h3'), e('disk-cornell-e3'), e('disk-cornell-s3'),
            e('tinted-disk-cornell-h3'), e('tinted-disk-cornell-e3'), e('tinted-disk-cornell-s3'),
            e('fog-cornell-h3'), e('fog-cornell-e3'), e('fog-cornell-s3'),
            e('beam-cornell-h3'), e('beam-cornell-e3'), e('beam-cornell-s3'),
            e('point-cornell-h3'), e('point-cornell-e3'), e('point-cornell-s3'),
            e('spot-cornell-h3'), e('spot-cornell-e3'), e('spot-cornell-s3'),
            e('aperture-h3', 'aperture-e3', 'aperture-s3', 'aperture-long'),
            e('aim-h3', 'aim-e3', 'aim-s3'),
            e('spot-aim-h3', 'point-arcs-s3', 'point-fog-s3'),
            e('absorb-matched-h3', 'absorb-matched-e3', 'absorb-matched-s3'),
            e('absorb-glass-h3', 'absorb-glass-e3', 'absorb-glass-s3'),
            e('absorb-light-h3', 'absorb-light-e3', 'absorb-light-s3', 'absorb-light-ambient', 'absorb-light-null'),
            e('null-crossings-h3', 'null-crossings-e3', 'null-crossings-s3'),
            e('glow-ball-h3', 'glow-ball-e3', 'glow-ball-s3'),
            e('backscatter-h3', 'backscatter-e3', 'backscatter-s3'),
            e('tiles-h3'), e('tiles-e3'), e('tiles-s3'),
            e('materials-h3'), e('materials-e3'), e('materials-s3'),
            e('triangle-h3'), e('triangle-e3'), e('triangle-s3'), e('shapes-h3'), e('shapes-e3'), e('shapes-s3'),
            e('solids-h3'), e('solids-e3'), e('solids-s3'), e('h3-balls'), e('e3-balls'), e('s3-balls')],
    },
    {
        title: 'Spherical space',
        blurb: 'S³, great circles, glass and images beyond the antipode',
        entries: [e('s3-room'), e('s3-return'), e('s3-arcs', 's3-marched'), e('s3-capsule-return'), e('s3-pole'),
            e('s3-mesh-pose', 's3-mesh-shadow'), e('s3-slab-pose'), e('s3-glass'),
            e('s3-lamp-short', 's3-lamp-long', 's3-lamp-blocked', 's3-lamp-antipode', 's3-lamp-rim', 's3-lamp-self'),
            e('s3-disk-short', 's3-disk-long', 's3-disk-blocked', 's3-disk-back', 's3-disk-wide',
                's3-disk-tilted', 's3-disk-antipode', 's3-disk-self', 's3-disk-self-blocked')],
    },
    {
        title: 'Hyperbolic space',
        blurb: 'intrinsic views in H³, geodesic spheres, parallel transport and glass',
        entries: [e('h3-cornell'), e('h3-seven'), e('h3-exact', 'h3-marched'), e('h3-glass'), e('h3-point', 'h3-sphere'),
            e('h3-disk-front', 'h3-disk-tilted', 'h3-disk-pair', 'h3-disk-back', 'h3-disk-blocked', 'h3-disk-small'),
            e('h3-far'), e('h3-open-box'), e('h3-mesh-pose', 'h3-mesh-shadow'), e('h3-slab-pose')],
    },
    {
        title: 'Photorealistic showcase',
        blurb: 'curated studio, HDRI, architectural room, mathematical sculpture, Light-BVH, and GRIN studies',
        entries: [e('gold-ring'), e('algebraic-marble'), e('carved-jade'), e('marble-bowl'), e('sunlit-cloister'), e('flint-prism'), e('porcelain-tea'), e('pantheon-oculus'), e('concrete-chapel'), e('starlight-hammam'), e('hopf-fibration'), e('hopf-loxodrome'), e('hopf-infinity'), e('lantern-pond'), e('blackhole-paperweight')],
    },
    {
        title: 'Spectral foundations',
        blurb: 'four-wavelength transport, CIE sensor response, live colours, packed data and surface materials',
        entries: [e('spectral-direct'), e('spectral-furnace'), e('spectral-colored-furnace'), e('spectral-plane'), e('spectral-packed'), e('spectral-packed-ref'), e('spectral-live'), e('spectral-live-ref'), e('spectral-live-changed'), e('spectral-live-changed-ref'), e('spectral-materials'), e('spectral-expressions'), e('spectral-expressions-constant', 'spectral-expressions-ref'), e('spectral-mirror'), e('spectral-eta'), e('spectral-inclusion'), e('spectral-blackbody', 'spectral-blackbody-ref'), e('spectral-blackbody-changed', 'spectral-blackbody-changed-ref'), e('spectral-blackbody-tree'), e('blackbody-lamp-batch'), e('blackbody-equiangular'), e('spectral-gaussian-plane'), e('spectral-blackbody-softbeam'), e('spectral-showcase'), e('spectral-dispersion-prism'), e('spectral-dispersion-beam'), e('spectral-dispersion-bk7'), e('spectral-dispersion-slab'), e('spectral-blackbody-direct'), e('spectral-blackbody-receiver'), e('spectral-grin'), e('spectral-grin-slab'), e('spectral-grin-vacuum'), e('spectral-grin-scatter', 'spectral-grin-scatter-ref'), e('spectral-grin-furnace-hard'), e('spectral-grin-furnace-emit'), e('spectral-grin-furnace-scatter'), e('spectral-emit'), e('spectral-emit-tracking'), e('spectral-emit-clamp'), e('spectral-emit-vacuum'), e('spectral-emit-vacuum-tracking'), e('spectral-emit-budget'), e('spectral-emit-driven'), e('spectral-emit-scatter'), e('spectral-tracking-slab'), e('spectral-tracking-clamp'), e('spectral-tracking-shadow'), e('spectral-tracking-fog'), e('spectral-slab'), e('spectral-shadow-slab'), e('spectral-scatter-furnace'), e('spectral-fog'), e('spectral-rayleigh-furnace'), e('spectral-fog-placement'), e('spectral-sky'), e('spectral-proc-sky'), e('sky-missed-cap'), e('spectral-comp-empty'), e('spectral-image-constant', 'spectral-image-constant-ref')],
    },
    {
        title: 'Instance clouds',
        blurb: 'external .inst datasets — hundreds of thousands of instanced spheres per scene (untracked data files, async load)',
        entries: [e('clebsch'), e('clebsch-glow'), e('croissant'), e('steiner'), e('crixxi'), e('octic'), e('c32')],
    },
    {
        title: 'GRIN & curved light',
        blurb: 'variable-IOR media: the Verlet geodesic walker, hard interfaces, emission & scattering on bent paths, black holes',
        entries: [
            e('grin'), e('maxwell'), e('blackhole'), e('accretion'), e('glassball'),
            e('grin-vacuum', 'grin-vacuum-ref'),
            e('grin-glass', 'grin-glass-ref'),
            e('grin-emit', 'grin-emit-ref'),
            e('grin-scatter', 'grin-scatter-ref'),
            e('grin-furnace'), e('grin-furnace-hard'), e('grin-furnace-emit'), e('grin-furnace-scatter'), e('grin-long'),
        ],
    },
    {
        title: 'Meshes',
        blurb: 'triangle meshes: BVH traversal, emissive mesh lights, closed-mesh containment (glass, fog, nesting)',
        entries: [
            e('meshes'), e('models'), e('cacti'),
            e('mesh-furnace'),
            e('mesh-quad-twin', 'mesh-quad-ref'),
            e('mesh-light-twin', 'mesh-light-ref'), e('mesh-light-smooth'), e('mesh-slab-albedo'), e('mesh-scale-twin', 'mesh-scale-twin-ref'),
            e('mesh-glass-box', 'mesh-glass-box-ref'),
            e('mesh-fog', 'mesh-fog-ref'),
            e('mesh-submerged', 'mesh-submerged-ref'),
        ],
    },
    {
        title: 'Instancing & scene scale',
        blurb: 'one prototype × N placements, per-instance attributes, the TLAS, instanced interiors (glass and media), and the scene object table',
        entries: [
            e('instance-glass', 'instance-glass-ref'),
            e('instance-glass-mesh', 'instance-glass-mesh-ref'),
            e('instance-fog', 'instance-fog-ref'),
            e('spheres'), e('forest'), e('grand-bazaar'), e('bazaar'), e('sdf-field'), e('sdf-knot'),
            e('instance-twin', 'instance-twin-ref'),
            e('cube-cloud', 'cube-cloud-ref'),
            e('instance-params-twin', 'instance-params-frame'),
            e('perf-cloud', 'perf-cloud-frame'),
            e('perf-instance-glass', 'perf-instance-opaque'),
            e('mesh-instance-twin', 'mesh-instance-ref'),
            e('attr-twin', 'attr-twin-ref'),
        ],
    },
    {
        title: 'Heterogeneous media & emission',
        blurb: 'delta/ratio tracking over formula density fields, the majorant ceiling, and volume emission ε',
        entries: [
            e('groundfog'), e('glowblobs'),
            e('het-const', 'het-const-ref'),
            e('het-slab'),
            e('clamp', 'clamp-ref'),
            e('het-driven', 'het-driven-baked'),
            e('het-driven-theta2', 'het-driven-baked2'),
            e('emit'), e('emit-swap'), e('emit-sat'), e('emit-sat-budget'), e('emit-driven'), e('emit-scatter'),
        ],
    },
    {
        title: 'Homogeneous media',
        blurb: 'constant media: Beer–Lambert, chromatic scattering, medium NEE + equiangular placement, shadow media, and random-walk subsurface scattering (a refractive boundary around a scattering interior — no subsurface model)',
        entries: [
            e('slab'), e('furnace-scatter'), e('sss-furnace'), e('slab-albedo', 'slab-albedo-ref'), e('slab-albedo-sparse'), e('slab-albedo-aniso'), e('haze'), e('shadow-medium'), e('null-budget-view'), e('null-budget'), e('fog-panel'),
            e('fogcube'), e('fogblobs'), e('rayleigh'), e('marble'), e('sss-lab'), e('sss-presets'), e('porcelain'), e('porcelain-array'), e('mist'),
        ],
    },
    {
        title: 'Area lights & MIS',
        blurb: 'samplable emitters — quad, disk, sphere, spot, and the delta-direction pair (sun, beam) — the power CDF, the light tree (many lights), and the pt/pt-nee/pt-mis convergence gates',
        entries: [
            e('two-light'), e('hundred-spheres'), e('instance-lights', 'instance-lights-ref'), e('instance-lights-sky'), e('glow-shell'), e('accel-triple'), e('embers'), e('cornell-area'), e('cornell-area-glass'), e('fog-area'), e('fog-area-ignored'),
            e('orb'), e('cornell-disk'), e('shadow-aim-march'), e('shadow-aim-far'), e('shadow-aim-fog'),
            e('disk-bake', 'disk-bake-ref'),
            e('spot'), e('veach-mis'),
            e('sun'), e('beam-wall'), e('beam-slab'), e('beam-fog'), e('laser'),
            e('softbeam-wall'), e('laser-soft'),
        ],
    },
    {
        title: 'Environment lighting',
        blurb: 'the env as a samplable light: CDF inversion, two-stage selection, the procedural bake, the chart axis',
        entries: [e('sky'), e('furnace-sky'), e('sky-lamp'), e('proc-sky'), e('proc-sky-rotated'), e('fog-sky')],
    },
    {
        title: 'Dielectrics & regions',
        blurb: 'smooth and ROUGH dielectrics (the η² factor either way), nested regions, innermost-wins classification, and the two-sided NEE that rough glass forces',
        entries: [
            e('eta'), e('eta-nested'), e('cornell-glass'), e('analytic-glass'), e('submerged'),
            e('regions-transformed', 'regions-transformed-ref'),
            e('rough-smooth-limit'), e('rough-mis'), e('glass-inclusion'), e('rough-furnace'), e('region-overlap'),
            e('rough-grin', 'rough-grin-ref'),
            e('rough-sheet'),
        ],
    },
    {
        title: 'Materials & texturing',
        blurb: 'surface models and texturing: mirror + GGX showcase, blackbody emission, UV charts, expression albedos',
        entries: [
            e('chrome'), e('mirror'), e('hearth'), e('charts'), e('paint'),
            e('expr-const', 'expr-const-ref'),
        ],
    },
    {
        title: 'The SDF shape library',
        blurb: 'distance fields as ordinary shapes: a constructed bottle, a vendored model, the torus — and scene-local fields defined where they are used',
        entries: [e('sdf-shapes'), e('fractals'), e('custom-fields'), e('field-glass'), e('glass-lab'), e('gyroid-field')],
    },
    {
        title: 'Transforms & driven placement',
        blurb: 'the similarity system: plan-time folds, tree flattening, conjugation, {param}-driven placement and lights',
        entries: [
            e('cylinders'),
            e('transform-bake', 'transform-bake-ref'),
            e('flatten-tree'),
            e('conjugation', 'conjugation-base'),
            e('driven', 'driven-baked-theta'),
            e('driven-theta2', 'driven-baked-theta2'),
            e('light-driven', 'light-driven-baked'),
            e('light-driven-theta2', 'light-driven-baked2'),
            e('light-off', 'light-off-baked'),
        ],
    },
    {
        title: 'Cameras & view',
        blurb: 'the camera family, the fisheye sub-projections, accumulation occupants, the first-hit guide pictures, and the tonemap roster',
        entries: [e('cornell'), e('cornell-fisheye'), e('cornell-oneshot'), e('thinlens-zero'), e('guides', 'guides-grin-traversal', 'guides-grin-substep', 'guides-grin-substep-scatter', 'guides-grin-capture', 'guides-grin-elsewhere'), e('tonemap')],
    },
    {
        title: 'Core validation',
        blurb: 'the first-principles anchors: the furnace, the minimal cross-backend twins, combined-backend shadows',
        entries: [
            e('furnace'), e('emitter-side'), e('bounce-budget'), e('tiny-sphere'), e('tiny-sphere-light'), e('sun-haze'), e('minimal'), e('analytic-minimal'), e('solids-analytic', 'solids-sdf'),
            e('sdf-table-twin'), e('sdf-instance-twin', 'sdf-instance-twin-ref'),
            // The SDF perf ladders ride as PARTNER links, not cards (the perf-cloud
            // convention): a card compiles every strategy arm at load, and the N=128
            // rows carry a global-marcher arm at 529 ms/frame — grand-bazaar's rule.
            e('perf-sdf-8', 'perf-sdf-0', 'perf-sdf-32', 'perf-sdf-128', 'perf-sdf-cluster-8', 'perf-sdf-cluster-32', 'perf-sdf-cluster-128', 'perf-sdf-blob'),
            e('mixed'),
        ],
    },
];

// ---- completeness guard: exactly-once coverage, no dangling ids ----------------

const filed = new Map<string, string>();
for (const section of gallerySections) {
    for (const entry of section.entries) {
        for (const id of [entry.id, ...(entry.partners ?? [])]) {
            if (!(id in sceneSuite)) {
                throw new Error(`sections: '${id}' (section '${section.title}') is not in the scene registry`);
            }
            const prev = filed.get(id);
            if (prev !== undefined) {
                throw new Error(`sections: '${id}' is filed twice ('${prev}' and '${section.title}')`);
            }
            filed.set(id, section.title);
        }
    }
}
for (const id of Object.keys(sceneSuite)) {
    if (!filed.has(id)) {
        throw new Error(`sections: scene '${id}' is not filed in any gallery section — add it to pages/sections.ts`);
    }
}
