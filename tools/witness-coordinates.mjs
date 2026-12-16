// Run with a Vite dev server. A one-shot pinhole has an exact center ray on
// odd rasters. Check linear values before display mapping in all three spaces.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
    const page = await browser.newPage();
    await page.goto(new URL('/src/app/App.ts', process.argv[2] ?? 'http://localhost:3000').href);
    for (const type of ['euclidean', 'hyperbolic', 'spherical']) {
        const checks = await page.evaluate(async type => {
            const { App } = await import('/src/app/App.ts');
            const { oneShot, pathTrace } = await import('/src/authoring/strategy.ts');
            const camera = { type: 'pinhole', position: [0, 0, 0.9], target: [0, 0, 0], fov: 0.9 };
            const inspect = view => oneShot({ camera: view, shading: 'chart', background: [0, 0, 0],
                shaders: { chart: 'vec3 chart_shade(Hit h, Direction v) { return vec3(h.uv, 0.5); }' } });
            const chart = inspect(camera);
            const paint = { model: 'lambert', albedo: 0.6 };
            const flat = oneShot({ camera, shading: 'flat' });
            const checks = [];
            async function check(name, object, expected, material = paint, strategy = chart) {
                const app = new App(document.createElement('canvas'));
                const scene = { id: 'chart', ambientSpace: { type }, objects: [{ ...object, material: 'm' }],
                    materials: { m: material }, lights: [] };
                try {
                    await app.initialize({ scene, strategies: [strategy] });
                    app.resize(17, 17);
                    await app.renderProduction(1);
                    const pixels = app.readExport(app.getPictures()[0]);
                    const start = 4 * (8 * 17 + 8);
                    checks.push({ name, expected, actual: Array.from(pixels.slice(start, start + 3)) });
                } finally {
                    app.dispose();
                }
            }
            const sphere = { type: 'sphere', parameters: { radius: 0.25 } };
            const spin = angle => ({ rotation: { axis: [0, 1, 0], angle } });
            await check('identity', sphere, [0.75, 0.5, 0.5]);
            for (const angle of [Math.PI / 4, { param: 'spin', default: Math.PI / 4 }]) {
                await check('Y rotation ' + typeof angle, { ...sphere, transform: spin(angle) }, [0.875, 0.5, 0.5]);
            }
            await check('disk center', { type: 'disk', parameters: { normal: [0, 0, 1], radius: 0.2 } }, [0, 0.5, 0.5]);
            for (const [shape, parameters, uv] of [
                ['box', { halfSize: [0.2, 0.1, 0.15] }, [0, 0]],
                ['roundedBox', { halfSize: [0.2, 0.1, 0.15], radius: 0.03 }, [0, 0]],
                ['tube', { radius: 0.2 }, [0.75, 0]],
                ['capsule', { radius: 0.2, halfHeight: 0.12 }, [0.75, 0]],
                ['cylinder', { radius: 0.2, halfHeight: 0.12 }, [0.75, 0]],
                ['shell', { radius: 0.2, halfWidth: 0.02 }, [0.75, 0.5]],
                ['prism', { sides: 4, inradius: 0.15, halfHeight: 0.1 }, [0, 0]],
            ]) {
                await check(shape, { type: shape, parameters }, [...uv, 0.5]);
            }
            const tilt = { rotation: { axis: [1, 0, 0], angle: -Math.PI / 2 } };
            await check('slab', { type: 'slab', parameters: { halfWidth: 0.12 }, transform: tilt }, [0, 0, 0.5]);
            await check('pyramid base', { type: 'pyramid', parameters: { inradius: 0.12, halfHeight: 0.18 },
                transform: tilt }, [0, 0, 0.5]);
            await check('torus outer equator', { type: 'torus', parameters: { ringRadius: 0.2, tubeRadius: 0.05 } },
                [0.75, 0.5, 0.5]);
            await check('north pole', sphere, [0.5, 0, 0.5], paint, inspect({ ...camera, position: [0, 0.9, 0] }));
            // A radial target on the 45-degree generator has the same length
            // in each model. Aim at it from strictly outside the solid.
            for (const shape of ['cone', 'wedge']) {
                const cone = shape === 'cone';
                const target = cone ? [0, 0.17, 0.17] : [0.17, 0.17, 0];
                const position = cone ? [0, 0.1, 0.7] : [0.7, 0.1, 0];
                const r = Math.hypot(...target);
                await check(shape, { type: shape, parameters: { halfAngle: Math.PI / 4 } },
                    cone ? [0.75, r, 0.5] : [r, 0, 0.5], paint, inspect({ ...camera, position, target }));
            }
            const offsets = { kind: 'glsl', source: 'vec3(0.5 + p.x, length(p), worldP.z)' };
            // Rotation takes +X to +Z. The doubled radius is 0.5, the center is 0.1 away.
            const pose = { position: [0, 0, 0.1], ...spin(-Math.PI / 2), scale: 2 };
            for (const backend of ['analytic', 'sdf']) {
                await check(backend, { ...sphere, backend, transform: pose }, [1, 0.5, 0.6],
                    { model: 'lambert', albedo: offsets }, flat);
            }
            // An emitter goes through the separate hit-emission lookup. Use a
            // narrow field of view so stochastic pixel jitter stays below tolerance.
            await check('emission', { ...sphere, transform: pose }, [1, 0.5, 0.6],
                { model: 'emitter', emission: offsets },
                pathTrace({ camera: { ...camera, fov: 0.001 }, estimator: { directLighting: 'none' } }));
            const mesh = { kind: 'mesh', positions: new Float32Array([-.3,-.3,0, .3,-.3,0, 0,.3,0]), indices: new Uint32Array([0,1,2]) };
            await check('mesh local', { ...mesh, transform: { position: [0, 0, 0.1], scale: 1.25 } },
                [0.5, 0, 0.1], { model: 'lambert', albedo: offsets }, flat);
            await check('absent UVs', mesh, [0, 0, 0.5]);
            await check('authored UVs', { ...mesh, uvs: new Float32Array([0,0, 1,0, .5,1]) }, [0.5, 0.5, 0.5]);
            // Translation tangent to a plane changes its UV origin, even though
            // the Euclidean intersection equation stays exactly the same.
            for (const shape of ['plane', 'halfspace']) {
                await check(shape, { type: shape, parameters: { normal: [0, 0, 1] },
                    transform: { position: [0, -0.15, 0] } }, [0, 0.15, 0.5]);
            }
            return checks;
        }, type);
        for (const { name, actual, expected } of checks) {
            assert(expected.every((v, i) => Math.abs(v - actual[i]) < 0.001),
                `${type} ${name}: got [${actual}], expected [${expected}]`);
        }
        console.log(type, checks.length, 'coordinate checks passed');
    }
} finally {
    await browser.close();
}
