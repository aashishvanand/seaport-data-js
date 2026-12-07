/**
 * Internal state and helpers shared by the public API modules. Not part of the public API.
 * @module
 * @private
 */

import type { Port, LocodeLookupResult, LocodeLookupStatus, ListOptions, SortField, BooleanPortField, NumericPortField, NumericRange } from './types.js';
import { BOOLEAN_PORT_FIELDS, NUMERIC_PORT_FIELDS, SORT_FIELDS } from './types.js';
import { DISTANCE_UNITS, type DistanceUnit, fromKm } from './geo.js';
import { foldText } from './text.js';
import { gunzipBase64ToText } from './decompress.js';

// ============================================================================
// Internal State
// ============================================================================

let portsData: Port[] | null = null;
let locodeIndex: Map<string, Port[]> | null = null;
let wpiIndex: Map<number, Port> | null = null;
let countryIndex: Map<string, Port[]> | null = null;
let harborSizeIndex: Map<string, Port[]> | null = null;
let harborTypeIndex: Map<string, Port[]> | null = null;

export interface GeoEntry {
    lat: number;
    lon: number;
    index: number;
}

let geoData: GeoEntry[] | null = null;

// ============================================================================
// Internal Helpers
// ============================================================================

let dataPromise: Promise<Port[]> | null = null;

/**
 * Loads and decompresses the port dataset once; concurrent callers share one promise.
 * The payload is imported dynamically so bundlers can split it into its own lazily loaded chunk.
 * A failed load is not cached, so a later call can retry.
 * @private
 */
export function loadData(): Promise<Port[]> {
    if (!dataPromise) {
        dataPromise = (async () => {
            const { gzip } = await import('./ports.data.js');
            const json = await gunzipBase64ToText(gzip);
            portsData = JSON.parse(json) as Port[];
            return portsData;
        })();
        dataPromise.catch(() => { dataPromise = null; });
    }
    return dataPromise;
}

/**
 * Returns the loaded dataset. Every public function awaits {@link loadData} first.
 * @private
 */
export function getData(): Port[] {
    if (!portsData) {
        throw new Error('seaport-data-js internal error: dataset accessed before it was loaded.');
    }
    return portsData;
}

/**
 * Pre-computes geographic data (parsed lat/lon) for all ports.
 * @private
 */
export function getGeoData(): GeoEntry[] {
    if (!geoData) {
        const data = getData();
        geoData = [];
        for (let i = 0; i < data.length; i++) {
            const port = data[i];
            const { latitude: lat, longitude: lon } = port;
            if (typeof lat === 'number' && typeof lon === 'number' && isFinite(lat) && isFinite(lon)) {
                geoData.push({ lat, lon, index: i });
            }
        }
    }
    return geoData;
}

/**
 * Builds and returns an index of ports by UN/LOCODE. Each bucket is sorted by
 * ascending WPI number, so `bucket[0]` is the deterministic tie-break choice
 * for LOCODEs shared by several ports.
 * @private
 */
export function getLocodeIndex(): Map<string, Port[]> {
    if (!locodeIndex) {
        const data = getData();
        locodeIndex = new Map();
        data.forEach(port => {
            if (port.locode) {
                if (!locodeIndex!.has(port.locode)) {
                    locodeIndex!.set(port.locode, []);
                }
                locodeIndex!.get(port.locode)!.push(port);
            }
        });
        for (const bucket of locodeIndex.values()) {
            bucket.sort((a, b) => a.wpi_number - b.wpi_number);
        }
    }
    return locodeIndex;
}

/**
 * Builds and returns an index of ports by WPI number.
 * @private
 */
export function getWpiIndex(): Map<number, Port> {
    if (!wpiIndex) {
        wpiIndex = new Map(getData().map(port => [port.wpi_number, port]));
    }
    return wpiIndex;
}

/**
 * Builds and returns an index of ports by country code.
 * @private
 */
export function getCountryIndex(): Map<string, Port[]> {
    if (!countryIndex) {
        const data = getData();
        countryIndex = new Map();
        data.forEach(port => {
            if (port.country_code) {
                if (!countryIndex!.has(port.country_code)) {
                    countryIndex!.set(port.country_code, []);
                }
                countryIndex!.get(port.country_code)!.push(port);
            }
        });
    }
    return countryIndex;
}

/**
 * Builds and returns an index of ports by harbor size.
 * @private
 */
export function getHarborSizeIndex(): Map<string, Port[]> {
    if (!harborSizeIndex) {
        const data = getData();
        harborSizeIndex = new Map();
        data.forEach(port => {
            if (port.harbor_size) {
                if (!harborSizeIndex!.has(port.harbor_size)) {
                    harborSizeIndex!.set(port.harbor_size, []);
                }
                harborSizeIndex!.get(port.harbor_size)!.push(port);
            }
        });
    }
    return harborSizeIndex;
}

/**
 * Builds and returns an index of ports by harbor type.
 * @private
 */
export function getHarborTypeIndex(): Map<string, Port[]> {
    if (!harborTypeIndex) {
        const data = getData();
        harborTypeIndex = new Map();
        data.forEach(port => {
            if (port.harbor_type) {
                if (!harborTypeIndex!.has(port.harbor_type)) {
                    harborTypeIndex!.set(port.harbor_type, []);
                }
                harborTypeIndex!.get(port.harbor_type)!.push(port);
            }
        });
    }
    return harborTypeIndex;
}

/**
 * Returns a shallow copy of a port object to prevent mutation of cached data.
 * @private
 */
export function copyPort(port: Port): Port {
    return { ...port };
}

/**
 * Returns shallow copies of an array of port objects.
 * @private
 */
export function copyPorts(ports: Port[]): Port[] {
    return ports.map(p => ({ ...p }));
}

export const LOCODE_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}$/;
export const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;
export const INVALID_LOCODE_MESSAGE = "Invalid UN/LOCODE format. Please provide a 5-character code, e.g., 'SGKEP'.";
export const INVALID_COUNTRY_MESSAGE = "Invalid country code format. Please provide a 2-letter ISO 3166-1 alpha-2 code, e.g., 'SG'.";

/**
 * Normalizes a UN/LOCODE for lookup: uppercase, strip whitespace.
 * Returns null for non-string input.
 * @private
 */
export function normalizeLocode(locode: unknown): string | null {
    if (typeof locode !== 'string') return null;
    return locode.toUpperCase().replace(/\s+/g, '');
}

/**
 * Normalizes and validates a UN/LOCODE, throwing on non-string or malformed input.
 * @private
 */
export function requireLocode(locode: unknown): string {
    const normalized = normalizeLocode(locode);
    if (normalized === null) {
        throw new TypeError(`${INVALID_LOCODE_MESSAGE} Received ${describeType(locode)}.`);
    }
    if (!LOCODE_PATTERN.test(normalized)) {
        throw new Error(INVALID_LOCODE_MESSAGE);
    }
    return normalized;
}

/**
 * Normalizes and validates an ISO 3166-1 alpha-2 country code: trims, uppercases,
 * and throws on non-string or malformed input.
 * @private
 */
export function requireCountryCode(countryCode: unknown): string {
    if (typeof countryCode !== 'string') {
        throw new TypeError(`${INVALID_COUNTRY_MESSAGE} Received ${describeType(countryCode)}.`);
    }
    const normalized = countryCode.trim().toUpperCase();
    if (!COUNTRY_CODE_PATTERN.test(normalized)) {
        throw new Error(INVALID_COUNTRY_MESSAGE);
    }
    return normalized;
}

/**
 * Normalizes a free-text search query: trimmed, lowercased, diacritics removed, whitespace
 * collapsed. Returns null if the input is not a string or is blank.
 * @private
 */
export function normalizeQuery(query: unknown): string | null {
    if (typeof query !== 'string') return null;
    const folded = foldText(query);
    return folded.length > 0 ? folded : null;
}

/**
 * Describes a value's runtime type for error messages.
 * @private
 */
export function describeType(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    return typeof value;
}

/**
 * Throws unless `value` is a finite number within [min, max].
 * @private
 */
export function requireNumberInRange(value: unknown, name: string, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError(`${name} must be a finite number. Received ${describeType(value)}${typeof value === 'number' ? ` (${value})` : ''}.`);
    }
    if (value < min || value > max) {
        throw new RangeError(`${name} must be between ${min} and ${max}. Received ${value}.`);
    }
    return value;
}

/**
 * Validates a latitude/longitude pair.
 * @private
 */
export function requireCoordinates(lat: unknown, lon: unknown): { lat: number; lon: number } {
    return {
        lat: requireNumberInRange(lat, 'Latitude', -90, 90),
        lon: requireNumberInRange(lon, 'Longitude', -180, 180)
    };
}

/**
 * Throws unless `value` is an array.
 * @private
 */
export function requireArray(value: unknown, name: string): void {
    if (!Array.isArray(value)) {
        throw new TypeError(`${name} must be an array. Received ${describeType(value)}.`);
    }
}

/**
 * Resolves a LOCODE to the matching port with the lowest WPI number, or null if
 * the input is not a string or has no match.
 * @private
 */
export function resolveLocode(code: unknown): Port | null {
    return locodeCandidates(code)[0] ?? null;
}

/**
 * Returns every port sharing a LOCODE, sorted by ascending WPI number.
 * @private
 */
export function locodeCandidates(code: unknown): Port[] {
    const normalized = normalizeLocode(code);
    if (normalized === null) return [];
    return getLocodeIndex().get(normalized) ?? [];
}

/**
 * Validates a WPI number: a positive finite number (WPI numbers are not always integers, e.g. 9510.1).
 * @private
 */
export function isValidWpiNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Rounds a distance in kilometers to 2 decimal places.
 * @private
 */
export function roundKm(km: number): number {
    return Math.round(km * 100) / 100;
}

/**
 * Returns the three-state dry dock availability of a port:
 * `true` for a recorded capacity ("Small" | "Medium" | "Large"), `false` for "None",
 * and `null` when unknown (no value recorded, or "Unknown").
 * @private
 */
export function dryDockState(port: Port): boolean | null {
    if (port.dry_dock === null || port.dry_dock === 'Unknown') return null;
    return port.dry_dock !== 'None';
}

const STRING_FILTER_KEYS = [
    'harbor_size', 'harbor_type', 'harbor_use', 'shelter_afforded', 'navarea',
    'region', 'water_body', 'repairs', 'dry_dock', 'railway'
] as const;
type StringFilterKey = typeof STRING_FILTER_KEYS[number];
type TriStateFilterKey = 'has_pilotage' | 'has_container_facility' | 'has_dry_dock';

/**
 * Set of allowed filter keys to prevent prototype pollution.
 * @private
 */
export const ALLOWED_FILTER_KEYS = new Set<string>([
    'wpi_number', 'locode', 'country_code', ...STRING_FILTER_KEYS, 'min_channel_depth_m',
    'has_pilotage', 'has_container_facility', 'has_dry_dock', 'flags', 'ranges'
]);

const BOOLEAN_FIELD_SET = new Set<string>(BOOLEAN_PORT_FIELDS);
const NUMERIC_FIELD_SET = new Set<string>(NUMERIC_PORT_FIELDS);

/**
 * A validated, normalized filter ready to be applied.
 * @private
 */
export type NormalizedFilter =
    | { key: 'wpi_number'; value: number }
    | { key: 'locode' | 'country_code' | StringFilterKey; value: string }
    | { key: 'min_channel_depth_m'; value: number }
    | { key: TriStateFilterKey; value: boolean | null }
    | { key: 'flag'; field: BooleanPortField; value: boolean | null }
    | { key: 'range'; field: NumericPortField; min: number; max: number };

/**
 * Throws unless `value` is a plain object (not null, not an array).
 * @private
 */
export function requirePlainObject(value: unknown, name: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new TypeError(`${name} must be an object. Received ${describeType(value)}.`);
    }
    return value as Record<string, unknown>;
}

/**
 * Validates a three-state filter value.
 * @private
 */
function requireTriState(value: unknown, name: string): boolean | null {
    if (value !== true && value !== false && value !== null) {
        throw new TypeError(`${name} must be true, false, or null. Received ${describeType(value)}.`);
    }
    return value;
}

/**
 * Validates and normalizes a filter object. Keys whose value is `undefined` are ignored.
 * @private
 */
export function normalizeFilters(filters: unknown): NormalizedFilter[] {
    if (filters === undefined || filters === null) return [];
    const record = requirePlainObject(filters, 'Filters');
    const normalized: NormalizedFilter[] = [];

    for (const key of Object.keys(record)) {
        if (!ALLOWED_FILTER_KEYS.has(key)) {
            throw new Error(`Unrecognized filter key: '${key}'. Allowed keys: ${[...ALLOWED_FILTER_KEYS].join(', ')}`);
        }

        const raw = record[key];
        if (raw === undefined) continue;

        switch (key) {
            case 'wpi_number':
                if (!isValidWpiNumber(raw)) {
                    throw new TypeError(`Filter 'wpi_number' must be a positive finite number. Received ${describeType(raw)}.`);
                }
                normalized.push({ key, value: raw });
                break;

            case 'locode':
                normalized.push({ key, value: requireLocode(raw) });
                break;

            case 'country_code':
                normalized.push({ key, value: requireCountryCode(raw) });
                break;

            case 'min_channel_depth_m':
                normalized.push({ key, value: requireNumberInRange(raw, `Filter '${key}'`, 0, Number.MAX_VALUE) });
                break;

            case 'has_pilotage':
            case 'has_container_facility':
            case 'has_dry_dock':
                normalized.push({ key, value: requireTriState(raw, `Filter '${key}'`) });
                break;

            case 'flags':
                for (const [field, value] of Object.entries(requirePlainObject(raw, "Filter 'flags'"))) {
                    if (!BOOLEAN_FIELD_SET.has(field)) {
                        throw new Error(`Unrecognized flag '${field}'. Allowed flags: ${BOOLEAN_PORT_FIELDS.join(', ')}`);
                    }
                    if (value === undefined) continue;
                    normalized.push({ key: 'flag', field: field as BooleanPortField, value: requireTriState(value, `Flag '${field}'`) });
                }
                break;

            case 'ranges':
                for (const [field, value] of Object.entries(requirePlainObject(raw, "Filter 'ranges'"))) {
                    if (!NUMERIC_FIELD_SET.has(field)) {
                        throw new Error(`Unrecognized range field '${field}'. Allowed fields: ${NUMERIC_PORT_FIELDS.join(', ')}`);
                    }
                    if (value === undefined) continue;
                    const range = requireRange(value, `Range '${field}'`);
                    normalized.push({ key: 'range', field: field as NumericPortField, ...range });
                }
                break;

            default: {
                // String filters
                if (typeof raw !== 'string' || raw.trim().length === 0) {
                    throw new TypeError(`Filter '${key}' must be a non-empty string. Received ${describeType(raw)}.`);
                }
                normalized.push({ key: key as StringFilterKey, value: raw.trim() });
            }
        }
    }

    return normalized;
}

/**
 * Validates a {@link NumericRange}, filling missing bounds with ±Infinity.
 * @private
 */
export function requireRange(value: unknown, name: string): { min: number; max: number } {
    const range = requirePlainObject(value, name) as NumericRange;
    for (const key of Object.keys(range)) {
        if (key !== 'min' && key !== 'max') throw new Error(`${name} has unrecognized key '${key}'. Use 'min' and/or 'max'.`);
    }
    if (range.min === undefined && range.max === undefined) {
        throw new Error(`${name} must specify 'min' and/or 'max'.`);
    }
    const min = range.min === undefined ? -Infinity : requireNumberInRange(range.min, `${name}.min`, -Number.MAX_VALUE, Number.MAX_VALUE);
    const max = range.max === undefined ? Infinity : requireNumberInRange(range.max, `${name}.max`, -Number.MAX_VALUE, Number.MAX_VALUE);
    if (min > max) throw new RangeError(`${name}.min (${min}) must not exceed max (${max}).`);
    return { min, max };
}

/**
 * Tests whether a single port satisfies a normalized filter.
 * @private
 */
export function matchesFilter(port: Port, filter: NormalizedFilter): boolean {
    switch (filter.key) {
        case 'wpi_number':
            return port.wpi_number === filter.value;
        case 'min_channel_depth_m':
            // Unknown depth never satisfies a depth requirement.
            return port.channel_depth_m !== null && port.channel_depth_m >= filter.value;
        case 'has_pilotage':
            return port.pilotage_available === filter.value;
        case 'has_container_facility':
            return port.facility_container === filter.value;
        case 'has_dry_dock':
            return dryDockState(port) === filter.value;
        case 'flag':
            return port[filter.field] === filter.value;
        case 'range': {
            const value = port[filter.field];
            return value !== null && value >= filter.min && value <= filter.max;
        }
        default:
            return port[filter.key] === filter.value;
    }
}

/**
 * Returns the indexed candidate list for a filter, or null if the filter key isn't indexed.
 * @private
 */
function indexedCandidates(filter: NormalizedFilter): Port[] | null {
    switch (filter.key) {
        case 'wpi_number': {
            const port = getWpiIndex().get(filter.value);
            return port ? [port] : [];
        }
        case 'locode': return getLocodeIndex().get(filter.value) ?? [];
        case 'country_code': return getCountryIndex().get(filter.value) ?? [];
        case 'harbor_size': return getHarborSizeIndex().get(filter.value) ?? [];
        case 'harbor_type': return getHarborTypeIndex().get(filter.value) ?? [];
        default: return null;
    }
}

/**
 * Applies already-normalized filters. Starts from the smallest applicable index, then applies
 * every filter as a predicate. Returns references (no copies), in dataset (WPI) order.
 * @private
 */
export function applyFilters(normalized: NormalizedFilter[]): Port[] {
    if (normalized.length === 0) return getData();

    let candidates: Port[] = getData();
    for (const filter of normalized) {
        const indexed = indexedCandidates(filter);
        if (indexed !== null && indexed.length < candidates.length) {
            candidates = indexed;
        }
    }

    return candidates.filter(port => normalized.every(filter => matchesFilter(port, filter)));
}

/**
 * Internal implementation of findPorts that returns references (no copies).
 * @private
 */
export function _findPortsInternal(filters: unknown = {}): Port[] {
    return applyFilters(normalizeFilters(filters));
}

/**
 * Returns a predicate for already-normalized filters (always true when there are none).
 * @private
 */
export function filterPredicate(normalized: NormalizedFilter[]): (port: Port) => boolean {
    return port => normalized.every(filter => matchesFilter(port, filter));
}

// ----------------------------------------------------------------------------
// Pagination, sorting, units
// ----------------------------------------------------------------------------

/**
 * Throws unless `value` is an integer within [min, max].
 * @private
 */
export function requireInteger(value: unknown, name: string, min: number, max: number = Number.MAX_SAFE_INTEGER): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
        throw new TypeError(`${name} must be an integer. Received ${describeType(value)}${typeof value === 'number' ? ` (${value})` : ''}.`);
    }
    if (value < min || value > max) {
        throw new RangeError(`${name} must be between ${min} and ${max}. Received ${value}.`);
    }
    return value;
}

/**
 * Validates an options argument: undefined/null become `{}`; anything else must be a plain
 * object whose keys are all in `allowed`.
 * @private
 */
export function requireOptions<T extends object>(options: unknown, name: string, allowed: readonly string[]): Partial<T> {
    if (options === undefined || options === null) return {};
    const record = requirePlainObject(options, name);
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new Error(`Unrecognized option '${key}' in ${name}. Allowed options: ${allowed.join(', ')}`);
        }
    }
    return record as Partial<T>;
}

export interface NormalizedPage {
    limit: number;
    offset: number;
}

/**
 * Validates `limit` / `offset`. `defaultLimit` applies when `limit` is omitted.
 * @private
 */
export function normalizePage(options: { limit?: unknown; offset?: unknown }, defaultLimit: number = Infinity, maxLimit: number = Number.MAX_SAFE_INTEGER): NormalizedPage {
    const limit = options.limit === undefined ? defaultLimit : requireInteger(options.limit, 'limit', 1, maxLimit);
    const offset = options.offset === undefined ? 0 : requireInteger(options.offset, 'offset', 0);
    return { limit, offset };
}

/**
 * Applies offset/limit to an array.
 * @private
 */
export function paginate<T>(items: T[], page: NormalizedPage): T[] {
    if (page.offset === 0 && page.limit >= items.length) return items;
    return items.slice(page.offset, page.limit === Infinity ? undefined : page.offset + page.limit);
}

const HARBOR_SIZE_ORDER: Record<string, number> = { 'Very Small': 0, Small: 1, Medium: 2, Large: 3 };

/**
 * Sorts ports per {@link ListOptions} (returns a new array). Nulls last; ties by WPI number.
 * @private
 */
export function sortPorts<T extends Port>(ports: T[], options: { sortBy?: unknown; order?: unknown }): T[] {
    const sortBy = options.sortBy === undefined ? 'wpi_number' : options.sortBy;
    const order = options.order === undefined ? 'asc' : options.order;
    if (typeof sortBy !== 'string' || !SORT_FIELDS.includes(sortBy as SortField)) {
        throw new Error(`sortBy must be one of: ${SORT_FIELDS.join(', ')}. Received ${String(sortBy)}.`);
    }
    if (order !== 'asc' && order !== 'desc') {
        throw new Error(`order must be 'asc' or 'desc'. Received ${String(order)}.`);
    }
    if (sortBy === 'wpi_number' && order === 'asc') return ports.slice().sort((a, b) => a.wpi_number - b.wpi_number);

    const direction = order === 'asc' ? 1 : -1;
    const key = (port: Port): string | number | null => {
        if (sortBy === 'harbor_size') return port.harbor_size === null ? null : HARBOR_SIZE_ORDER[port.harbor_size] ?? null;
        return port[sortBy as Exclude<SortField, 'harbor_size'>];
    };
    return ports.slice().sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        if (ka === null || kb === null) {
            if (ka !== kb) return ka === null ? 1 : -1;
        } else if (ka !== kb) {
            const cmp = typeof ka === 'number' && typeof kb === 'number'
                ? ka - kb
                : String(ka).localeCompare(String(kb));
            if (cmp !== 0) return cmp * direction;
        }
        return a.wpi_number - b.wpi_number;
    });
}

/**
 * Validates a distance unit (default `km`).
 * @private
 */
export function requireUnit(unit: unknown): DistanceUnit {
    if (unit === undefined) return 'km';
    if (typeof unit !== 'string' || !DISTANCE_UNITS.includes(unit as DistanceUnit)) {
        throw new Error(`unit must be one of: ${DISTANCE_UNITS.join(', ')}. Received ${String(unit)}.`);
    }
    return unit as DistanceUnit;
}

/**
 * Converts kilometres to `unit` and rounds to 2 decimal places.
 * @private
 */
export function roundDistance(km: number, unit: DistanceUnit): number {
    return Math.round(fromKm(km, unit) * 100) / 100;
}

// ----------------------------------------------------------------------------
// Name search cache
// ----------------------------------------------------------------------------

let foldedNames: Array<{ name: string | null; alternate: string | null }> | null = null;

/**
 * Folded (lowercased, diacritic-free) names for every port, aligned with getData(). Cached.
 * @private
 */
export function getFoldedNames(): Array<{ name: string | null; alternate: string | null }> {
    if (!foldedNames) {
        foldedNames = getData().map(port => ({
            name: port.name ? foldText(port.name) : null,
            alternate: port.alternate_name ? foldText(port.alternate_name) : null
        }));
    }
    return foldedNames;
}

// ----------------------------------------------------------------------------
// Identifier resolution (LOCODE or WPI number)
// ----------------------------------------------------------------------------

/**
 * Resolves a LOCODE string or WPI number. Returns references (no copies).
 * Ambiguous LOCODEs select the lowest WPI number.
 * @private
 */
export function resolveIdentifier(input: unknown): LocodeLookupResult {
    if (typeof input === 'number') {
        const port = isValidWpiNumber(input) ? getWpiIndex().get(input) ?? null : null;
        return {
            input,
            locode: port?.locode ?? null,
            status: port ? 'resolved' : 'unresolved',
            port,
            candidates: port ? [port.wpi_number] : []
        };
    }
    const candidates = locodeCandidates(input);
    const status: LocodeLookupStatus =
        candidates.length === 0 ? 'unresolved' : candidates.length === 1 ? 'resolved' : 'ambiguous';
    return {
        input,
        locode: normalizeLocode(input),
        status,
        port: candidates[0] ?? null,
        candidates: candidates.map(p => p.wpi_number)
    };
}
