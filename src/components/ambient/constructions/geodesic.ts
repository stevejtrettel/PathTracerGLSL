// CPU construction values. Scene coordinates enter at point(); all subsequent
// operations use embedded points and orthonormal tangent coefficients.
import type { AmbientSpaceDescription, Vec3 } from '../../../compiler/types.js';
import type { IntrinsicFrame } from '../index.js';
import { boostPoint, hyperbolicPoint, hyperbolicRelative, hyperbolicTransport } from '../hyperbolic/hyperbolic.js';
import {
    sphericalPoint, sphericalRelativeEmbedded, sphericalTransportFromOrigin, type SphericalPoint,
} from '../spherical/spherical.js';
import { quatMultiply, quatNormalize } from '../../geometry/similarity.js';

type Space = AmbientSpaceDescription['type'];
// Internal key. The authoring module exposes points without a raw Vec3
// that could be mistaken for a Transform.position in H³.
export const embeddedPosition = Symbol('embedded position');
export type Point =
    | { readonly space: 'euclidean' | 'hyperbolic'; readonly [embeddedPosition]: Vec3 }
    | { readonly space: 'spherical'; readonly [embeddedPosition]: SphericalPoint };

export interface Tangent {
    readonly base: Point;
    readonly vector: Vec3;
}

// Unit sphere arithmetic can leave a few ulps of sin(π) or sin(2π).
// This is an angular threshold, independent of the renderer's ray epsilon.
const ANGULAR_EPS = 32 * Number.EPSILON;

function checked<T extends Vec3 | SphericalPoint>(v: T): T {
    if (!v.every(Number.isFinite) || !Number.isFinite(Math.hypot(...v))) {
        throw new RangeError('Expected finite coordinates and length');
    }
    return v;
}

function scaled(v: Vec3, s: number): Vec3 {
    return [v[0] * s, v[1] * s, v[2] * s];
}

function unit(v: Vec3): Vec3 {
    const r = Math.hypot(...v);
    if (!r) throw new RangeError('A zero vector has no direction');
    return [v[0] / r, v[1] / r, v[2] / r];
}

export function point(space: Space, coordinates: Vec3): Point {
    checked(coordinates);
    switch (space) {
        case 'euclidean': return { space, [embeddedPosition]: [...coordinates] };
        case 'hyperbolic': return { space, [embeddedPosition]: checked(hyperbolicPoint(coordinates)) };
        case 'spherical': return { space, [embeddedPosition]: checked(sphericalPoint(coordinates)) };
    }
}

export function tangent(base: Point, vector: Vec3): Tangent {
    return { base, vector: checked([...vector]) };
}

function sameBase(a: Point, b: Point): void {
    if (a.space !== b.space || !a[embeddedPosition].every((x, i) => x === b[embeddedPosition][i])) {
        throw new Error('Tangent base points differ. Transport to the same point first.');
    }
}

/** In the frame at p, the relative spatial part has length d, sinh(d)
 * or sin(d). Only the spherical case needs the sign of cos(d) as well. */
function separation(p: Point, q: Point): { delta: Vec3; length: number } {
    if (p.space === 'spherical' && q.space === 'spherical') {
        const delta = sphericalRelativeEmbedded(p[embeddedPosition], q[embeddedPosition]);
        const cos = p[embeddedPosition].reduce((sum, x, i) => sum + x * q[embeddedPosition][i], 0);
        const sin = Math.hypot(...delta);
        const length = sin <= ANGULAR_EPS ? (cos < 0 ? Math.PI : 0) : Math.atan2(sin, cos);
        return { delta, length };
    }
    if (p.space === 'hyperbolic' && q.space === 'hyperbolic') {
        const delta = checked(hyperbolicRelative(p[embeddedPosition], q[embeddedPosition]));
        return { delta, length: Math.asinh(Math.hypot(...delta)) };
    }
    if (p.space === 'euclidean' && q.space === 'euclidean') {
        const delta = checked(p[embeddedPosition].map((x, i) => q[embeddedPosition][i] - x) as Vec3);
        return { delta, length: Math.hypot(...delta) };
    }
    throw new Error('Cannot measure points in different spaces');
}

export function distance(p: Point, q: Point): number {
    return separation(p, q).length;
}

function principalArc(p: Point, q: Point) {
    const { delta, length } = separation(p, q);
    if (p.space === 'spherical' && length === Math.PI) {
        throw new RangeError('Antipodal points have no unique short arc. Supply an initial tangent.');
    }
    return { length, direction: length === 0 ? undefined : unit(delta) };
}

/** Principal logarithm. At the antipode the distance still exists. */
export function logMap(p: Point, q: Point): Tangent {
    const { length, direction } = principalArc(p, q);
    return tangent(p, direction ? scaled(direction, length) : [0, 0, 0]);
}

export function expMap({ base, vector }: Tangent): Point {
    if (vector.every(x => x === 0)) return base;
    const { space, [embeddedPosition]: position } = base;
    switch (space) {
        case 'euclidean': return { space, [embeddedPosition]: checked(position.map((x, i) => x + vector[i]) as Vec3) };
        case 'hyperbolic': return { space, [embeddedPosition]: checked(boostPoint(position, hyperbolicPoint(vector))) };
        case 'spherical': return { space, [embeddedPosition]: checked(quatNormalize(quatMultiply(position, sphericalPoint(vector)))) };
    }
}

/** Use the actual displacement, even when a shorter geodesic has the
 * same endpoint. Left translation in S³ preserves tangent coefficients. */
export function parallelTransport(v: Tangent, displacement: Tangent): Tangent {
    sameBase(v.base, displacement.base);
    return transportTo(v, displacement.vector, expMap(displacement));
}

function transportTo(v: Tangent, step: Vec3, end: Point): Tangent {
    if (end.space === 'spherical') {
        return tangent(end, sphericalTransportFromOrigin(step, v.vector));
    }
    if (end.space === 'hyperbolic' && v.base.space === 'hyperbolic') {
        return tangent(end, hyperbolicTransport(v.vector, v.base[embeddedPosition], end[embeddedPosition]));
    }
    return tangent(end, v.vector);
}

/** A shortest directed segment. at(s) returns its point and unit forward
 * tangent. Both sampling and transport take arc length in scene units. */
export interface Segment {
    readonly length: number;
    at(s: number): Tangent;
    transport(v: Tangent, s?: number): Tangent;
}

export function shortestSegment(start: Point, end: Point): Segment {
    const { length, direction } = principalArc(start, end);
    if (!direction) throw new RangeError('A directed segment needs distinct endpoints');
    const forward = tangent(start, direction);
    function transport(v: Tangent, s = length): Tangent {
        sameBase(start, v.base);
        if (!(s >= 0 && s <= length)) throw new RangeError('Arc length outside the segment');
        if (s === 0) return tangent(start, v.vector);
        const step = scaled(forward.vector, s);
        // Keep the supplied endpoint exact so consecutive edges share a base.
        const target = s === length ? end : expMap(tangent(start, step));
        return transportTo(v, step, target);
    }
    return { length, at: (s: number) => transport(forward, s), transport };
}

function cross([a, b, c]: Vec3, [x, y, z]: Vec3): Vec3 {
    return [b*z - c*y, c*x - a*z, a*y - b*x];
}

/** Local +Y follows the first tangent. The projection of the second
 * fixes +Z and therefore roll. An explicit bad reference never falls back. */
export function frameFromTangents(alongY: Tangent, towardZ: Tangent): IntrinsicFrame {
    const { base } = alongY;
    sameBase(base, towardZ.base);
    const y = unit(alongY.vector);
    const transverse = cross(y, unit(towardZ.vector));
    if (Math.hypot(...transverse) <= ANGULAR_EPS) {
        throw new RangeError('Choose a transverse reference that is not parallel to the axis');
    }
    const x = unit(transverse);
    return { ambient: base.space, origin: [...base[embeddedPosition]], axes: [x, y, cross(x, y)] };
}
