// Phase 5 GLSL AST narrowing invariants:
//   - Lazy Euclidean tangent frame (Hit.frame -> Hit.n; ONB built locally in BSDF samplers)
//   - Redundant Hit.ng alias elimination on non-smooth scenes (preserved on smooth meshes)
//   - Type-aware dead struct-field & phantom empty-struct elimination (Wavelengths/WavelengthSample)
//   - Dead parameter & unused pure/RNG argument elision
//   - Uniform ambient medium current_medium elimination + grouped axis-aligned planes/quads + unrolled spectrum reductions

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { analyticMinimal, analyticStrategy } from '../witnesses/scenes/analyticMinimal.js';
import { cornellBox } from '../witnesses/scenes/cornellBox.js';

const misStrategy: RenderStrategy = {
    id: 'pt-mis',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'mis', russianRoulette: { startDepth: 3 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

const spectralStrategy: RenderStrategy = {
    id: 'spectral',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4, color: 'spectral' },
    estimator: { directLighting: 'nee', russianRoulette: { startDepth: 3 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

function fragOf(scene: SceneDescription, strategy: RenderStrategy = misStrategy): string {
    const res = new Compiler().compile(scene, strategy);
    return [...res.shaders.entries()].find(([k]) => k.endsWith('-main'))![1].fragment;
}

function structBody(frag: string, name: string): string {
    const m = frag.match(new RegExp(`struct ${name} \\{[\\s\\S]*?\\};`));
    expect(m, `missing struct ${name}`).not.toBeNull();
    return m![0];
}

describe('Phase 5 struct, frame, and parameter narrowing', () => {
    it('replaces Hit.frame with Direction n lazily and drops Hit.ng on non-smooth scenes', () => {
        const frag = fragOf(analyticMinimal, analyticStrategy);
        const hit = structBody(frag, 'Hit');
        expect(hit).toContain('Direction n;');
        expect(hit).not.toContain('Frame frame;');
        expect(hit).not.toContain('Direction ng;');
        expect(hit).not.toContain('uv;');
        expect(hit).not.toContain('element;');
        expect(hit).not.toContain('region_from;');
        expect(hit).not.toContain('region_to;');
        // Frame drops unused `Point p;` and ambient_frame drops `Point p` parameter.
        const frame = structBody(frag, 'Frame');
        expect(frame).not.toContain('Point p;');
        expect(frag).toContain('Frame ambient_frame(Direction n) {');
        expect(frag).toContain('Frame f = ambient_frame(hit.n);');
        // primitive_intersect never builds an ONB.
        const piStart = frag.indexOf('bool primitive_intersect(');
        const piEnd = frag.indexOf('\n}', piStart);
        expect(frag.slice(piStart, piEnd)).not.toContain('ambient_frame');
    });

    it('preserves Hit.ng on smooth meshes where shading normal differs from geometric normal', () => {
        const smoothMesh: SceneDescription = {
            id: 'smooth-mesh-p5',
            ambientSpace: { type: 'euclidean' },
            objects: [
                {
                    kind: 'mesh',
                    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                    normals: new Float32Array([0, 0, 1, 0.2, 0, 0.98, 0, 0.2, 0.98]),
                    indices: new Uint32Array([0, 1, 2]),
                    material: 'm',
                },
            ],
            materials: { m: { model: 'lambert', albedo: [0.5, 0.5, 0.5] } },
            lights: [{ kind: 'point', position: [0, 3, 2], emission: 10 }],
        };
        const frag = fragOf(smoothMesh);
        const hit = structBody(frag, 'Hit');
        expect(hit).toContain('Direction n;');
        expect(hit).toContain('Direction ng;');
    });

    it('eliminates phantom Wavelengths/WavelengthSample in RGB mode while preserving them in spectral mode', () => {
        const rgb = fragOf(analyticMinimal, analyticStrategy);
        expect(rgb).not.toContain('struct Wavelengths');
        expect(rgb).not.toContain('struct WavelengthSample');
        expect(rgb).not.toContain('wavelengths_sample');

        const spec = fragOf(analyticMinimal, spectralStrategy);
        expect(spec).toContain('struct Wavelengths');
        expect(spec).toContain('vec4 lambda;');
        expect(spec).toContain('struct WavelengthSample');
        expect(spec).toContain('wavelengths_sample()');
    });

    it('prunes dead parameters and unused RNG draws (uc, xiLens, point-light xi)', () => {
        const frag = fragOf(analyticMinimal, analyticStrategy);
        // Lambert drops unused `float uc` parameter and its `random()` argument,
        // and 1-field MaterialProperties unboxes directly to Spectrum.
        expect(frag).toContain('InteractionSample lambert_sample(Direction wo, Hit hit, Spectrum mp, vec2 u)');
        expect(frag).toContain('InteractionSample bs = lambert_sample(wo, hit, props, random2());');
        // Pinhole camera drops unused `xiLens` and its `random2()` draw in main().
        expect(frag).toContain('Ray camera_generateRay(vec2 film)');
        expect(frag).not.toContain('xiLens');
        // Point-light-only lighting_sample inlines directly to point_light_sample with no random2().
        expect(frag).not.toContain('lighting_sample(');
        expect(frag).toContain('point_light_sample(PointLight(');
        // Single-plane scene omits vec3 inv_dir and uses scalar division.
        expect(frag).not.toContain('vec3 inv_dir');
        // Unrolled spectrum_max (no dynamic vector indexing loop).
        expect(frag).toContain('return max(s.x, max(s.y, s.z));');
    });

    it('groups axis-aligned planes and specializes axis-aligned quads and uniform ambient media', () => {
        const fogRoom: SceneDescription = {
            ...cornellBox,
            id: 'fog-room-p5',
            ambientMedium: 'fog',
            materials: {
                ...cornellBox.materials,
                fog: { model: 'none', medium: { sigma_a: [0.05, 0.05, 0.05], sigma_s: [0.2, 0.2, 0.2], phase_g: 0.3 } },
            },
            lights: [{ kind: 'quad', corner: [-0.5, 1.98, -0.5], edge1: [1, 0, 0], edge2: [0, 0, 1], emission: 15 }],
        };
        const frag = fragOf(fogRoom, misStrategy);
        // Axis-aligned quad fast path removes generic quad_intersect/struct Quad.
        expect(frag).not.toContain('struct Quad ');
        expect(frag).not.toContain('quad_intersect(');
        // Uniform ambient medium unboxes 1-field MediumProperties directly to float and drops current_medium.
        expect(frag).not.toContain('struct MediumProperties');
        expect(frag).toContain('InteractionSample hg_sample(Direction wo, float mp, vec2 xi)');
        expect(frag).not.toContain('current_medium');
        // Unrolled spectrum_average for RGB.
        expect(frag).toContain('return (s.x + s.y + s.z) * (1.0 / 3.0);');
    });
});
