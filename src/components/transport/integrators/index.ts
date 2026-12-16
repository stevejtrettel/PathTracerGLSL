// The measurement chooses the walk. Both integrators use the same scene queries.
import { contributeTransport } from './pt/pt.js';
import { contributeOneShot } from './oneShot/oneShot.js';

export const INTEGRATORS = {
    pt: contributeTransport,
    oneShot: contributeOneShot,
};
