/**
 * Geographic searches: bounding box and route corridor.
 * @module
 */

import type { Port, PortWithDistance, PortFilters, ListOptions, DistanceUnit, BoundingBox } from '../types.js';
import {
    distanceToSegment, haversineDistance, inBoundingBox, toKm, toUnitVector, segmentCap, outsideSegmentCap, type LatLon
} from '../geo.js';
import {
    loadData, getData, getGeoData, copyPort, copyPorts, requireCoordinates, requireNumberInRange, requireArray,
    requirePlainObject, requireOptions, normalizeFilters, filterPredicate, normalizePage, paginate, sortPorts,
    requireUnit, roundDistance, describeType
} from '../internal.js';

/** Maximum number of waypoints accepted by {@link findPortsNearRoute}. */
export const MAX_ROUTE_WAYPOINTS = 500;

/** Options for {@link findPortsInBoundingBox}. */
export interface BoundingBoxOptions extends ListOptions {
    /** Only include ports matching these filters. */
    filters?: PortFilters;
}

/** A route waypoint: `{ lat, lon }` or a `[lat, lon]` tuple. */
export type Waypoint = { lat: number; lon: number } | [number, number];

/** Options for {@link findPortsNearRoute}. */
export interface RouteOptions {
    /** Unit for `maxDistance` and returned distances. Default `km`. */
    unit?: DistanceUnit;
    /** Only include ports matching these filters. */
    filters?: PortFilters;
    /**
     * `route` (default): order by position along the route.
     * `distance`: order by distance from the route.
     */
    sortBy?: 'route' | 'distance';
    /** Maximum number of results (positive integer). Default: no limit. */
    limit?: number;
}

/** A port found near a route. */
export interface PortNearRoute extends PortWithDistance {
    /** Index of the closest route segment (segment i joins waypoints i and i+1; 0 for a single waypoint) */
    segment_index: number;
    /** Distance along the route, from the first waypoint to the closest point, in the requested unit */
    route_position: number;
}

function requireBoundingBox(box: unknown): BoundingBox {
    const record = requirePlainObject(box, 'Bounding box');
    const south = requireNumberInRange(record.south, 'south', -90, 90);
    const north = requireNumberInRange(record.north, 'north', -90, 90);
    const west = requireNumberInRange(record.west, 'west', -180, 180);
    const east = requireNumberInRange(record.east, 'east', -180, 180);
    if (south > north) throw new RangeError(`south (${south}) must not exceed north (${north}).`);
    return { south, west, north, east };
}

/**
 * Finds ports inside a latitude/longitude bounding box (edges inclusive).
 * If `west` > `east`, the box crosses the antimeridian (e.g. west 170, east -170).
 *
 * @param box - `{ south, west, north, east }` in decimal degrees.
 * @param options - Filters, pagination and sorting. See {@link BoundingBoxOptions}.
 * @returns Matching ports (dataset order unless `sortBy` is given).
 * @throws If the box or options are invalid.
 *
 * @example
 * ```typescript
 * const ports = await findPortsInBoundingBox({ south: 51, west: 3, north: 54, east: 7 });
 * ```
 */
export async function findPortsInBoundingBox(box: BoundingBox, options: BoundingBoxOptions = {}): Promise<Port[]> {
    await loadData();
    const bounds = requireBoundingBox(box);
    const opts = requireOptions<BoundingBoxOptions>(options, 'bounding box options', ['filters', 'limit', 'offset', 'sortBy', 'order']);
    const matches = filterPredicate(normalizeFilters(opts.filters));
    const page = normalizePage(opts);

    const data = getData();
    const hits: Port[] = [];
    for (const entry of getGeoData()) {
        if (inBoundingBox(entry.lat, entry.lon, bounds) && matches(data[entry.index])) hits.push(data[entry.index]);
    }
    const sorted = opts.sortBy === undefined && opts.order === undefined ? hits : sortPorts(hits, opts);
    return copyPorts(paginate(sorted, page));
}

function normalizeWaypoint(waypoint: unknown, index: number): LatLon {
    if (Array.isArray(waypoint)) {
        if (waypoint.length !== 2) throw new TypeError(`Waypoint ${index} must be [lat, lon].`);
        return requireCoordinates(waypoint[0], waypoint[1]);
    }
    if (typeof waypoint === 'object' && waypoint !== null) {
        const { lat, lon } = waypoint as { lat: unknown; lon: unknown };
        return requireCoordinates(lat, lon);
    }
    throw new TypeError(`Waypoint ${index} must be { lat, lon } or [lat, lon]. Received ${describeType(waypoint)}.`);
}

/**
 * Finds ports within a distance of a route given as waypoints joined by great-circle segments.
 *
 * This is **geometric proximity only**: segments are straight great-circle lines that may cross
 * land. It is not navigable maritime routing.
 *
 * A single waypoint behaves like a radius search; repeated waypoints form zero-length segments.
 *
 * @param waypoints - 1 to {@link MAX_ROUTE_WAYPOINTS} points, as `{ lat, lon }` or `[lat, lon]`.
 * @param maxDistance - Maximum distance from the route, in `options.unit` (default km). Finite, >= 0.
 * @param options - See {@link RouteOptions}.
 * @returns Ports with `distance` from the route, `segment_index` and `route_position`.
 * @throws If the waypoints, distance, or options are invalid.
 *
 * @example
 * ```typescript
 * // Ports within 50 km of a Singapore → Colombo line
 * const ports = await findPortsNearRoute([[1.26, 103.84], [6.95, 79.84]], 50);
 * ```
 */
export async function findPortsNearRoute(
    waypoints: Waypoint[],
    maxDistance: number,
    options: RouteOptions = {}
): Promise<PortNearRoute[]> {
    await loadData();
    requireArray(waypoints, 'waypoints');
    if (waypoints.length === 0 || waypoints.length > MAX_ROUTE_WAYPOINTS) {
        throw new RangeError(`waypoints must contain between 1 and ${MAX_ROUTE_WAYPOINTS} points. Received ${waypoints.length}.`);
    }
    const points = waypoints.map(normalizeWaypoint);
    const opts = requireOptions<RouteOptions>(options, 'route options', ['unit', 'filters', 'sortBy', 'limit']);
    const unit = requireUnit(opts.unit);
    const maxKm = toKm(requireNumberInRange(maxDistance, 'maxDistance', 0, Number.MAX_VALUE), unit);
    const sortBy = opts.sortBy ?? 'route';
    if (sortBy !== 'route' && sortBy !== 'distance') {
        throw new Error(`sortBy must be 'route' or 'distance'. Received ${String(sortBy)}.`);
    }
    const { limit } = normalizePage({ limit: opts.limit });
    const matches = filterPredicate(normalizeFilters(opts.filters));

    // Segments as consecutive pairs; a single waypoint is a zero-length segment.
    const segments = points.length === 1 ? [[points[0], points[0]]] : points.slice(1).map((p, i) => [points[i], p]);
    const offsets: number[] = [0];
    for (let i = 0; i < segments.length - 1; i++) {
        const [a, b] = segments[i];
        offsets.push(offsets[i] + haversineDistance(a.lat, a.lon, b.lat, b.lon));
    }
    // Bounding caps let most port/segment pairs be rejected with one dot product.
    const caps = segments.map(([a, b]) => segmentCap(a, b));

    const data = getData();
    const hits: Array<{ port: Port; km: number; segment: number; along: number }> = [];
    for (const entry of getGeoData()) {
        const port = data[entry.index];
        const p = toUnitVector(entry.lat, entry.lon);
        let best = { km: Infinity, segment: 0, along: 0 };
        for (let i = 0; i < segments.length; i++) {
            // Skipped segments cannot be within maxKm, nor strictly closer than the best so far.
            if (outsideSegmentCap(p, caps[i], Math.min(maxKm, best.km))) continue;
            const { distance, along } = distanceToSegment(entry, segments[i][0], segments[i][1]);
            if (distance < best.km) best = { km: distance, segment: i, along: offsets[i] + along };
        }
        if (best.km <= maxKm && matches(port)) hits.push({ port, ...best });
    }

    hits.sort(sortBy === 'route'
        ? (a, b) => a.along - b.along || a.km - b.km || a.port.wpi_number - b.port.wpi_number
        : (a, b) => a.km - b.km || a.port.wpi_number - b.port.wpi_number);

    return hits.slice(0, limit === Infinity ? undefined : limit).map(hit => ({
        ...copyPort(hit.port),
        distance: roundDistance(hit.km, unit),
        segment_index: hit.segment,
        route_position: roundDistance(hit.along, unit)
    }));
}
