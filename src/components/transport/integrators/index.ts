// The measurement chooses the walk. Integrators declare which optional compiler features
// they consume so features/index.ts stays registry-driven rather than branching on mode names.

import type { ProgramDescription } from '../../../compiler/plan/types.js';
import type { FeatureContribution } from '../../../compiler/generate/features/types.js';
import { contributeTransport } from './pt/pt.js';
import { contributeOneShot } from './oneShot/oneShot.js';

export interface IntegratorDescriptor {
    id: string;
    contribute(program: ProgramDescription): FeatureContribution;
    usesLighting: boolean;
    usesPixelRng: boolean;
    usesAovs: boolean;
    usesEnvironment(program: ProgramDescription): boolean;
}

export const INTEGRATORS: Record<'pt' | 'oneShot', IntegratorDescriptor> = {
    pt: {
        id: 'pt',
        contribute: contributeTransport,
        usesLighting: true,
        usesPixelRng: true,
        usesAovs: true,
        usesEnvironment: () => true,
    },
    oneShot: {
        id: 'oneShot',
        contribute: contributeOneShot,
        usesLighting: false,
        usesPixelRng: false,
        usesAovs: false,
        usesEnvironment: (program) => program.illustration?.reflection?.type === 'environment',
    },
};

export function selectIntegrator(program: ProgramDescription): IntegratorDescriptor {
    return program.illustration ? INTEGRATORS.oneShot : INTEGRATORS.pt;
}
