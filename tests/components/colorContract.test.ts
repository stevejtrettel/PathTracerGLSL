import { describe, expect, it } from 'vitest';
import { COLOR_MODELS } from '../../src/components/color/index.js';
import spectrumGLSL from '../../src/components/color/spectrum.glsl?raw';
import { SENSORS } from '../../src/components/sensor/index.js';
import { Compiler } from '../../src/compiler/Compiler.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';
import { glslangCheck } from '../helpers/glslangCheck.js';

describe('colour representation and film boundary', () => {
    it.each([2, 3, 4])('spectrum operations compile with %i channels', (n) => {
        // An isolated canary: core transport operations must not assume RGB swizzles.
        // This checks GLSL types; `npm run witness:color` checks numerical behavior.
        glslangCheck(`#version 300 es
precision highp float;
#define Spectrum vec${n}
#define SPECTRUM_N ${n}
${spectrumGLSL}
out vec4 result;
void main() {
    Spectrum s = Spectrum(0.5);
    result = vec4(spectrum_average(s), spectrum_max(s),
                  float(spectrum_is_black(s)), float(spectrum_sample_channel(0.75)));
}`, 'frag', `${n}-channel spectrum`);
    });

    it('RGB sampling and film conversion need no RNG or transport library', () => {
        const rgb = COLOR_MODELS.rgb;
        glslangCheck(`#version 300 es
precision highp float;
#define Direction vec3
${rgb.typesGLSL}
${spectrumGLSL}
${SENSORS.ideal.glsl}
${rgb.glsl}
out vec4 result;
void main() {
    result = vec4(color_to_pixel(vec2(0.0), vec3(0.0, 0.0, 1.0),
                                Spectrum(-0.2, 1.3, 0.5), wavelengths_sample()), 1.0);
}`, 'frag', 'RGB film boundary');
    });

    it.each([
        ['average', { type: 'average' }],
        ['average + variance', { type: 'average', variance: true }],
        ['oneshot', { type: 'oneshot' }],
    ] as const)('%s specializes the pinhole film boundary', (type, accumulation) => {
        for (const color of ['rgb', 'spectral'] as const) {
            const renderer = new Compiler().compile(minimalScene, {
                ...minimalStrategy,
                measurement: { ...minimalStrategy.measurement, color },
                estimator: { ...minimalStrategy.estimator, accumulation },
            });
            const shader = renderer.shaders.get(`${renderer.id}-main`)!.fragment;
            const main = shader.slice(shader.lastIndexOf('void main()'));
            // Only pixel jitter consumes a 2D draw. A pinhole has no lens disk.
            expect(main.match(/random2\(\)/g)).toHaveLength(1);
            if (color === 'rgb') {
                expect(shader).not.toContain('wavelengths_sample(');
                expect(main).toContain('vec3 color = L;');
            } else {
                expect(main).toContain('WavelengthSample camera_sample = wavelengths_sample();');
                expect(main).toContain('camera_generateRay(film, camera_sample.wl)');
                expect(main).toContain('color_to_pixel(L, camera_sample)');
            }
            expect(shader).toContain('#define Spectrum');
            expect(shader.indexOf('#define Spectrum')).toBeLessThan(shader.indexOf('struct LightSample'));
            glslangCheck(shader, 'frag', `${type} ${color} film boundary`);
        }
    });
});
