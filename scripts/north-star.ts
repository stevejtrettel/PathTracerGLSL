// Compare the same linear RGB paths before display. No app, server or scene-specific
// uniform constants here. The compiled bindings supply both sides of each experiment.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { northStars } from '../reference/north-star/index.js';
import { Compiler } from '../src/compiler/Compiler.js';
import { witnessSuite } from '../tests/witnesses/index.js';

const { values: { dump, baseline, bench, hardware, spp } } = parseArgs({ options: {
    dump: { type: 'string' }, baseline: { type: 'string' },
    bench: { type: 'boolean' }, hardware: { type: 'boolean' }, spp: { type: 'string' },
} });
const [width, height] = bench ? [640, 480] : [96, 72];
const samples = Number(spp ?? (bench ? 32 : 16));
if (!Number.isSafeInteger(samples) || samples < 1) throw Error('--spp needs a positive integer');
if (dump) mkdirSync(dump, { recursive: true });
if (dump && baseline && realpathSync(dump) === realpathSync(baseline)) {
    throw Error('--dump must be separate from --baseline');
}
const lines = (s: string) => s.trimEnd().split('\n').length;

const gpuArgs = process.platform === 'darwin' ? ['--enable-gpu', '--use-angle=metal'] : ['--enable-gpu'];
const browser = await chromium.launch({
    args: hardware || bench ? gpuArgs : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
    for (const { scene, strategy, fragment } of northStars) {
        const entry = witnessSuite[scene];
        const st = entry.strategies.find(s => s.id === strategy);
        if (!st) throw Error(`Missing witness strategy ${scene}/${strategy}`);
        const r = new Compiler().compile(entry.scene, st);
        const main = r.shaders.get(r.id + '-main')!;
        const params = {
            ...Object.fromEntries(Object.entries(r.parameters ?? {}).map(([k, v]) => [k, v.default])),
            ...entry.initialParameters, 'engine.imageSize': [width, height], 'engine.resolution': [width, height],
            'engine.pixelOffset': [0, 0], 'engine.resetSalt': 1701, 'engine.sampleCount': 0,
        };
        const bindings = r.uniforms.map(u => ({ name: u.uniform, type: u.type, value: u.compute(params) }));
        const sources = [main.fragment, fragment];
        if (baseline) sources.push(readFileSync(join(baseline, scene + '.compiled.frag'), 'utf8'));
        if (dump) {
            writeFileSync(join(dump, scene + '.compiled.frag'), main.fragment);
            writeFileSync(join(dump, scene + '.target.frag'), fragment);
        }
        console.log(`${scene} / ${strategy} · ${width}×${height} × ${samples} spp · ${lines(main.fragment)} generated / ${lines(fragment)} target lines`);
        const page = await browser.newPage();
        const stats = await page.evaluate(({ vertex, sources, bindings, width, height, samples, bench }) => {
            const gl = document.createElement('canvas').getContext('webgl2')!;
            if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw Error('Requires WebGL2 with float buffers');
            const debug = gl.getExtension('WEBGL_debug_renderer_info');
            const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : 'unknown renderer';
            function compile(type: number, src: string) {
                const s = gl.createShader(type)!;
                gl.shaderSource(s, src);
                gl.compileShader(s);
                if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)!);
                return s;
            }
            const vs = compile(gl.VERTEX_SHADER, vertex);
            const programs = sources.map(source => {
                const p = gl.createProgram()!;
                gl.attachShader(p, vs);
                gl.attachShader(p, compile(gl.FRAGMENT_SHADER, source));
                gl.linkProgram(p);
                if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)!);
                gl.useProgram(p);
                for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); ++i) {
                    const { name } = gl.getActiveUniform(p, i)!;
                    const loc = gl.getUniformLocation(p, name)!;
                    if (name === 'u_previous') { gl.uniform1i(loc, 0); continue; }
                    const b = bindings.find(u => u.name === name);
                    if (!b || b.value == null) throw Error('Missing uniform ' + name);
                    if (b.type === 'int') gl.uniform1i(loc, b.value as number);
                    else if (b.type === 'float') gl.uniform1f(loc, b.value as number);
                    else if (b.type === 'vec2') gl.uniform2fv(loc, b.value as number[]);
                    else if (b.type === 'vec3') gl.uniform3fv(loc, b.value as number[]);
                    else throw Error('Unexpected uniform ' + name);
                }
                return { p, count: gl.getUniformLocation(p, 'u_sampleCount')! };
            });
            const buffers = [0, 1].map(() => {
                const tex = gl.createTexture(), fb = gl.createFramebuffer();
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
                gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
                if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Incomplete framebuffer');
                return { tex, fb };
            });
            gl.viewport(0, 0, width, height);
            const fence = new Float32Array(4);
            function draw(index: number) {
                const { p, count } = programs[index];
                gl.useProgram(p);
                for (let i = 0; i < samples; i++) {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, buffers[i % 2].fb);
                    gl.bindTexture(gl.TEXTURE_2D, buffers[1 - i % 2].tex);
                    gl.uniform1i(count, i);
                    gl.drawArrays(gl.TRIANGLES, 0, 3);
                }
                gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, fence);
                if (gl.getError() !== gl.NO_ERROR) throw Error('Draw failed for program ' + index);
            }
            const pictures = programs.map((_, i) => {
                draw(i);
                const pixels = new Float32Array(width * height * 4);
                gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
                if (gl.getError() !== gl.NO_ERROR) throw Error('Readback failed');
                return pixels;
            });
            const errors = pictures.slice(1).map(other => {
                let energy = 0, delta = 0, max = 0, different = 0;
                for (let i = 0; i < other.length; i++) {
                    if (i % 4 === 3) continue;
                    const x = pictures[0][i], diff = x - other[i];
                    if (!Number.isFinite(diff)) throw Error('Non-finite radiance');
                    energy += x * x;
                    delta += diff * diff;
                    max = Math.max(max, Math.abs(diff));
                    if (diff !== 0) different++;
                }
                if (energy === 0) throw Error('Unexpected black frame');
                return { different, max, relativeRms: Math.sqrt(delta / energy) };
            });
            // After warm-up, balance each program's position across six trials.
            // draw() includes a one-pixel completion fence.
            const ms = programs.map(() => [] as number[]);
            const orders = programs.length === 2
                ? [[0, 1], [1, 0], [0, 1], [1, 0], [0, 1], [1, 0]]
                : [[0, 1, 2], [2, 1, 0], [1, 2, 0], [0, 2, 1], [2, 0, 1], [1, 0, 2]];
            if (bench) for (const order of orders) {
                for (const i of order) {
                    const start = performance.now();
                    draw(i);
                    ms[i].push((performance.now() - start) / samples);
                }
            }
            return { errors, renderer, ms };
        }, { vertex: main.vertex, sources, bindings, width, height, samples, bench });
        await page.close();
        console.log(' ', stats.renderer);
        console.log('  vs target', stats.errors[0]);
        if (baseline) console.log('  vs baseline', stats.errors[1]);
        if (bench) stats.ms.forEach((values, i) => {
            const sorted = [...values].sort((a, b) => a - b);
            const median = (sorted[2] + sorted[3]) / 2;
            const label = ['compiled', 'target', 'baseline'][i];
            console.log(`  ${label} median ${median.toFixed(3)} ms/sample   [${values.map(x => x.toFixed(3)).join(', ')}]`);
        });
        if (stats.errors[0].relativeRms > 0.001 || (baseline && stats.errors[1].different > 0)) process.exitCode = 1;
    }
} finally {
    await browser.close();
}
