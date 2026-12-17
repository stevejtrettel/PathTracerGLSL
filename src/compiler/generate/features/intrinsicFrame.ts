import { AMBIENT_SPACES } from '../../../components/ambient/index.js';
import { formatMat3, formatVec3, formatVec4 } from '../../../components/glsl-format.js';
import type { PlannedFrame } from '../../plan/types.js';

/** Single decoder for the primitive and chart-mesh paths. Fixed size is
 * already folded into the local recipe or chart map. */
export function frameExpressions({ ambient, origin, axes, live, liveScale }: PlannedFrame): {
    center: string; basis: string; scale?: string;
} {
    if (!live) return {
        center: origin.length === 4 ? formatVec4(origin) : formatVec3(origin),
        basis: formatMat3(axes.flat()),
    };
    return AMBIENT_SPACES[ambient].liveFrame!.decode(live.uniformQ, live.uniformTS, Boolean(liveScale));
}
