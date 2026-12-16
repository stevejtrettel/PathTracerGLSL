import { describe, expect, it } from 'vitest';
import { beamCornell, cornellBoxIn, diskCornell, fogCornell, pointSourceCornell, tintedCornell } from '../../demos/cornellComparison.js';
import { Compiler } from '../../src/compiler/Compiler.js';

describe('shared Cornell box', () => {
    const reference = cornellBoxIn('euclidean');
    it.each(['point', 'spot'] as const)('shares the %s source and offers direct estimators in every room', kind => {
        const flat = pointSourceCornell('euclidean', kind);
        expect(flat.scene.lights[0].kind).toBe(kind);
        expect(flat.strategies.map(s => s.id)).toEqual(['mis', 'nee']);
        for (const type of ['hyperbolic', 'spherical'] as const) {
            const { scene, strategies } = pointSourceCornell(type, kind);
            expect(scene).toEqual({ ...flat.scene, id: scene.id, name: scene.name, ambientSpace: { type } });
            expect(strategies).toEqual(flat.strategies);
        }
    });
    it.each(['hyperbolic', 'euclidean', 'spherical'] as const)('changes only the lamp between the fog rooms in %s', type => {
        const fog = fogCornell(type);
        const beam = beamCornell(type);
        const flat = fogCornell('euclidean');
        expect(fog.scene).toEqual({ ...flat.scene, name: fog.scene.name, id: fog.scene.id, ambientSpace: { type } });
        expect(beam.scene).toEqual({ ...fog.scene, name: beam.scene.name, id: beam.scene.id, lights: beamCornell('euclidean').scene.lights });
        expect(beam.scene.lights[0].kind).toBe('softbeam');
        expect(beam.strategies).toEqual(flat.strategies);
        expect(fog.strategies).toEqual(flat.strategies);
    });
    it.each(['hyperbolic', 'euclidean', 'spherical'] as const)('changes only glass absorption in %s', type => {
        const clear = diskCornell(type);
        const { scene, strategies } = tintedCornell(type);
        const { medium, ...surface } = scene.materials.glass;
        expect(medium).toEqual({ sigma_a: [0.22, 1.75, 7.6] });
        expect({ ...scene, materials: { ...scene.materials, glass: surface } }).toEqual({
            ...clear.scene, id: scene.id, name: scene.name,
        });
        expect(strategies).toEqual(clear.strategies.filter(s => s.measurement.response !== 'illustration'));
    });
    it.each(['hyperbolic', 'spherical'] as const)('shares the disk light, room and camera in %s', type => {
        const flat = diskCornell('euclidean');
        const { scene, strategies } = diskCornell(type);
        expect(scene).toEqual({ ...flat.scene, id: scene.id, name: scene.name, ambientSpace: { type } });
        expect(scene.lights[0].kind).toBe('disk');
        expect(strategies).toEqual(flat.strategies);
    });
    it.each(['hyperbolic', 'spherical'] as const)('shares the scene and measurements in %s', type => {
        const { scene, strategies } = cornellBoxIn(type);
        expect(scene).toEqual({ ...reference.scene, id: scene.id, name: scene.name, ambientSpace: { type } });
        expect(strategies).toEqual(reference.strategies);
    });

    it('keeps the spherical camera level as it moves along z', () => {
        const { scene, strategies } = cornellBoxIn('spherical');
        const renderer = new Compiler().compile(scene, strategies[0]);
        const up = renderer.uniforms.find(u => u.uniform === 'u_cameraUp')!;
        for (const z of [0.55, 1.1, 1.5]) {
            const [x, y, w] = up.compute({ 'camera.position': [0, 0, z] }) as number[];
            // Left multiplication by the camera quaternion returns the world +y axis.
            expect(x * Math.cos(z) - y * Math.sin(z)).toBeCloseTo(0, 12);
            expect(x * Math.sin(z) + y * Math.cos(z)).toBeCloseTo(1, 12);
            expect(w).toBeCloseTo(0, 12);
        }
    });
});
