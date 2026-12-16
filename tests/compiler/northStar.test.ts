import { describe, it, expect } from 'vitest';
import { northStars } from '../../reference/north-star/index.js';
import { Compiler } from '../../src/compiler/Compiler.js';
import { parseGlsl } from '../../src/compiler/lower/parser.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { witnessSuite } from '../witnesses/index.js';

function uniforms(source: string) {
    return parseGlsl(source).items.flatMap(item =>
        item.kind === 'var' && item.qualifiers.includes('uniform')
            ? item.declarators.map(d => item.type + ' ' + d.name)
            : [],
    ).sort();
}

describe('hand-written North Star shaders', () => {
    for (const { scene, strategy, fragment } of northStars) {
        it(`${scene} / ${strategy} compiles and accepts the witness uniforms`, () => {
            const entry = witnessSuite[scene];
            const st = entry.strategies.filter(s => s.id === strategy);
            expect(st).toHaveLength(1);
            glslangCheck(fragment, 'frag', scene + ' target');
            const r = new Compiler().compile(entry.scene, st[0]);
            const main = r.shaders.get(r.id + '-main')!;
            expect(uniforms(fragment)).toEqual(uniforms(main.fragment));
        });
    }
});
