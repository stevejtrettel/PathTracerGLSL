import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { compileEnvironmentBake } from '../../src/compiler/EnvironmentBake.js';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { validate } from '../../src/compiler/analyze/Validator.js';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { migrateFieldCenters } from '../../src/compiler/legacyCenters.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';
import { witnessSuite } from '../witnesses/index.js';
import type { RenderStrategy, SceneDescription } from '../../src/compiler/types.js';

const compiler = new Compiler();

function compileMain(scene: SceneDescription, strategy: RenderStrategy): string {
    const renderer = compiler.compile(scene, strategy);
    for (const [id, prog] of renderer.shaders) {
        glslangCheck(prog.vertex, 'vert', `${id} [vertex]`);
        glslangCheck(prog.fragment, 'frag', `${id} [fragment]`);
    }
    return [...renderer.shaders.values()].find((s) => s.fragment.includes('transport_trace'))!.fragment;
}

describe('GLSL ES 3.00 sampler2D precision', () => {
    it('declares precision highp sampler2D in main, display, and environment-bake fragment shaders', () => {
        const renderer = compiler.compile(minimalScene, minimalStrategy);
        for (const [id, prog] of renderer.shaders) {
            expect(prog.fragment, id).toContain('precision highp sampler2D;');
            glslangCheck(prog.fragment, 'frag', id);
        }

        const envScene: SceneDescription = {
            ...structuredClone(minimalScene),
            environment: {
                type: 'procedural',
                glsl: { kind: 'glsl', source: 'vec3(0.4, 0.6, 1.0)' },
            },
        };
        const bake = compileEnvironmentBake(envScene, 'equirect');
        expect(bake).not.toBeNull();
        for (const [id, prog] of bake!.shaders) {
            expect(prog.fragment, id).toContain('precision highp sampler2D;');
            glslangCheck(prog.fragment, 'frag', id);
        }
    });
});

describe('thin-primitive exclusion from ior_of and dispersion', () => {
    function thinAndSolidGlassScene(): SceneDescription {
        return {
            id: 'thin-glass-check',
            ambientSpace: { type: 'euclidean' },
            objects: [
                {
                    type: 'quad',
                    parameters: { corner: [-1, 0, -1], edge1: [2, 0, 0], edge2: [0, 0, 2] },
                    material: 'glass',
                },
                {
                    type: 'sphere',
                    parameters: { center: [0, 1.5, 0], radius: 0.5 },
                    material: 'glass',
                },
            ],
            materials: {
                glass: { model: 'dielectric', ior: { cauchy: [1.5, 0.01] } },
            },
            lights: [{ kind: 'point', position: [3, 4, 2], emission: 30 }],
        };
    }

    it('excludes thin primitives from dispersion.regions while keeping solid interiors', () => {
        const scene = thinAndSolidGlassScene();
        const spectral: RenderStrategy = {
            ...minimalStrategy,
            measurement: { ...minimalStrategy.measurement, color: 'spectral' },
        };
        const { plans } = planRenderers(analyze(scene), scene, [spectral], new DiagnosticBag());
        expect(plans[0].program.dispersion?.regions).toEqual([1]);
    });

    it('returns 1.0 for thin-primitive regions in both unrolled and table ior_of', () => {
        const scene = thinAndSolidGlassScene();
        for (const objectDispatch of ['unrolled', 'table'] as const) {
            const strategy: RenderStrategy = {
                ...minimalStrategy,
                estimator: { ...minimalStrategy.estimator, objectDispatch },
            };
            const frag = compileMain(scene, strategy);
            const iorIdx = frag.indexOf('float ior_of(');
            expect(iorIdx).toBeGreaterThan(-1);
            const iorEnd = frag.indexOf('\n}', iorIdx);
            const iorBody = frag.slice(iorIdx, iorEnd);

            if (objectDispatch === 'unrolled') {
                expect(iorBody).not.toContain('region == 0');
                expect(iorBody).toContain('region == 1');
            } else {
                expect(iorBody).toContain('if (region == 0) return 1.0;');
            }
        }
    });
});

describe('Validator finiteness and legacyCenters malformed-scene guards', () => {
    function runValidation(mutate: (s: SceneDescription, st: RenderStrategy) => void): DiagnosticBag {
        const scene = structuredClone(minimalScene);
        const strategy = structuredClone(minimalStrategy);
        mutate(scene, strategy);
        const bag = new DiagnosticBag('test');
        validate(analyze(scene), scene, strategy, bag);
        return bag;
    }

    it('rejects non-finite camera vectors via isVec3', () => {
        const nanPos = runValidation((_s, st) => {
            st.measurement.camera = { ...st.measurement.camera, position: [NaN, 1, 3], target: [0, 0, 0] };
        });
        expect(nanPos.getErrors().some((e) => e.code === 'invalid-setting' && /position/.test(e.message))).toBe(true);

        const infTarget = runValidation((_s, st) => {
            st.measurement.camera = { ...st.measurement.camera, position: [0, 1, 3], target: [0, Infinity, 0] };
        });
        expect(infTarget.getErrors().some((e) => e.code === 'invalid-setting' && /target/.test(e.message))).toBe(true);
    });

    it('rejects non-finite mesh normals and uvs typed arrays', () => {
        const badNormals = runValidation((s) => {
            s.objects.push({
                kind: 'mesh',
                positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                indices: new Uint32Array([0, 1, 2]),
                normals: new Float32Array([0, 0, 1, 0, NaN, 1, 0, 0, 1]),
                material: 'sphere',
            });
        });
        expect(badNormals.getErrors().some((e) => e.code === 'invalid-setting' && /normal 1.*non-finite/i.test(e.message))).toBe(true);

        const badUvs = runValidation((s) => {
            s.objects.push({
                kind: 'mesh',
                positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                indices: new Uint32Array([0, 1, 2]),
                uvs: new Float32Array([0, 0, 1, 0, Infinity, 1]),
                material: 'sphere',
            });
        });
        expect(badUvs.getErrors().some((e) => e.code === 'invalid-setting' && /uv 2.*non-finite/i.test(e.message))).toBe(true);
    });

    it('rejects NaN packed instance orientations', () => {
        const badQuat = runValidation((s) => {
            s.objects.push({
                kind: 'instanced',
                prototype: { type: 'sphere', parameters: { radius: 0.2 }, material: 'sphere' },
                placements: {
                    count: 1,
                    positions: new Float32Array([0, 0, 0]),
                    orientations: new Float32Array([NaN, 0, 0, 1]),
                },
            });
        });
        expect(badQuat.getErrors().some((e) => e.code === 'invalid-setting' && /unit quaternions/i.test(e.message))).toBe(true);
    });

    it('guards migrateFieldCenters against missing objects, missing ambientSpace, and non-finite centers', () => {
        const warnings = new Set<string>();
        const missingObjects = { id: 'bad' } as unknown as SceneDescription;
        expect(() => migrateFieldCenters(missingObjects, warnings)).not.toThrow();

        const missingAmbient = {
            id: 'bad',
            objects: [{ type: 'capsule', parameters: { center: [0, 1, 0], height: 1, radius: 0.2 }, material: 'm' }],
        } as unknown as SceneDescription;
        expect(() => migrateFieldCenters(missingAmbient, warnings)).not.toThrow();

        const nonFiniteSpherical = {
            id: 'bad',
            ambientSpace: { type: 'spherical' },
            objects: [{ type: 'capsule', parameters: { center: [Infinity, 0, 0], height: 1, radius: 0.2 }, material: 'm' }],
            materials: {},
            lights: [],
        } as unknown as SceneDescription;
        const migrated = migrateFieldCenters(nonFiniteSpherical, warnings);
        const obj = migrated.objects[0];
        expect('transform' in obj ? obj.transform?.rotation : undefined).toBeUndefined();
    });
});

describe('NaN-safe transport, material, and S³ geometry guards in emitted GLSL', () => {
    it('emits NaN-safe pdf, radiance, and quad-distance guards in direct lighting', () => {
        const { scene, strategies } = witnessSuite['cornell-area'];
        const frag = compileMain(scene, strategies[0]);
        expect(frag).toContain('!(ls.pdf > 0.0)');
        expect(frag).toContain('spectrum_is_black(ls.radiance)');
        expect(frag).toContain('!(d2 > 0.0)');
        expect(frag).toContain('!(cos_l > 0.0)');
    });

    it('guards near-index-matched microfacet denominators in rough_dielectric', () => {
        const scene = structuredClone(minimalScene);
        scene.materials.sphere = { model: 'rough_dielectric', ior: 1.5, roughness: 0.2 };
        const frag = compileMain(scene, minimalStrategy);
        expect(frag).toContain('!(denom > 0.0)');
    });

    it('uses s3_angle in S³ mesh chart rays and inside-test root selection in S³ spheres', () => {
        const s3 = witnessSuite['s3-arcs'];
        const sphereFrag = compileMain(s3.scene, s3.strategies[0]);
        expect(sphereFrag).toContain('a > cr ? exit_t : entry');

        const s3Mesh = witnessSuite['s3-mesh-pose'];
        const meshFrag = compileMain(s3Mesh.scene, s3Mesh.strategies[0]);
        expect(meshFrag).toContain('s3_angle(b, w)');
        expect(meshFrag).not.toContain('atan(b, w)');
    });
});
