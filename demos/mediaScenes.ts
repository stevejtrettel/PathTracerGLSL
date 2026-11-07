// demos/mediaScenes.ts
// R-FOGCUBE (validation §5, absorbing variant): a gray absorber cube over an emissive
// checker floor. The silhouette edge must show NO Fresnel-like rim (a rim = the null
// interface leaked a BSDF). Eyeball-only — the numeric media witnesses (F-SLAB,
// F-BOX-M, haze) live in src/witnesses/scenes/mediaWitness.ts.

import type { SceneDescription, RenderStrategy } from '../src/compiler/types.js';
import { cornellBox } from '../tests/witnesses/scenes/cornellBox.js';

// ---------------------------------------------------------------------------
// R-FOGCUBE (absorbing variant) — gray absorber cube floating over an emissive
// checker floor. Eyeball invariant: the cube dims the checker behind it with NO
// bright rim at the silhouette (any Fresnel-like edge = a leaked BSDF at the null
// interface). Grazing rays have near-zero path length through the cube, so the
// silhouette should fade smoothly to the background.
// ---------------------------------------------------------------------------

export const fogcubeScene: SceneDescription = {
    id: 'fogcube',
    name: 'R-FOGCUBE (null-interface rim witness)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Emissive checker floor: solid below y = 0
        {
            type: 'plane', parameters: { normal: [0, 1, 0], offset: 0.0 },
            material: 'floor',
        },
        // The absorber cube, floating
        {
            type: 'box', parameters: { center: [0, 1.0, 0], halfSize: [0.5, 0.5, 0.5] },
            material: 'mist',
        },
    ],
    materials: {
        floor: {
            model: 'lambert',
            albedo: [0, 0, 0],
            emission: {
                kind: 'glsl',
                source: 'mix(vec3(0.15), vec3(1.0), mod(floor(p.x * 2.0) + floor(p.z * 2.0), 2.0))',
            },
        },
        mist: { model: 'none', medium: { sigma_a: [1.5, 1.5, 1.5] } },
    },
    lights: [],
};

export const fogcubeStrategy: RenderStrategy = {
    id: 'pathtracer',
    measurement: {
        camera: { type: 'pinhole', fov: 0.8 },
        maxBounces: 6,
    },
    estimator: {
        directLighting: 'none',
        russianRoulette: null,
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'reinhard' } },
};

// ---------------------------------------------------------------------------
// Two scattering fog boxes over the emissive checker — LEFT rayleigh, RIGHT hg —
// exercising the multi-model medium dispatch (interaction_medium_* over mp.model). The
// rayleigh box has a wavelength-shaped σ_s (more blue) so it scatters a cool haze; the hg
// box is forward-scattering neutral. Same extinction otherwise. (glslang coverage for
// the rayleigh occupant + the 2-arm dispatch; the look is the owner's GPU check.)
// ---------------------------------------------------------------------------

export const rayleighScene: SceneDescription = {
    id: 'rayleigh',
    name: 'Volume scattering models: rayleigh · hg',
    ambientSpace: { type: 'euclidean' },
    objects: [
        {
            type: 'plane', parameters: { normal: [0, 1, 0], offset: 0.0 },
            material: 'floor',
        },
        {
            type: 'box', parameters: { center: [-0.65, 1.0, 0], halfSize: [0.45, 0.45, 0.45] },
            material: 'rayleigh_fog',
        },
        {
            type: 'box', parameters: { center: [0.65, 1.0, 0], halfSize: [0.45, 0.45, 0.45] },
            material: 'hg_fog',
        },
    ],
    materials: {
        floor: {
            model: 'lambert',
            albedo: [0, 0, 0],
            emission: {
                kind: 'glsl',
                source: 'mix(vec3(0.15), vec3(1.0), mod(floor(p.x * 2.0) + floor(p.z * 2.0), 2.0))',
            },
        },
        // Rayleigh: λ⁻⁴ color lives in σ_s (bluer), not the (parameter-free) phase.
        rayleigh_fog: { model: 'none', medium: { sigma_a: [0.1, 0.1, 0.1], sigma_s: [0.7, 1.0, 1.6], model: 'rayleigh' } },
        // HG: neutral σ_s, forward-scattering (g = 0.6).
        hg_fog: { model: 'none', medium: { sigma_a: [0.1, 0.1, 0.1], sigma_s: [1.1, 1.1, 1.1], model: 'hg', phase_g: 0.6 } },
    },
    lights: [],
};

// ---------------------------------------------------------------------------
// phase-lab — the DRAINE card, and a containment test you can perform by dragging.
//
// Draine (2003) is a two-parameter family that CONTAINS two occupants this suite
// already ships. `draine.test.ts` asserts that on the CPU to 1e-12; this card is
// the same claim on the GPU, in a form you check by eye:
//
//     α → 0            the CENTER box must become the LEFT box   (Henyey–Greenstein)
//     α → 1 with g → 0 the CENTER box must become the RIGHT box  (Rayleigh)
//     α = 1, g ≠ 0     Cornette–Shanks — new territory, no neighbour to match
//
// If the centre never matches its neighbours, either the generated phase dispatch
// is not selecting the model or draine's sampler disagrees with its own eval.
//
// THE THREE BOXES ARE LIT IDENTICALLY BY CONSTRUCTION, which is what makes the
// comparison worth making: a DIRECTIONAL light has no 1/r² falloff, so all three
// receive exactly the same irradiance from exactly the same direction. (A point light
// behind the row would have lit the outer boxes ~10% dimmer than the centre and
// quietly wrecked the whole claim.) The residual difference between the three is
// perspective alone, so if the centre reads differently at α = 0, that is the phase
// function talking. The EXACT gate belongs in a witness, where an orthographic camera
// removes the perspective term too.
//
// σ_a and σ_s are IDENTICAL and neutral across all three — deliberately unlike the
// `rayleigh` card, which varies σ_s to show off λ⁻⁴ colour. Here any difference in
// colour or brightness must come from the phase function alone.
//
// WHY THE LIGHT IS BEHIND, AND WHY THE MEDIA ARE THIN. The first version of this card
// lit the boxes from a large emissive checker floor and made them optically thick. It
// rendered, and it was USELESS: near-uniform illumination plus heavy multiple
// scattering washes the phase function out completely, and all three boxes measured
// within 0.6% of each other at EVERY α. A containment test that cannot fail is not a
// test. Backlighting at near-forward geometry (u ≈ 1) with σ_t·L ≈ 1 keeps single
// scattering dominant, which is the only regime where the angular kernel is legible —
// the same reason the `haze` witness backlights its g-drag.
// ---------------------------------------------------------------------------

export const phaseLabScene: SceneDescription = {
    id: 'phase-lab',
    name: 'Phase lab: draine contains hg and rayleigh',
    ambientSpace: { type: 'euclidean' },
    objects: [
        { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0.0 }, material: 'floor', name: 'floor' },
        // SPHERES, not boxes, and that is a correctness choice rather than a stylistic
        // one. Boxes were the first try: the outer two present a side face to an
        // off-axis camera while the centre presents only its front, so their chord
        // distributions differ and the three measured 3% apart even where the physics
        // says they must agree. A sphere looks the same from every direction — the only
        // remaining asymmetry is the scattering cosine itself (u = 0.99 at the centre vs
        // 0.96 at the ends), which is the thing being measured.
        { type: 'sphere', parameters: { center: [-1, 1.7, 0], radius: 0.42 }, material: 'hg_fog', name: 'hg' },
        { type: 'sphere', parameters: { center: [0, 1.7, 0], radius: 0.42 }, material: 'draine_fog', name: 'draine' },
        { type: 'sphere', parameters: { center: [1, 1.7, 0], radius: 0.42 }, material: 'rayleigh_fog', name: 'rayleigh' },
    ],
    materials: {
        // A plain dim floor for ground context only. It is NOT the light: an emissive
        // floor was the first version's mistake (see the header) — a large near-uniform
        // source is precisely what a phase function cannot show through.
        floor: { model: 'lambert', albedo: [0.22, 0.22, 0.24] },
        // The CONTROL on the left: hg, driven by the same g slider as the centre box, so
        // dragging g moves both together and only α can separate them.
        hg_fog: {
            model: 'none',
            medium: {
                sigma_a: [0.02, 0.02, 0.02], sigma_s: [1.1, 1.1, 1.1], model: 'hg',
                phase_g: { param: 'phase.g', default: 0.0, min: -0.9, max: 0.9 },
            },
        },
        // The SUBJECT. Two live sliders, zero recompiles — phase rows ride the same
        // mintValueUniform path as every other {param} (materials.ts, "Phase params follow
        // the schemas"), so the occupant's descriptor row was the whole cost of the dial.
        draine_fog: {
            model: 'none',
            medium: {
                sigma_a: [0.02, 0.02, 0.02], sigma_s: [1.1, 1.1, 1.1], model: 'draine',
                phase_g: { param: 'phase.g', default: 0.0, min: -0.9, max: 0.9 },
                // Default 1 = Cornette–Shanks, so the card opens on the interesting case
                // rather than on a copy of its left neighbour. Floor is 0 (α < 0 NaNs the
                // sampler's quartic — the Validator rejects it); the fog fit reaches ~37.
                phase_alpha: { param: 'phase.alpha', default: 1.0, min: 0.0, max: 20.0 },
            },
        },
        // The CONTROL on the right: rayleigh is parameter-free, so this box never moves.
        // At g = 0, α = 1 the centre box must land exactly on it.
        rayleigh_fog: {
            model: 'none',
            medium: { sigma_a: [0.02, 0.02, 0.02], sigma_s: [1.1, 1.1, 1.1], model: 'rayleigh' },
        },
    },
    // BACKLIT, and DIRECTIONAL so all three boxes get identical irradiance from an
    // identical direction (no 1/r²). Travelling toward +z and slightly down, i.e. from
    // behind the row toward the camera: the scattering cosine into the lens is u ≈ 1,
    // the forward limb where the phase functions differ most.
    lights: [{ kind: 'directional', direction: [0, -0.18, 1], emission: 3.2 }],
};

export const phaseLabStrategy: RenderStrategy = {
    id: 'nee',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 8 },
    estimator: { directLighting: 'nee', russianRoulette: { startDepth: 4 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

export const rayleighStrategy: RenderStrategy = {
    id: 'pathtracer',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 8 },
    estimator: { directLighting: 'none', russianRoulette: { startDepth: 4 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

// ---------------------------------------------------------------------------
// groundfog — the heterogeneous-media PLAYGROUND (fable-heterogeneous-media.md).
// This card exists to be EDITED: the fog is a formula of position `p` plus two
// declared sliders, running on the delta-tracking arms. Change the source string,
// reload, drag the sliders — density and falloff move live (zero recompiles), and
// the majorant ceiling (D1) means no slider position or formula spike can break
// correctness: the field saturates at σ̄ instead.
//   σ_s(p) = gain · exp(−falloff · p.y) · (0.6 + 0.4·sin(2x)·sin(2z))
// — exponential ground fog with a gentle patchiness swirl. Ideas to try: swap the
// sin-product for mod() bands; make it a vec3 for colored fog; add a third slider.
// Keep majorant ≥ the biggest value your formula (× slider max) can reach where
// rays travel — a too-small ceiling doesn't break anything, it just flattens peaks.
// ---------------------------------------------------------------------------

export const groundfogScene: SceneDescription = {
    id: 'groundfog',
    name: 'Ground Fog (heterogeneous playground)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0.0 }, material: 'floor', name: 'floor' },
        { type: 'sphere', parameters: { center: [-1.2, 0.7, 0], radius: 0.7 }, material: 'chrome', name: 'orb' },
        { type: 'box', parameters: { center: [0.9, 0.75, -0.9], halfSize: [0.5, 0.75, 0.5] }, material: 'red', name: 'pillar' },
        { type: 'sphere', parameters: { center: [0.6, 0.35, 1.1], radius: 0.35 }, material: 'clay', name: 'pebble' },
    ],
    materials: {
        floor: { model: 'lambert', albedo: [0.45, 0.45, 0.45] },
        chrome: { model: 'mirror', f0: [0.9, 0.9, 0.9] },
        red: { model: 'lambert', albedo: [0.6, 0.15, 0.12] },
        clay: { model: 'lambert', albedo: [0.55, 0.45, 0.35] },
        fog: {
            model: 'none',
            medium: {
                sigma_a: [0.01, 0.01, 0.01],
                sigma_s: {
                    kind: 'glsl',
                    source: 'u_fog_gain * exp(-u_fog_falloff * p.y) * (0.6 + 0.4 * sin(2.0 * p.x) * sin(2.0 * p.z))',
                    params: [
                        { param: 'fog.gain', default: 1.2, min: 0.0, max: 4.0 },
                        { param: 'fog.falloff', default: 1.5, min: 0.0, max: 5.0 },
                    ],
                },
                majorant: 4.2,   // ≥ gain_max · 1.0 at y = 0 — the D1 ceiling
                phase_g: 0.4,
            },
        },
    },
    lights: [{ kind: 'point', position: [1.5, 3.2, 1.5], emission: 25 }],
    ambientMedium: 'fog',
};

export const groundfogStrategy: RenderStrategy = {
    id: 'pt-nee-het',
    measurement: { camera: { type: 'pinhole', fov: 0.9 }, maxBounces: 24 },
    estimator: {
        directLighting: 'nee',
        volumeSampling: 'delta-tracking',
        russianRoulette: { startDepth: 4 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'reinhard' } },
};

// ---------------------------------------------------------------------------
// fogblobs — MATHEMATICAL DENSITY FIELDS in a Cornell room (the blob demo).
// The medium is a sum of smooth fields, one term per shape — the metaball idea
// applied to DENSITY instead of a surface. Starting form: TWO nearby Gaussians,
//   density(p) = gain · ( exp(−sharp·|p − c₁|²) + exp(−sharp·|p − c₂|²) )
// Terms ADD, so the blobs merge smoothly where they overlap: drag `sharp` down and
// they fuse into one form, up and they separate into crisp puffs. Sculpt by editing
// the source — move centers, add terms (any distance field d(p) works as
// exp(−sharp·d²): rings, segments, curves), or go vec3 for colored fog.
// The ceiling quad drives NEE through the blobs — self-shadowing via ratio-tracked
// shadow segments; the delta-tracking arm renders the volume itself.
// Majorant 8.2 bounds the field at typical slider positions; extreme corner cases
// (max gain × fully fused blobs ≈ 10.8) saturate against the D1 ceiling — flattened
// peaks, never misrendering.
// ---------------------------------------------------------------------------

export const fogblobsScene: SceneDescription = {
    ...cornellBox,
    id: 'fogblobs',
    name: 'Fog Blobs (mathematical density field)',
    // Walls only — the blobs are the subject.
    objects: cornellBox.objects.filter((o) => 'type' in o && o.type === 'plane'),
    materials: {
        white: { model: 'lambert', albedo: [0.73, 0.73, 0.73] },
        red: { model: 'lambert', albedo: [0.65, 0.05, 0.05] },
        green: { model: 'lambert', albedo: [0.12, 0.45, 0.15] },
        fog: {
            model: 'none',
            medium: {
                sigma_a: [0.02, 0.02, 0.02],
                sigma_s: {
                    kind: 'glsl',
                    // Two Gaussians close enough to merge at low sharpness — drag
                    // blob.sharp down and they fuse into one form, up and they separate.
                    source: 'u_blob_gain * ('
                        + 'exp(-u_blob_sharp * dot(p - vec3(-0.35, 1.1, -0.5), p - vec3(-0.35, 1.1, -0.5)))'
                        + ' + exp(-u_blob_sharp * dot(p - vec3(0.35, 0.9, -0.5), p - vec3(0.35, 0.9, -0.5)))'
                        + ')',
                    params: [
                        { param: 'blob.gain', default: 6.0, min: 0.0, max: 8.0 },
                        { param: 'blob.sharp', default: 14.0, min: 2.0, max: 40.0 },
                    ],
                },
                majorant: 8.2,
                phase_g: 0.3,
            },
        },
    },
    lights: [
        {
            kind: 'quad',
            corner: [-0.5, 1.98, -0.5],
            edge1: [1.0, 0.0, 0.0],
            edge2: [0.0, 0.0, 1.0],
            emission: 15.0,
        },
    ],
    ambientMedium: 'fog',
};

export const fogblobsStrategy: RenderStrategy = {
    id: 'pt-nee-het',
    measurement: { camera: { type: 'pinhole', fov: 0.9 }, maxBounces: 24 },
    estimator: {
        directLighting: 'nee',
        volumeSampling: 'delta-tracking',
        russianRoulette: { startDepth: 4 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'reinhard' } },
};

// ---------------------------------------------------------------------------
// glowblobs — EMISSIVE density fields (impl-plan-medium-emission): the fogblobs
// Gaussians, now GLOWING. `emission` is ε, the volume emission coefficient
// (radiance per unit length, P1) — here each blob gets its own color: one warm,
// one cool, sharing the σ_s field's shape. glow.heat scales brightness live;
// blob.sharp tightens BOTH density and glow (the params are shared across the two
// expressions — one slider, two fields). Deep-core brightness saturates toward
// ε/σ_t (the source function); the D1 ceiling scales ε with the density (P2), so
// clamped peaks dim consistently instead of blowing out.
// ---------------------------------------------------------------------------

const GLOW_C1 = 'vec3(-0.35, 1.1, -0.5)';
const GLOW_C2 = 'vec3(0.35, 0.9, -0.5)';
const GLOW_G1 = `exp(-u_blob_sharp * dot(p - ${GLOW_C1}, p - ${GLOW_C1}))`;
const GLOW_G2 = `exp(-u_blob_sharp * dot(p - ${GLOW_C2}, p - ${GLOW_C2}))`;

export const glowblobsScene: SceneDescription = {
    ...cornellBox,
    id: 'glowblobs',
    name: 'Glow Blobs (emissive density field)',
    objects: [
        ...cornellBox.objects.filter((o) => 'type' in o && o.type === 'plane'),
    ],
    // The ceiling panel is now an EXPLICIT quad light with DRIVEN emission (driven-lights
    // Stage A): NEE samples it directly, so lamp.power dials a real, low-noise room light —
    // and still slides to 0 (the light ships zero selection mass, never picked) for pure glow.
    lights: [{
        kind: 'quad',
        corner: [-0.5, 1.98, -0.5], edge1: [1.0, 0.0, 0.0], edge2: [0.0, 0.0, 1.0],  // emits DOWN
        emission: { param: 'lamp.power', default: 8.0, min: 0.0, max: 20.0 },
    }],
    materials: {
        white: { model: 'lambert', albedo: [0.73, 0.73, 0.73] },
        red: { model: 'lambert', albedo: [0.65, 0.05, 0.05] },
        green: { model: 'lambert', albedo: [0.12, 0.45, 0.15] },
        fog: {
            model: 'none',
            medium: {
                sigma_a: [0.05, 0.05, 0.05],
                sigma_s: {
                    kind: 'glsl',
                    source: `u_blob_gain * (${GLOW_G1} + ${GLOW_G2})`,
                    params: [
                        { param: 'blob.gain', default: 6.0, min: 0.0, max: 8.0 },
                        { param: 'blob.sharp', default: 14.0, min: 2.0, max: 40.0 },
                    ],
                },
                emission: {
                    kind: 'glsl',
                    // One warm blob, one cool blob — per-term ε colors (vec3-weighted).
                    source: `u_glow_heat * (vec3(1.0, 0.35, 0.08) * ${GLOW_G1} + vec3(0.15, 0.4, 1.0) * ${GLOW_G2})`,
                    params: [
                        { param: 'glow.heat', default: 3.0, min: 0.0, max: 10.0 },
                        { param: 'blob.sharp', default: 14.0, min: 2.0, max: 40.0 },
                    ],
                },
                majorant: 8.2,
                phase_g: 0.3,
            },
        },
    },
    ambientMedium: 'fog',
};

// key 1: NEE — the driven quad light is sampled directly (shadow rays walk the fog via
// shadow_media); key 2: pt — the same scene chance-hitting the panel (grainier), the
// before/after of the graduation.
export const glowblobsStrategy: RenderStrategy = {
    id: 'pt-nee-het',
    measurement: { camera: { type: 'pinhole', fov: 0.9 }, maxBounces: 24 },
    estimator: {
        directLighting: 'nee',
        volumeSampling: 'delta-tracking',
        russianRoulette: { startDepth: 4 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'reinhard' } },
};

export const glowblobsPtStrategy: RenderStrategy = {
    ...glowblobsStrategy,
    id: 'pt-het',
    estimator: { ...glowblobsStrategy.estimator, directLighting: 'none' },
};
