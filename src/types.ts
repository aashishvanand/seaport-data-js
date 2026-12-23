/**
 * Public types for seaport-data-js.
 * @module
 */

// ============================================================================
// Types & Interfaces
// ============================================================================

/**
 * Represents a single seaport record, sourced from the NGA World Port Index.
 *
 * @example
 * ```typescript
 * const [port] = await getPortByLocode('SGKEP');
 * console.log(port.name); // "Keppel - (East Singapore)"
 * console.log(port.country_code); // "SG"
 * ```
 */
export interface Port {
    /** NGA World Port Index number. Stable primary key for this dataset. */
    wpi_number: number;
    /** 5-character UN/LOCODE (2-letter country + 3-letter location), or null if never assigned */
    locode: string | null;
    /** Primary port name */
    name: string | null;
    /** Alternate/historical port name, if any */
    alternate_name: string | null;
    /** ISO 3166-1 alpha-2 country code */
    country_code: string | null;
    /** Full country name as published by NGA */
    country_name: string | null;
    /** NGA regional grouping (e.g. "India East Coast") */
    region: string | null;
    /** Body of water the port sits on */
    water_body: string | null;
    /** Latitude in decimal degrees */
    latitude: number;
    /** Longitude in decimal degrees */
    longitude: number;
    /** IANA time zone, e.g. "Asia/Singapore". Derived from the coordinates; not part of the WPI. */
    timezone: string;

    /** "Very Small" | "Small" | "Medium" | "Large" */
    harbor_size: string | null;
    /** e.g. "Coastal (Natural)", "River Natural", "Open Roadstead" */
    harbor_type: string | null;
    /** e.g. "Cargo", "Ferry", "Fishing", "Military" */
    harbor_use: string | null;
    /** "Poor" | "Fair" | "Good" | "Excellent" */
    shelter_afforded: string | null;

    tidal_range_m: number | null;
    entrance_width_m: number | null;
    channel_depth_m: number | null;
    anchorage_depth_m: number | null;
    cargo_pier_depth_m: number | null;
    oil_terminal_depth_m: number | null;
    lng_terminal_depth_m: number | null;
    max_vessel_length_m: number | null;
    max_vessel_beam_m: number | null;
    max_vessel_draft_m: number | null;
    offshore_max_vessel_length_m: number | null;
    offshore_max_vessel_beam_m: number | null;
    offshore_max_vessel_draft_m: number | null;

    entrance_restriction_tide: boolean | null;
    entrance_restriction_heavy_swell: boolean | null;
    entrance_restriction_ice: boolean | null;
    entrance_restriction_other: boolean | null;
    overhead_limits: boolean | null;
    /** Always null in the current dataset: see https://github.com/aashishvanand/seaport-data-js/issues/70 */
    underkeel_clearance_mgmt: boolean | null;
    good_holding_ground: boolean | null;
    turning_area: boolean | null;
    port_security: boolean | null;
    eta_message_required: boolean | null;
    quarantine_pratique: boolean | null;
    quarantine_sanitation: boolean | null;
    quarantine_other: boolean | null;
    traffic_separation_scheme: boolean | null;
    vessel_traffic_service: boolean | null;
    first_port_of_entry: boolean | null;
    us_representative: boolean | null;

    pilotage_compulsory: boolean | null;
    pilotage_available: boolean | null;
    pilotage_local_assistance: boolean | null;
    pilotage_advisable: boolean | null;
    tugs_salvage: boolean | null;
    tugs_assistance: boolean | null;

    comm_telephone: boolean | null;
    comm_telefax: boolean | null;
    comm_radio: boolean | null;
    comm_radiotelephone: boolean | null;
    comm_airport: boolean | null;
    comm_rail: boolean | null;
    search_and_rescue: boolean | null;
    /** NGA navigational area (Roman numeral, e.g. "XI") */
    navarea: string | null;

    facility_wharves: boolean | null;
    facility_anchorage: boolean | null;
    facility_dangerous_cargo_anchorage: boolean | null;
    facility_med_mooring: boolean | null;
    facility_beach_mooring: boolean | null;
    facility_ice_mooring: boolean | null;
    facility_ro_ro: boolean | null;
    facility_solid_bulk: boolean | null;
    facility_liquid_bulk: boolean | null;
    facility_container: boolean | null;
    facility_breakbulk: boolean | null;
    facility_oil_terminal: boolean | null;
    facility_lng_terminal: boolean | null;
    facility_other: boolean | null;

    medical_facilities: boolean | null;
    garbage_disposal: boolean | null;
    chemical_holding_tank_disposal: boolean | null;
    degaussing: boolean | null;
    dirty_ballast_disposal: boolean | null;

    crane_fixed: boolean | null;
    crane_mobile: boolean | null;
    crane_floating: boolean | null;
    crane_container: boolean | null;
    lift_over_100_tons: boolean | null;
    lift_50_100_tons: boolean | null;
    lift_25_49_tons: boolean | null;
    lift_0_24_tons: boolean | null;

    service_longshoremen: boolean | null;
    service_electricity: boolean | null;
    service_steam: boolean | null;
    service_navigation_equipment: boolean | null;
    service_electrical_repair: boolean | null;
    service_ice_breaking: boolean | null;
    service_diving: boolean | null;

    supply_provisions: boolean | null;
    supply_potable_water: boolean | null;
    supply_fuel_oil: boolean | null;
    supply_diesel_oil: boolean | null;
    supply_aviation_fuel: boolean | null;
    supply_deck: boolean | null;
    supply_engine: boolean | null;

    /** "None" | "Limited" | "Moderate" | "Major" | "Unknown" */
    repairs: string | null;
    /** Drydock capacity, e.g. "Small" | "Medium" | "Large" | "None" */
    dry_dock: string | null;
    /** Railway capacity, e.g. "Small" | "Medium" | "Large" | "None" */
    railway: string | null;

    sailing_directions: string | null;
    publication_link: string | null;
    /** NGA standard nautical chart number */
    standard_nautical_chart: number | null;
    digital_nautical_chart: string | null;
}

/**
 * A port record with distance from a reference point, returned by proximity search functions.
 *
 * @example
 * ```typescript
 * const nearest = await findNearestPort(1.35, 103.99);
 * console.log(nearest.distance); // 5.2 (km)
 * ```
 */
export interface PortWithDistance extends Port {
    /** Distance from the search point, in the requested unit (kilometers by default) */
    distance: number;
}

/**
 * Filter criteria for searching ports. All fields are optional and combined with AND logic.
 * Properties whose value is `undefined` are ignored.
 *
 * Boolean filters use three states and match the source data exactly: `false` matches only
 * ports where NGA explicitly recorded the facility as absent, never ports where it is unknown.
 * Pass `null` to find ports where the value is unknown.
 *
 * @example
 * ```typescript
 * // Find large, natural-harbor ports in Singapore with container facilities
 * const ports = await findPorts({
 *     country_code: 'SG',
 *     harbor_size: 'Large',
 *     has_container_facility: true
 * });
 * ```
 */
export interface PortFilters {
    /** Exact WPI number. */
    wpi_number?: number;
    /** UN/LOCODE. Case-insensitive; whitespace is ignored. */
    locode?: string;
    /** ISO 3166-1 alpha-2 country code. Case-insensitive; surrounding whitespace is ignored. */
    country_code?: string;
    /** Exact match, e.g. "Large" */
    harbor_size?: string;
    /** Exact match, e.g. "Coastal (Natural)" */
    harbor_type?: string;
    /** Exact match, e.g. "Cargo" */
    harbor_use?: string;
    /** Exact match, e.g. "Good" */
    shelter_afforded?: string;
    /** Exact match, e.g. "XI" */
    navarea?: string;
    /**
     * Minimum channel depth in meters (finite, >= 0).
     * Ports with an unknown (`null`) channel depth never match.
     */
    min_channel_depth_m?: number;
    /**
     * Matches `pilotage_available` exactly:
     * `true` = pilotage recorded as available, `false` = recorded as not available,
     * `null` = not recorded by NGA (unknown).
     */
    has_pilotage?: boolean | null;
    /**
     * Matches `facility_container` exactly:
     * `true` = container handling recorded, `false` = recorded as absent,
     * `null` = not recorded by NGA (unknown).
     */
    has_container_facility?: boolean | null;
    /**
     * Matches dry dock availability derived from `dry_dock`:
     * `true` = "Small" | "Medium" | "Large", `false` = "None",
     * `null` = not recorded or "Unknown".
     */
    has_dry_dock?: boolean | null;
    /** Exact match on NGA region, e.g. "India East Coast". See getRegions(). */
    region?: string;
    /** Exact match on body of water, e.g. "Singapore Strait". See getWaterBodies(). */
    water_body?: string;
    /** Exact match, e.g. "Major" | "Moderate" | "Limited" | "Emergency Only" | "None" */
    repairs?: string;
    /** Exact match on dry dock capacity, e.g. "Large" | "Medium" | "Small" | "None" */
    dry_dock?: string;
    /** Exact match on railway capacity, e.g. "Large" | "Medium" | "Small" | "None" */
    railway?: string;
    /**
     * Three-state match on any boolean field (cranes, lifts, supplies, services, facilities, ...).
     * Each value must be `true`, `false`, or `null` (unknown) and matches the field exactly.
     *
     * @example `{ flags: { crane_container: true, supply_fuel_oil: true } }`
     */
    flags?: Partial<Record<BooleanPortField, boolean | null>>;
    /**
     * Inclusive numeric ranges on any numeric field (depths, vessel dimensions, ...).
     * Ports whose value is unknown (`null`) never match a range.
     *
     * @example `{ ranges: { max_vessel_length_m: { min: 300 }, channel_depth_m: { min: 12, max: 20 } } }`
     */
    ranges?: Partial<Record<NumericPortField, NumericRange>>;
}

/** An inclusive numeric range; at least one bound must be given. */
export interface NumericRange {
    min?: number;
    max?: number;
}

/** Names of the `Port` fields that hold three-state booleans (`true` / `false` / `null`). */
export type BooleanPortField = {
    [K in keyof Port]-?: Port[K] extends boolean | null ? (null extends Port[K] ? K : never) : never
}[keyof Port];

/** Names of the `Port` fields that hold measurements (`number | null`), excluding identifiers. */
export type NumericPortField = Exclude<{
    [K in keyof Port]-?: Port[K] extends number | null ? (null extends Port[K] ? K : never) : never
}[keyof Port], 'standard_nautical_chart'>;

/** Every boolean field of {@link Port}, usable in {@link PortFilters.flags}. */
export const BOOLEAN_PORT_FIELDS = [
    'entrance_restriction_tide', 'entrance_restriction_heavy_swell', 'entrance_restriction_ice',
    'entrance_restriction_other', 'overhead_limits', 'underkeel_clearance_mgmt', 'good_holding_ground',
    'turning_area', 'port_security', 'eta_message_required', 'quarantine_pratique', 'quarantine_sanitation',
    'quarantine_other', 'traffic_separation_scheme', 'vessel_traffic_service', 'first_port_of_entry',
    'us_representative', 'pilotage_compulsory', 'pilotage_available', 'pilotage_local_assistance',
    'pilotage_advisable', 'tugs_salvage', 'tugs_assistance', 'comm_telephone', 'comm_telefax', 'comm_radio',
    'comm_radiotelephone', 'comm_airport', 'comm_rail', 'search_and_rescue', 'facility_wharves',
    'facility_anchorage', 'facility_dangerous_cargo_anchorage', 'facility_med_mooring', 'facility_beach_mooring',
    'facility_ice_mooring', 'facility_ro_ro', 'facility_solid_bulk', 'facility_liquid_bulk', 'facility_container',
    'facility_breakbulk', 'facility_oil_terminal', 'facility_lng_terminal', 'facility_other', 'medical_facilities',
    'garbage_disposal', 'chemical_holding_tank_disposal', 'degaussing', 'dirty_ballast_disposal', 'crane_fixed',
    'crane_mobile', 'crane_floating', 'crane_container', 'lift_over_100_tons', 'lift_50_100_tons',
    'lift_25_49_tons', 'lift_0_24_tons', 'service_longshoremen', 'service_electricity', 'service_steam',
    'service_navigation_equipment', 'service_electrical_repair', 'service_ice_breaking', 'service_diving',
    'supply_provisions', 'supply_potable_water', 'supply_fuel_oil', 'supply_diesel_oil', 'supply_aviation_fuel',
    'supply_deck', 'supply_engine'
] as const satisfies readonly BooleanPortField[];

/** Every numeric measurement field of {@link Port}, usable in {@link PortFilters.ranges}. */
export const NUMERIC_PORT_FIELDS = [
    'tidal_range_m', 'entrance_width_m', 'channel_depth_m', 'anchorage_depth_m', 'cargo_pier_depth_m',
    'oil_terminal_depth_m', 'lng_terminal_depth_m', 'max_vessel_length_m', 'max_vessel_beam_m',
    'max_vessel_draft_m', 'offshore_max_vessel_length_m', 'offshore_max_vessel_beam_m', 'offshore_max_vessel_draft_m'
] as const satisfies readonly NumericPortField[];

/** Fields accepted by {@link ListOptions.sortBy}. */
export type SortField = 'wpi_number' | 'name' | 'locode' | 'country_code' | 'harbor_size' | NumericPortField;

/** Sortable fields, usable in {@link ListOptions.sortBy}. */
export const SORT_FIELDS: readonly SortField[] = ['wpi_number', 'name', 'locode', 'country_code', 'harbor_size', ...NUMERIC_PORT_FIELDS];

/**
 * Pagination and sorting options for list results.
 * Results are deterministic: ties (and the default order) are broken by ascending `wpi_number`,
 * and `null` values always sort last. `harbor_size` sorts by size (Very Small < Small < Medium < Large).
 */
export interface ListOptions {
    /** Maximum number of results (positive integer). Default: no limit. */
    limit?: number;
    /** Number of results to skip (integer >= 0). Default 0. */
    offset?: number;
    /** Field to sort by. Default `wpi_number`. */
    sortBy?: SortField;
    /** Sort direction. Default `asc`. */
    order?: 'asc' | 'desc';
}

import type { DistanceUnit } from './geo.js';
export type { DistanceUnit, BoundingBox } from './geo.js';

/**
 * Result of a distance matrix calculation between multiple ports.
 *
 * @example
 * ```typescript
 * const matrix = await calculateDistanceMatrix(['SGKEP', 'NLRTM', 'USNYC']);
 * console.log(matrix.distances['SGKEP']['NLRTM']); // km
 * ```
 */
export interface DistanceMatrix {
    /** Summary info for each resolved port in the matrix, in first-seen input order (deduplicated) */
    ports: Array<{
        locode: string;
        wpi_number: number;
        name: string | null;
    }>;
    /** Symmetric distance matrix: distances[locodeA][locodeB] = km, rounded to 2 decimal places */
    distances: Record<string, Record<string, number>>;
    /** Inputs that matched no port (normalized LOCODEs; non-string inputs are stringified) */
    unresolved: string[];
    /** LOCODEs shared by several ports; the matrix uses the lowest WPI number, listed first */
    ambiguous: AmbiguousLocode[];
}

/**
 * A UN/LOCODE that maps to more than one port in the dataset.
 */
export interface AmbiguousLocode {
    /** Normalized UN/LOCODE */
    locode: string;
    /** WPI numbers of every port sharing this LOCODE, ascending. The first is the one selected. */
    wpi_numbers: number[];
}

/**
 * Options for {@link calculateDistanceMatrix}.
 */
export interface DistanceMatrixOptions {
    /**
     * Maximum number of distinct input LOCODEs (after normalization and deduplication).
     * Defaults to {@link DEFAULT_MATRIX_MAX_PORTS}. Bounds the O(n²) result size.
     */
    maxPorts?: number;
    /** Unit for the returned distances: 'km' (default), 'nm' or 'mi'. */
    unit?: DistanceUnit;
}

/**
 * Resolution status of a single LOCODE in {@link lookupPorts}.
 * - `resolved`: exactly one port has this LOCODE.
 * - `ambiguous`: several ports share it; `port` is the one with the lowest WPI number.
 * - `unresolved`: no port matches (including malformed or non-string input).
 */
export type LocodeLookupStatus = 'resolved' | 'ambiguous' | 'unresolved';

/**
 * Detailed result for one input of {@link lookupPorts}.
 */
export interface LocodeLookupResult {
    /** The input exactly as given */
    input: unknown;
    /** The normalized LOCODE (for string input), the port's LOCODE (for WPI input), or null */
    locode: string | null;
    status: LocodeLookupStatus;
    /** The selected port (lowest WPI number among candidates), or null if unresolved */
    port: Port | null;
    /** WPI numbers of every matching port, ascending */
    candidates: number[];
}

/**
 * Provenance and version information for the bundled dataset, returned by {@link getDataInfo}.
 */
export interface DataInfo {
    /** Dataset name, e.g. "NGA World Port Index (Pub. 150)" */
    source: string;
    /** Where the source data was obtained */
    source_url: string;
    /** WPI edition, e.g. "April 2025" */
    edition: string | null;
    /** File name of the source export the data was generated from */
    source_file: string | null;
    /** SHA-256 of the source export, when recorded */
    source_sha256: string | null;
    /** Date (YYYY-MM-DD) the cleaned dataset was generated */
    generated_at: string;
    /** Number of port records */
    record_count: number;
    /** Number of sourced corrections (data/overrides.json) applied on top of the source data */
    overrides_applied: number;
    /** UN/LOCODE release the LOCODEs were checked against, e.g. "2025-1" */
    unlocode_edition: string | null;
    /** SHA-256 of that release's zip file */
    unlocode_sha256: string | null;
    /** Where `timezone` comes from, e.g. "geo-tz 8.1.11" */
    timezone_source: string;
    /** SHA-256 of data/ports.json */
    data_sha256: string;
    /** Version of seaport-data-js */
    library_version: string;
}

/** Default maximum number of distinct ports accepted by {@link calculateDistanceMatrix}. */
export const DEFAULT_MATRIX_MAX_PORTS = 100;

/* Compile-time guards: these lists must cover every field of their kind. */
type AssertNever<T extends never> = T;
type _AllBooleanFieldsListed = AssertNever<Exclude<BooleanPortField, typeof BOOLEAN_PORT_FIELDS[number]>>;
type _AllNumericFieldsListed = AssertNever<Exclude<NumericPortField, typeof NUMERIC_PORT_FIELDS[number]>>;
