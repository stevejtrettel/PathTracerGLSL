// Scene construction only. A frame can place a local offset or orient a
// whole group. Only plain positions and transforms cross into the scene.
import type { AmbientSpaceDescription, SceneDescription, Vec3 } from '../compiler/types.js';
import { framePosition, principalPosition } from '../components/ambient/index.js';
import {
    embeddedPosition, frameFromTangents, point, type Point, type Tangent,
} from '../components/ambient/constructions/geodesic.js';
import { flattenGroups, transformFromFrame, type SceneNode } from './flatten.js';

// Operations on based values infer the metric from their operands.
export {
    distance, expMap, logMap, parallelTransport, shortestSegment, tangent, type Point, type Segment, type Tangent,
} from '../components/ambient/constructions/geodesic.js';

export class SceneGeometry {
    readonly type: AmbientSpaceDescription['type'];

    constructor(type: AmbientSpaceDescription['type']) {
        this.type = type;
    }

    point(position: Vec3): Point {
        return point(this.type, position);
    }

    /** Recover a location only. The principal radial path can differ from
     * the original path, especially at the antipode in S³. */
    position(p: Point): Vec3 {
        this.checkSpace(p);
        return principalPosition(p.space, p[embeddedPosition]);
    }

    /** Align local +Y with the first tangent. The second fixes +Z and roll. */
    frame(alongY: Tangent, towardZ: Tangent) {
        this.checkSpace(alongY.base);
        const frame = frameFromTangents(alongY, towardZ);
        return {
            position: (local: Vec3) => framePosition(frame, local),
            transform: () => transformFromFrame(frame),
        };
    }

    /** Resolve the hierarchy under the very same metric used to construct it. */
    layout(nodes: SceneNode[]): Pick<SceneDescription, 'ambientSpace' | 'objects'> {
        return { ambientSpace: { type: this.type }, objects: flattenGroups(nodes, this.type) };
    }

    private checkSpace(p: Point): void {
        if (p.space !== this.type) throw new Error(`Cannot use a ${p.space} point in a ${this.type} scene`);
    }
}
