/**
 * Port comparison and alternative-port search.
 * @module
 */

import type { Port, PortFilters, LocodeLookupResult, DistanceUnit } from '../types.js';
import { haversineDistance, toKm } from '../geo.js';
import {
    loadData, getGeoData, getData, copyPort, requireArray, requireOptions, normalizeFilters, filterPredicate,
    requireNumberInRange, requireUnit, roundDistance, resolveIdentifier, requireInteger
} from '../internal.js';

/** Fields compared by {@link comparePorts}, grouped by category. */
export const COMPARISON_FIELDS = {
    location: ['country_code', 'region', 'water_body', 'latitude', 'longitude', 'timezone'],
    vessel_dimensions: ['max_vessel_length_m', 'max_vessel_beam_m', 'max_vessel_draft_m'],
    depths: ['channel_depth_m', 'anchorage_depth_m', 'cargo_pier_depth_m', 'oil_terminal_depth_m', 'lng_terminal_depth_m', 'tidal_range_m'],
    harbor: ['harbor_size', 'harbor_type', 'harbor_use', 'shelter_afforded', 'entrance_width_m', 'turning_area', 'good_holding_ground'],
    facilities: [
        'facility_wharves', 'facility_anchorage', 'facility_container', 'facility_ro_ro', 'facility_solid_bulk',
        'facility_liquid_bulk', 'facility_breakbulk', 'facility_oil_terminal', 'facility_lng_terminal',
        'crane_container', 'crane_fixed', 'crane_mobile', 'crane_floating', 'lift_over_100_tons'
    ],
    services: [
        'pilotage_compulsory', 'pilotage_available', 'tugs_assistance', 'tugs_salvage', 'service_longshoremen',
        'service_electricity', 'supply_fuel_oil', 'supply_diesel_oil', 'supply_potable_water', 'supply_provisions',
        'medical_facilities', 'garbage_disposal'
    ],
    repairs: ['repairs', 'dry_dock', 'railway', 'service_electrical_repair', 'service_diving']
} as const satisfies Record<string, readonly (keyof Port)[]>;

/** A comparison category. */
export type ComparisonCategory = keyof typeof COMPARISON_FIELDS;

/** One compared field. */
export interface FieldComparison {
    field: keyof Port;
    category: ComparisonCategory;
    /** One value per resolved port, in the same order as {@link PortComparison.ports} */
    values: Array<Port[keyof Port]>;
    /** Whether the values are not all identical (null counts as a distinct value) */
    differs: boolean;
}

/** Result of {@link comparePorts}. */
export interface PortComparison {
    /** Resolved ports in input order (unresolved inputs omitted, duplicates removed) */
    ports: Port[];
    /** Resolution details for every input, in input order */
    inputs: LocodeLookupResult[];
    /** Inputs that matched no port */
    unresolved: unknown[];
    /** Inputs that matched several ports (the lowest WPI number was used) */
    ambiguous: Array<{ input: unknown; wpi_numbers: number[] }>;
    /** Field-by-field comparison, grouped by category in {@link COMPARISON_FIELDS} order */
    fields: FieldComparison[];
}

/** Maximum number of ports accepted by {@link comparePorts}. */
export const MAX_COMPARE_PORTS = 10;

/**
 * Compares two or more ports side by side.
 *
 * @param identifiers - 1 to {@link MAX_COMPARE_PORTS} UN/LOCODEs and/or WPI numbers.
 *                      Ambiguous LOCODEs use the lowest WPI number: pass a WPI number to pick another.
 * @returns A {@link PortComparison}. Port order follows the input order.
 * @throws If `identifiers` is not an array or has too many entries.
 *
 * @example
 * ```typescript
 * const { fields } = await comparePorts(['NLRTM', 'BEANR', 'DEHAM']);
 * fields.filter(f => f.differs && f.category === 'facilities');
 * ```
 */
export async function comparePorts(identifiers: Array<string | number>): Promise<PortComparison> {
    await loadData();
    requireArray(identifiers, 'identifiers');
    if (identifiers.length === 0 || identifiers.length > MAX_COMPARE_PORTS) {
        throw new RangeError(`comparePorts accepts 1 to ${MAX_COMPARE_PORTS} identifiers. Received ${identifiers.length}.`);
    }

    const inputs = identifiers.map(resolveIdentifier);
    const seen = new Set<number>();
    const ports: Port[] = [];
    for (const result of inputs) {
        if (result.port && !seen.has(result.port.wpi_number)) {
            seen.add(result.port.wpi_number);
            ports.push(result.port);
        }
    }

    const fields: FieldComparison[] = [];
    for (const [category, names] of Object.entries(COMPARISON_FIELDS) as Array<[ComparisonCategory, readonly (keyof Port)[]]>) {
        for (const field of names) {
            const values = ports.map(p => p[field]);
            fields.push({ field, category, values, differs: values.some(v => v !== values[0]) });
        }
    }

    return {
        ports: ports.map(copyPort),
        inputs: inputs.map(r => ({ ...r, port: r.port ? copyPort(r.port) : null })),
        unresolved: inputs.filter(r => r.status === 'unresolved').map(r => r.input),
        ambiguous: inputs.filter(r => r.status === 'ambiguous').map(r => ({ input: r.input, wpi_numbers: r.candidates })),
        fields
    };
}

/** Options for {@link findAlternativePorts}. */
export interface AlternativePortOptions {
    /** Search radius around the reference port, in `unit`. Default 200 km. */
    radius?: number;
    /** Unit for `radius` and returned distances. Default `km`. */
    unit?: DistanceUnit;
    /** Minimum channel depth (m) the alternative must have (unknown depth never matches). */
    min_channel_depth_m?: number;
    /** Additional requirements as ordinary filters (e.g. `{ has_container_facility: true }`). */
    filters?: PortFilters;
    /** Maximum number of alternatives, 1–100. Default 10. */
    limit?: number;
}

/** A capability that differs between the reference and an alternative port. */
export interface CapabilityDifference {
    field: keyof Port;
    reference: Port[keyof Port];
    alternative: Port[keyof Port];
}

/** An alternative port with its distance and capability differences. */
export interface AlternativePort {
    port: Port;
    /** Distance from the reference port, in the requested unit */
    distance: number;
    /** Capability fields (vessel dimensions, depths, facilities, services, repairs) whose values differ */
    differences: CapabilityDifference[];
}

/** Result of {@link findAlternativePorts}. */
export interface AlternativePortsResult {
    /** How the reference identifier resolved. `unresolved` means no search was performed. */
    status: 'resolved' | 'ambiguous' | 'unresolved';
    /** The reference port, or null if unresolved */
    reference: Port | null;
    /** WPI numbers matching the reference identifier */
    candidates: number[];
    /** Alternatives, nearest first; empty if unresolved or nothing matched */
    alternatives: AlternativePort[];
}

const CAPABILITY_FIELDS: readonly (keyof Port)[] = [
    ...COMPARISON_FIELDS.vessel_dimensions, ...COMPARISON_FIELDS.depths.filter(f => f !== 'tidal_range_m'),
    ...COMPARISON_FIELDS.facilities, ...COMPARISON_FIELDS.services, ...COMPARISON_FIELDS.repairs
];

/**
 * Finds nearby substitute ports for a reference port, with distance and capability differences.
 *
 * @param reference - UN/LOCODE or WPI number of the reference port.
 * @param options - Radius, depth and facility requirements. See {@link AlternativePortOptions}.
 * @returns An {@link AlternativePortsResult}. An unknown reference gives `status: 'unresolved'`;
 *          no matches gives an empty `alternatives` array.
 * @throws If the options are invalid.
 *
 * @example
 * ```typescript
 * const { alternatives } = await findAlternativePorts('NLRTM', {
 *     radius: 150, min_channel_depth_m: 12, filters: { has_container_facility: true }
 * });
 * ```
 */
export async function findAlternativePorts(
    reference: string | number,
    options: AlternativePortOptions = {}
): Promise<AlternativePortsResult> {
    await loadData();
    const opts = requireOptions<AlternativePortOptions>(options, 'alternative port options',
        ['radius', 'unit', 'min_channel_depth_m', 'filters', 'limit']);
    const unit = requireUnit(opts.unit);
    const radiusKm = opts.radius === undefined ? 200 : toKm(requireNumberInRange(opts.radius, 'radius', 0, Number.MAX_VALUE), unit);
    const limit = opts.limit === undefined ? 10 : requireInteger(opts.limit, 'limit', 1, 100);
    const filters = { ...(opts.filters ?? {}) } as PortFilters;
    if (opts.min_channel_depth_m !== undefined) filters.min_channel_depth_m = opts.min_channel_depth_m;
    const matches = filterPredicate(normalizeFilters(filters));

    const resolution = resolveIdentifier(reference);
    const ref = resolution.port;
    if (!ref) {
        return { status: 'unresolved', reference: null, candidates: [], alternatives: [] };
    }

    const data = getData();
    const hits: Array<{ port: Port; km: number }> = [];
    for (const entry of getGeoData()) {
        const port = data[entry.index];
        if (port.wpi_number === ref.wpi_number) continue;
        const km = haversineDistance(ref.latitude, ref.longitude, entry.lat, entry.lon);
        if (km <= radiusKm && matches(port)) hits.push({ port, km });
    }
    hits.sort((a, b) => a.km - b.km || a.port.wpi_number - b.port.wpi_number);

    return {
        status: resolution.status as 'resolved' | 'ambiguous',
        reference: copyPort(ref),
        candidates: resolution.candidates,
        alternatives: hits.slice(0, limit).map(({ port, km }) => ({
            port: copyPort(port),
            distance: roundDistance(km, unit),
            differences: CAPABILITY_FIELDS
                .filter(field => port[field] !== ref[field])
                .map(field => ({ field, reference: ref[field], alternative: port[field] }))
        }))
    };
}
