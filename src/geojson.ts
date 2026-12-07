/**
 * @module seaport-data-js/geojson
 *
 * GeoJSON (RFC 7946) conversion helpers for map libraries (Leaflet, MapLibre, Mapbox, deck.gl, ...).
 * A separate entry point so it never adds weight to the core bundle, and dependency-free: it works
 * on any port objects returned by the core API, including results with a `distance` field.
 *
 * @example
 * ```typescript
 * import { findPorts } from 'seaport-data-js';
 * import { portsToGeoJSON } from 'seaport-data-js/geojson';
 *
 * const collection = portsToGeoJSON(await findPorts({ country_code: 'NL' }), {
 *     properties: ['name', 'locode', 'harbor_size']
 * });
 * map.addSource('ports', { type: 'geojson', data: collection });
 * ```
 */

import type { Port } from './types.js';

/** A GeoJSON Point feature for one port. `id` is the WPI number. */
export interface PortFeature<P = Record<string, unknown>> {
    type: 'Feature';
    id: number;
    geometry: { type: 'Point'; coordinates: [number, number] };
    properties: P;
}

/** A GeoJSON FeatureCollection of ports. */
export interface PortFeatureCollection<P = Record<string, unknown>> {
    type: 'FeatureCollection';
    features: Array<PortFeature<P>>;
}

/** Options for {@link portToFeature} and {@link portsToGeoJSON}. */
export interface GeoJSONOptions {
    /**
     * Port fields to copy into `properties`. Default: every field except latitude/longitude
     * (which are already in `geometry`). Extra fields such as `distance` are included by default.
     */
    properties?: readonly string[];
}

function pick(port: Record<string, unknown>, properties: readonly string[] | undefined): Record<string, unknown> {
    if (properties) {
        const picked: Record<string, unknown> = {};
        for (const key of properties) {
            if (Object.prototype.hasOwnProperty.call(port, key)) picked[key] = port[key];
        }
        return picked;
    }
    const { latitude: _lat, longitude: _lon, ...rest } = port;
    return rest;
}

/**
 * Converts one port to a GeoJSON Point feature (`[longitude, latitude]` order, per RFC 7946).
 *
 * @throws If the port has no finite latitude/longitude.
 */
export function portToFeature<T extends Port>(port: T, options: GeoJSONOptions = {}): PortFeature {
    const { latitude, longitude, wpi_number } = port;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        throw new TypeError(`Port ${String(wpi_number)} has no valid coordinates.`);
    }
    if (options.properties !== undefined && !Array.isArray(options.properties)) {
        throw new TypeError('options.properties must be an array of field names.');
    }
    return {
        type: 'Feature',
        id: wpi_number,
        geometry: { type: 'Point', coordinates: [longitude, latitude] },
        properties: pick(port as unknown as Record<string, unknown>, options.properties)
    };
}

/**
 * Converts ports to a GeoJSON FeatureCollection, preserving order.
 *
 * @throws If `ports` is not an array, or a port has no valid coordinates.
 */
export function portsToGeoJSON<T extends Port>(ports: readonly T[], options: GeoJSONOptions = {}): PortFeatureCollection {
    if (!Array.isArray(ports)) throw new TypeError('ports must be an array.');
    return { type: 'FeatureCollection', features: ports.map(port => portToFeature(port, options)) };
}
