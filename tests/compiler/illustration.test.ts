import { describe, expect, it } from 'vitest';
import { Compiler, explainShading, oneShot, pathTrace, type OneShotOptions } from '../../src/compiler/index.js';
import type { MaterialDescription, SceneDescription } from '../../src/compiler/types.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';
import { attrTwin, meshInstanceTwin } from '../witnesses/scenes/instanceWitness.js';
import { meshQuadTwin } from '../witnesses/scenes/meshWitness.js';
import { illustrationWitness } from '../witnesses/scenes/illustration.js';
import { sphericalSources } from '../witnesses/scenes/pointConnections.js';

const camera = minimalStrategy.measurement.camera;
const options: OneShotOptions = {
    camera, shading: 'ink',
    probes: { shadow: { type: 'hard', light: 0 }, reflection: { type: 'firstHit', shading: 'flat' } },
    interfaces: { dielectric: { type: 'refract', totalInternalReflection: 'reflect', maxCrossings: 4 } },
};
const compiler = new Compiler();
function fragment(scene: SceneDescription, style: OneShotOptions) {
    const renderer = compiler.compile(scene, oneShot(style));
    const source = renderer.shaders.get(renderer.id + '-main')!.fragment;
    glslangCheck(source, 'frag', renderer.id + '-' + style.shading);
    return source;
}

function sphere(material: MaterialDescription): SceneDescription {
    return { ...minimalScene, materials: { ...minimalScene.materials, sphere: material } };
}

describe('link shading from the functions it calls', () => {
    it('walks local helpers once, including conditionals, ignoring comments and unreachable helpers', () => {
        const source = `
            vec3 pen_unused(Hit h) { return reflection_probe(h, h.frame.n); }
            vec3 pen_fill(Hit h) { return surface_color(h); }
            vec3 pen_shade(Hit h, Direction view) {
                // reflection_probe(h, view)
                if (shadow_probe(h)) return 0.5 * pen_fill(h);
                return pen_fill(h);
            }`;
        const uses = explainShading({ shading: 'pen', probes: { shadow: { type: 'hard', light: 0 } } }, { pen: source });
        expect(uses).toEqual([{ id: 'pen', functions: ['pen_shade', 'pen_fill'], calls: ['shadow_probe', 'surface_color'] }]);
    });

    it('follows a probe into a second shader in dependency order', () => {
        expect(explainShading(options)).toEqual([
            { id: 'flat', functions: ['flat_shade'], calls: ['surface_color'] },
            { id: 'ink', functions: ['ink_shade'], calls: ['surface_color', 'shadow_probe', 'reflection_probe'] },
        ]);
    });

    it('compiles a new shader from its source alone, including direct chart reads', () => {
        const chart = `
            vec3 chart_unused(Hit h) { return vec3(shadow_probe(h)); }
            vec3 chart_color(Hit h) { return vec3(h.uv, 0.0); }
            vec3 chart_shade(Hit h, Direction v) { return chart_color(h); }`;
        const style = { camera, shading: 'chart', shaders: { chart, spare: 'invalid but never selected' } };
        const source = fragment({ ...minimalScene, lights: [] }, style);
        expect(source).toMatch(/sphere_uv|atan\(/);
        expect(source).not.toMatch(/chart_unused|shadow_probe|_any\(|surface_color|spare/);
        expect(explainShading(style)[0]).toMatchObject({ id: 'chart', calls: [], readsUv: true });
        expect(() => compiler.compile(minimalScene, oneShot({ camera, shading: 'chart' }))).toThrow(/Unknown shading model/);
    });

    it('keeps two meanings of the same shader name isolated across strategies and serialization', () => {
        const draw = (id: string, color: string) => oneShot({
            id, camera, shading: 'paint',
            shaders: { paint: `vec3 paint_shade(Hit h, Direction v) { return ${color}; }` },
        });
        const a = draw('pigment', 'surface_color(h)');
        const b = draw('solid', 'vec3(0.25)');
        for (const order of [[a, b], [b, a]]) {
            const compiled = compiler.compileScene(minimalScene, JSON.parse(JSON.stringify(order)));
            for (const r of compiled.renderers) {
                const source = r.shaders.get(r.id + '-main')!.fragment;
                glslangCheck(source, 'frag', r.id);
                expect(source.includes('surface_color')).toBe(r.id.startsWith('pigment-'));
            }
        }
    });

    it('links local and library shaders through the same probe graph', () => {
        const accent = 'vec3 accent_shade(Hit h, Direction v) { return vec3(0.13, 0.51, 0.73); }';
        const style: OneShotOptions = {
            ...options, shaders: { accent },
            probes: { ...options.probes, reflection: { type: 'firstHit', shading: 'accent' } },
        };
        expect(explainShading(style).map(s => s.id)).toEqual(['accent', 'ink']);
        expect(fragment(minimalScene, style)).toContain('0.73');
        expect(() => compiler.compile(minimalScene, oneShot({
            ...style, shaders: { accent, ink: 'vec3 ink_shade(Hit h, Direction v) { return vec3(0.0); }' },
        }))).toThrow(/ink.*registered/);
        const cycle = 'vec3 accent_shade(Hit h, Direction v) { return reflection_probe(h, v); }';
        expect(() => explainShading({ ...style, shaders: { accent: cycle } })).toThrow(/Recursive probe/);
    });

    it('diagnoses helper names shared by two linked shaders', () => {
        const line = `
            vec3 line_fill_shade(Hit h, Direction v) { return vec3(1.0); }
            vec3 line_shade(Hit h, Direction v) { return reflection_probe(h, v); }`;
        const line_fill = 'vec3 line_fill_shade(Hit h, Direction v) { return vec3(0.1); }';
        expect(() => explainShading({
            shading: 'line', shaders: { line, line_fill },
            probes: { reflection: { type: 'firstHit', shading: 'line_fill' } },
        })).toThrow(/line_fill_shade.*'line'.*'line_fill'/);
    });

    it.each([
        ['float x_shade(Hit h, Direction v) { return 1.0; }', /Expected vec3 x_shade/],
        ['vec3 x_shade(Hit h, out Direction v) { return v; }', /Expected vec3 x_shade/],
        ['#define COLOR vec3(0.0)\nvec3 x_shade(Hit h, Direction v) { return COLOR; }', /no macros/],
        ['vec3 x_shade(Hit h, Direction v) { return x_shade(h, v); }', /x_shade → x_shade/],
        ['vec3 x_shade(Hit h, Direction v) { return random3(); }', /x_shade → random3/],
        ['vec3 x_shade(Hit h, Direction v) { return surface_color(h, v); }', /surface_color expects 1/],
        ['vec3 x_shade(Hit h, Direction v) { return mystery_probe(h); }', /unknown shading operation/],
        ['float x_f() { return 1.0; } float x_f(float f) { return f; }', /overloaded/],
    ] as const)('diagnoses %s', (x, error) => {
        expect(() => explainShading({ shading: 'x' }, { x })).toThrow(error);
    });

    it('reports missing providers and cycles as compiler diagnostics', () => {
        const compile = (style: OneShotOptions) => compiler.compile(minimalScene, oneShot(style));
        expect(() => compile({ camera, shading: 'toString' })).toThrow(/Unknown shading model/);
        expect(() => compile({ camera, shading: 'ink' })).toThrow(/ink_shade → shadow_probe/);
        expect(() => compile({ ...options, probes: { shadow: options.probes!.shadow } })).toThrow(/probes.reflection/);
        expect(() => compile({ ...options, probes: { ...options.probes, reflection: { type: 'firstHit', shading: 'ink' } } }))
            .toThrow(/ink_shade → reflection_probe → ink_shade/);
        expect(() => compiler.compile({ ...minimalScene, lights: [] }, oneShot(options))).toThrow(/point light/);
        expect(() => compile({ ...options, interfaces: { dielectric: { ...options.interfaces!.dielectric!, maxCrossings: -1 } } }))
            .toThrow(/maxCrossings/);
    });
});

describe('one-shot specialized GLSL', () => {
    it('shares scene data with path tracing and preserves the path tracer', () => {
        const strategy = oneShot(options);
        expect(pathTrace({ camera })).toEqual(minimalStrategy);
        const { renderers: [ink, pt] } = compiler.compileScene(minimalScene, [strategy, pathTrace({ camera })]);
        expect(pt.shaders).toEqual(compiler.compile(minimalScene, minimalStrategy).shaders);
        const source = ink.shaders.get(ink.id + '-main')!.fragment;
        expect(source).toContain('ink_shade(');
        expect(source).toContain('flat_shade(');
        expect(source).toContain('shadow_probe(');
        expect(source).toContain('reflection_probe(');
        expect(source).toContain('gl_FragCoord.xy + u_pixelOffset');
        expect(source).not.toMatch(/random|rng_|u_sampleCount|u_resetSalt|u_previous|PathState|BSDF|roulette|interaction_|lighting_sample|environment_radiance|u_env|glass_direction|ior_of|normal_shade/);
        expect(JSON.parse(JSON.stringify(strategy))).toEqual(strategy);
    });

    it('keeps all four coordinates of a spherical hard-shadow target without sampling', () => {
        const { scene, strategies } = sphericalSources();
        const source = fragment(scene, { ...options, camera: strategies[0].measurement.camera });
        expect(source).toMatch(/blocked_to\(hit, vec4\(/);
        expect(source).not.toMatch(/ambient_other_aim|lighting_sample|random2/);
    });

    it('does not link unused probes, material controls, indexes, or sampling', () => {
        const scene = sphere({
            model: 'ggx', f0: { param: 'metal.color', default: [0.1, 0.5, 0.9] },
            roughness: { param: 'metal.roughness', default: 0.4 },
        });
        const flat = fragment(scene, { ...options, shading: 'flat' });
        expect(flat).toContain('u_metal_color');
        expect(flat).not.toMatch(/roughness|ggx_|_any\(|_probe\(|ior_of|u_env/);
        const normal = fragment({ ...scene, lights: [] }, { ...options, shading: 'normal' });
        expect(normal).not.toMatch(/u_metal|material_of|surface_color|MaterialProperties|_any\(|_probe\(|ray_spawn|rng_/);
    });

    it('links only the selected reflection and reads procedural albedo', () => {
        const env = fragment(sphere({ model: 'checker' }), {
            ...options, probes: { ...options.probes, reflection: { type: 'environment' } },
        });
        expect(env).toContain('u_envIntensity');
        expect(env).toContain('checker_albedo');
        expect(env).not.toMatch(/flat_shade|environment_sample|checker_sample/);
    });

    it('requests an HDR texture only for the renderer that uses it', () => {
        const scene: SceneDescription = { ...minimalScene, environment: { type: 'image', url: '/sky.hdr' } };
        const sky = oneShot({ ...options, id: 'sky', probes: { ...options.probes, reflection: { type: 'environment' } } });
        const flat = oneShot({ ...options, shading: 'flat' });
        const { renderers } = compiler.compileScene(scene, [sky, flat]);
        const skies = renderers.map(r => r.pipeline.passes.flatMap(p =>
            Object.values(p.inputs?.textures ?? {}).filter(name => name.startsWith('extern:env_'))));
        expect(skies).toEqual([['extern:env_map'], []]);
    });

    it('uses the live index only when the walk can reach glass', () => {
        const scene = sphere({ model: 'dielectric', ior: { param: 'glass.index', default: 1.5 } });
        const opaque = fragment(scene, { camera, shading: 'flat' });
        expect(opaque).not.toMatch(/glass_direction|ior_of|u_glass_index|scene_region_at/);
        const clear = fragment(scene, { ...options, shading: 'normal' });
        expect(clear).toContain('u_glass_index');
        expect(clear).toContain('glass_direction');
        expect(clear).not.toContain('surface_color');
        const stopped = fragment(scene, {
            ...options, shading: 'flat', interfaces: { dielectric: { ...options.interfaces!.dielectric!, maxCrossings: 0 } },
        });
        expect(stopped).not.toMatch(/glass_direction|ior_of|u_glass_index|scene_region_at|ray_spawn/);
    });

    it.each([attrTwin, meshInstanceTwin, meshQuadTwin, illustrationWitness.scene])('supports scene tables on $id', scene => {
        for (const shading of ['ink', 'normal']) {
            const strategy = oneShot({ ...options, shading });
            strategy.estimator.objectDispatch = 'table';
            const result = compiler.compile(scene, strategy);
            const source = result.shaders.get(result.id + '-main')!.fragment;
            glslangCheck(source, 'frag', result.id + '-' + shading + '-table');
            expect(source).not.toContain('rng_init');
        }
    });

    it('rejects unsupported combinations instead of falling back to path tracing', () => {
        const strategy = oneShot(options);
        const config = { ...strategy, estimator: { ...strategy.estimator, accumulation: { type: 'average' } } };
        expect(() => compiler.compile(minimalScene, config)).toThrow(/oneshot accumulation/);
        expect(() => compiler.compile(sphere({ model: 'dielectric', medium: { sigma_a: 0.1 } }), strategy)).toThrow(/Participating media/);
    });
});
