/**
 * Internal spherical-geometry helpers. All angles in degrees at the boundary, distances in km.
 * @module
 * @private
 */

/** Distance unit accepted by distance-returning functions. */
export type DistanceUnit = 'km' | 'nm' | 'mi';

export const DISTANCE_UNITS: readonly DistanceUnit[] = ['km', 'nm', 'mi'];

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;

/** Kilometres per unit. */
const KM_PER_UNIT: Record<DistanceUnit, number> = {
    km: 1,
    nm: 1.852,
    mi: 1.609344
};

export function toRad(deg: number): number {
    return deg * DEG_TO_RAD;
}

/** Converts kilometres to the given unit. */
export function fromKm(km: number, unit: DistanceUnit): number {
    return km / KM_PER_UNIT[unit];
}

/** Converts a distance in the given unit to kilometres. */
export function toKm(value: number, unit: DistanceUnit): number {
    return value * KM_PER_UNIT[unit];
}

/** Haversine great-circle distance in kilometres. */
export function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    return EARTH_RADIUS_KM * angularDistance(lat1, lon1, lat2, lon2);
}

/** Central angle between two points, in radians. */
function angularDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/** Initial great-circle bearing from point 1 to point 2, in radians. */
function initialBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const φ1 = toRad(lat1);
    const φ2 = toRad(lat2);
    const Δλ = toRad(lon2 - lon1);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return Math.atan2(y, x);
}

export interface LatLon {
    lat: number;
    lon: number;
}

/**
 * Shortest distance (km) from point P to the great-circle segment A→B, and how far along the
 * segment (km from A) the closest point lies. Zero-length segments degrade to point distance.
 */
export function distanceToSegment(p: LatLon, a: LatLon, b: LatLon): { distance: number; along: number } {
    const d12 = angularDistance(a.lat, a.lon, b.lat, b.lon);
    const d13 = angularDistance(a.lat, a.lon, p.lat, p.lon);
    if (d12 === 0) {
        return { distance: d13 * EARTH_RADIUS_KM, along: 0 };
    }

    const θ12 = initialBearing(a.lat, a.lon, b.lat, b.lon);
    const θ13 = initialBearing(a.lat, a.lon, p.lat, p.lon);
    const Δθ = θ13 - θ12;

    // The projection falls outside the segment: the nearest point is whichever endpoint is closer.
    // (Checking only A is wrong when P is just past B "the other way round" the sphere.)
    const nearestEndpoint = () => {
        const d23 = angularDistance(b.lat, b.lon, p.lat, p.lon);
        return d13 <= d23
            ? { distance: d13 * EARTH_RADIUS_KM, along: 0 }
            : { distance: d23 * EARTH_RADIUS_KM, along: d12 * EARTH_RADIUS_KM };
    };

    if (Math.cos(Δθ) < 0) {
        return nearestEndpoint();
    }

    const crossTrack = Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(Δθ))));
    const cosCross = Math.cos(crossTrack);
    const alongTrack = cosCross === 0 ? 0 : Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / cosCross)));

    if (alongTrack > d12) {
        return nearestEndpoint();
    }
    return { distance: Math.abs(crossTrack) * EARTH_RADIUS_KM, along: alongTrack * EARTH_RADIUS_KM };
}

/** A point on the unit sphere. */
export type Vec3 = readonly [number, number, number];

/** Converts latitude/longitude (degrees) to a unit vector. */
export function toUnitVector(lat: number, lon: number): Vec3 {
    const φ = toRad(lat);
    const λ = toRad(lon);
    const c = Math.cos(φ);
    return [c * Math.cos(λ), c * Math.sin(λ), Math.sin(φ)];
}

/**
 * A cheap bounding cap for the great-circle segment A→B: every point of the segment lies within
 * `halfAngle` radians of `center`. Antipodal endpoints get `halfAngle` π (no useful bound).
 */
export interface SegmentCap {
    center: Vec3;
    halfAngle: number;
}

export function segmentCap(a: LatLon, b: LatLon): SegmentCap {
    const va = toUnitVector(a.lat, a.lon);
    const vb = toUnitVector(b.lat, b.lon);
    const sum: Vec3 = [va[0] + vb[0], va[1] + vb[1], va[2] + vb[2]];
    const norm = Math.hypot(sum[0], sum[1], sum[2]);
    if (norm < 1e-9) return { center: va, halfAngle: Math.PI };
    return {
        center: [sum[0] / norm, sum[1] / norm, sum[2] / norm],
        halfAngle: angularDistance(a.lat, a.lon, b.lat, b.lon) / 2
    };
}

/**
 * Whether point `p` (unit vector) is certainly farther than `maxKm` from every point of the
 * segment bounded by `cap`. Never returns true for a point that could be within `maxKm`.
 */
export function outsideSegmentCap(p: Vec3, cap: SegmentCap, maxKm: number): boolean {
    // Small slack keeps floating-point error from pruning a borderline segment.
    const limit = maxKm / EARTH_RADIUS_KM + cap.halfAngle + 1e-9;
    if (limit >= Math.PI) return false;
    return p[0] * cap.center[0] + p[1] * cap.center[1] + p[2] * cap.center[2] < Math.cos(limit);
}

export interface BoundingBox {
    /** Southern latitude edge, in [-90, 90] */
    south: number;
    /** Western longitude edge, in [-180, 180] */
    west: number;
    /** Northern latitude edge, in [-90, 90], >= south */
    north: number;
    /** Eastern longitude edge, in [-180, 180]. If less than `west`, the box crosses the antimeridian. */
    east: number;
}

/** Whether a point lies inside a bounding box (edges inclusive; antimeridian-aware). */
export function inBoundingBox(lat: number, lon: number, box: BoundingBox): boolean {
    if (lat < box.south || lat > box.north) return false;
    return box.west <= box.east
        ? lon >= box.west && lon <= box.east
        : lon >= box.west || lon <= box.east;
}
