/**
 * seaport-data-js — seaport data from the NGA World Port Index.
 *
 * All functions are async: the dataset is decompressed lazily on the first call that needs it.
 * @module
 */

import { meta as portsMeta } from './ports.meta.js';
import { VERSION } from './version.js';
import { haversineDistance, toKm } from './geo.js';
import type {
    Port, PortWithDistance, PortFilters, DistanceMatrix, AmbiguousLocode, DistanceMatrixOptions,
    LocodeLookupResult, DataInfo, ListOptions, DistanceUnit
} from './types.js';
import { DEFAULT_MATRIX_MAX_PORTS } from './types.js';
import {
    loadData, getData, getGeoData, getLocodeIndex, getWpiIndex, getCountryIndex, copyPort, copyPorts,
    LOCODE_PATTERN, normalizeLocode, requireLocode, requireCountryCode, normalizeQuery, describeType,
    requireNumberInRange, requireCoordinates, requireArray, resolveLocode, locodeCandidates,
    isValidWpiNumber, normalizeFilters, applyFilters, filterPredicate, requireOptions, normalizePage,
    paginate, sortPorts, requireUnit, roundDistance, getFoldedNames, resolveIdentifier
} from './internal.js';
import { matchRank } from './text.js';

export * from './types.js';
export * from './features/discovery.js';
export * from './features/stats.js';
export * from './features/geo-search.js';
export * from './features/vessel.js';
export * from './features/compare.js';
export * from './features/local-time.js';

/** Options for {@link searchByName}. */
export interface SearchOptions {
    /**
     * Enable typo-tolerant matching (e.g. "roterdam" → Rotterdam). Results are then ranked by
     * relevance: exact, prefix, word-prefix and substring matches first, then fuzzy matches by
     * edit distance. Default `false` (substring matching in dataset order).
     */
    fuzzy?: boolean;
    /** Maximum number of results (positive integer). Default: no limit. */
    limit?: number;
    /** Number of results to skip (integer >= 0). Default 0. */
    offset?: number;
}

/** Options for {@link getAutocompleteSuggestions}. */
export interface AutocompleteOptions {
    /** Maximum number of suggestions, 1–100. Default 10. */
    limit?: number;
    /** Also match the start of `alternate_name`. Default `false`. */
    includeAlternateNames?: boolean;
}

/** Options for {@link findNearbyPorts}. */
export interface NearbyOptions {
    /** Unit for the radius and returned distances. Default `km`. */
    unit?: DistanceUnit;
    /** Maximum number of results (nearest first; positive integer). Default: no limit. */
    limit?: number;
    /** Only include ports matching these filters. */
    filters?: PortFilters;
}

/** Options for {@link findNearestPort}. */
export interface NearestOptions {
    /** Ignore ports farther than this (in `unit`). Default: no limit. */
    maxDistance?: number;
    /** Alias of `maxDistance` in kilometres; ignored if `maxDistance` is given. */
    maxDistanceKm?: number;
    /** Unit for `maxDistance` and the returned distance. Default `km`. */
    unit?: DistanceUnit;
}

/** Options for {@link calculateDistance}. */
export interface DistanceOptions {
    /** Unit for the returned distance. Default `km`. */
    unit?: DistanceUnit;
}

// ============================================================================
// Core Search Functions
// ============================================================================

/**
 * Finds ports by their 5-character UN/LOCODE.
 *
 * @param locode - The UN/LOCODE of the port (e.g., 'SGKEP').
 * @returns Array of matching port objects.
 * @throws If the LOCODE format is invalid.
 *
 * @example
 * ```typescript
 * const [port] = await getPortByLocode('SGKEP');
 * console.log(port.name); // "Keppel - (East Singapore)"
 * ```
 */
export async function getPortByLocode(locode: string = ''): Promise<Port[]> {
    await loadData();
    const normalized = requireLocode(locode);
    const results = getLocodeIndex().get(normalized) || [];
    return copyPorts(results);
}

/**
 * Finds all ports in a given country.
 *
 * @param countryCode - ISO 3166-1 alpha-2 country code (e.g., 'SG'). Case-insensitive; surrounding whitespace is ignored.
 * @returns Array of matching port objects.
 * @throws If the country code is not a 2-letter string.
 *
 * @example
 * ```typescript
 * const ports = await getPortsByCountryCode('SG');
 * ```
 */
export async function getPortsByCountryCode(countryCode: string = ''): Promise<Port[]> {
    await loadData();
    const results = getCountryIndex().get(requireCountryCode(countryCode)) || [];
    return copyPorts(results);
}

/**
 * Searches for ports by name: case-, whitespace- and diacritic-insensitive substring match
 * against `name` and `alternate_name` (e.g. "são" matches "Sao ...").
 *
 * @param query - Search string. Surrounding whitespace is ignored.
 * @param options - See {@link SearchOptions}; set `fuzzy: true` for typo tolerance.
 * @returns Matching ports; empty for a blank or non-string query.
 *
 * @example
 * ```typescript
 * const results = await searchByName('rotterdam');
 * const typoTolerant = await searchByName('roterdam', { fuzzy: true, limit: 5 });
 * ```
 */
export async function searchByName(query: string = '', options: SearchOptions = {}): Promise<Port[]> {
    await loadData();
    const opts = requireOptions<SearchOptions>(options, 'search options', ['fuzzy', 'limit', 'offset']);
    if (opts.fuzzy !== undefined && typeof opts.fuzzy !== 'boolean') {
        throw new TypeError(`fuzzy must be a boolean. Received ${describeType(opts.fuzzy)}.`);
    }
    const page = normalizePage(opts);
    const folded = normalizeQuery(query);
    if (folded === null) return [];

    const data = getData();
    const names = getFoldedNames();

    if (!opts.fuzzy) {
        const results: Port[] = [];
        for (let i = 0; i < data.length; i++) {
            const { name, alternate } = names[i];
            if ((name !== null && name.includes(folded)) || (alternate !== null && alternate.includes(folded))) {
                results.push(data[i]);
            }
        }
        return copyPorts(paginate(results, page));
    }

    const ranked: Array<{ port: Port; rank: number }> = [];
    for (let i = 0; i < data.length; i++) {
        const { name, alternate } = names[i];
        const nameRank = name === null ? null : matchRank(folded, name, true);
        const altRank = alternate === null ? null : matchRank(folded, alternate, true);
        // Alternate-name matches rank just behind primary-name matches of the same kind.
        const rank = Math.min(nameRank ?? Infinity, altRank === null ? Infinity : altRank + 0.5);
        if (rank !== Infinity) ranked.push({ port: data[i], rank });
    }
    ranked.sort((a, b) => a.rank - b.rank || a.port.wpi_number - b.port.wpi_number);
    return copyPorts(paginate(ranked.map(r => r.port), page));
}

/**
 * Returns ports whose name starts with the given query, for autocomplete UIs.
 * Matching is case-, whitespace- and diacritic-insensitive.
 *
 * @param query - Partial search string. Surrounding whitespace is ignored.
 * @param options - See {@link AutocompleteOptions}.
 * @returns Up to `limit` (default 10) matching ports; empty for a blank or non-string query.
 */
export async function getAutocompleteSuggestions(query: string = '', options: AutocompleteOptions = {}): Promise<Port[]> {
    await loadData();
    const opts = requireOptions<AutocompleteOptions>(options, 'autocomplete options', ['limit', 'includeAlternateNames']);
    const { limit } = normalizePage({ limit: opts.limit }, 10, 100);
    if (opts.includeAlternateNames !== undefined && typeof opts.includeAlternateNames !== 'boolean') {
        throw new TypeError(`includeAlternateNames must be a boolean. Received ${describeType(opts.includeAlternateNames)}.`);
    }
    const folded = normalizeQuery(query);
    if (folded === null) return [];

    const data = getData();
    const names = getFoldedNames();
    const primary: Port[] = [];
    const alternate: Port[] = [];
    for (let i = 0; i < data.length && primary.length < limit; i++) {
        if (names[i].name?.startsWith(folded)) {
            primary.push(data[i]);
        } else if (opts.includeAlternateNames && alternate.length < limit && names[i].alternate?.startsWith(folded)) {
            alternate.push(data[i]);
        }
    }
    return copyPorts(primary.concat(alternate).slice(0, limit));
}

/**
 * Finds ports within a given radius of a geographic point.
 *
 * @param lat - Latitude in decimal degrees, in [-90, 90].
 * @param lon - Longitude in decimal degrees, in [-180, 180].
 * @param radius - Search radius (default 100), in `options.unit` (default km). Finite, >= 0.
 * @param options - See {@link NearbyOptions}.
 * @returns Matching ports annotated with `distance` (in `options.unit`), nearest first.
 * @throws If the coordinates, radius, or options are invalid.
 *
 * @example
 * ```typescript
 * const nearby = await findNearbyPorts(1.29, 103.85, 50);
 * const nearestFive = await findNearbyPorts(51.9, 4.1, 30, { unit: 'nm', limit: 5 });
 * ```
 */
export async function findNearbyPorts(lat: number, lon: number, radius: number = 100, options: NearbyOptions = {}): Promise<PortWithDistance[]> {
    await loadData();
    const point = requireCoordinates(lat, lon);
    const opts = requireOptions<NearbyOptions>(options, 'nearby options', ['unit', 'limit', 'filters']);
    const unit = requireUnit(opts.unit);
    const radiusKm = toKm(requireNumberInRange(radius, 'Radius', 0, Number.MAX_VALUE), unit);
    const { limit } = normalizePage({ limit: opts.limit });
    const matches = filterPredicate(normalizeFilters(opts.filters));

    const data = getData();
    const hits: Array<{ port: Port; km: number }> = [];
    for (const entry of getGeoData()) {
        const km = haversineDistance(point.lat, point.lon, entry.lat, entry.lon);
        if (km <= radiusKm && matches(data[entry.index])) {
            hits.push({ port: data[entry.index], km });
        }
    }

    hits.sort((a, b) => a.km - b.km || a.port.wpi_number - b.port.wpi_number);
    return hits.slice(0, limit === Infinity ? undefined : limit)
        .map(({ port, km }) => ({ ...copyPort(port), distance: roundDistance(km, unit) }));
}

/**
 * Finds the single nearest port to a geographic point, optionally constrained by filters.
 *
 * @param lat - Latitude in decimal degrees, in [-90, 90].
 * @param lon - Longitude in decimal degrees, in [-180, 180].
 * @param filters - Optional filters (e.g. minimum channel depth). See {@link PortFilters}.
 * @param options - See {@link NearestOptions} (maximum distance, unit).
 * @returns The nearest matching port with `distance` (in `options.unit`), or null if none
 *          matches (or none lies within the maximum distance).
 * @throws If the coordinates, filters, or options are invalid.
 *
 * @example
 * ```typescript
 * const nearest = await findNearestPort(1.35, 103.99);
 * const deepWithin200 = await findNearestPort(1.35, 103.99, { min_channel_depth_m: 15 }, { maxDistanceKm: 200 });
 * ```
 */
export async function findNearestPort(
    lat: number,
    lon: number,
    filters: PortFilters = {},
    options: NearestOptions = {}
): Promise<PortWithDistance | null> {
    await loadData();
    const point = requireCoordinates(lat, lon);
    const opts = requireOptions<NearestOptions>(options, 'nearest options', ['maxDistance', 'maxDistanceKm', 'unit']);
    const unit = requireUnit(opts.unit);
    const maxKm = opts.maxDistance !== undefined
        ? toKm(requireNumberInRange(opts.maxDistance, 'maxDistance', 0, Number.MAX_VALUE), unit)
        : opts.maxDistanceKm !== undefined
            ? requireNumberInRange(opts.maxDistanceKm, 'maxDistanceKm', 0, Number.MAX_VALUE)
            : Infinity;

    let nearest: Port | null = null;
    let nearestKm = Infinity;
    for (const port of applyFilters(normalizeFilters(filters))) {
        const km = haversineDistance(point.lat, point.lon, port.latitude, port.longitude);
        if (km < nearestKm) {
            nearestKm = km;
            nearest = port;
        }
    }

    if (!nearest || nearestKm > maxKm) return null;
    return { ...copyPort(nearest), distance: roundDistance(nearestKm, unit) };
}

/**
 * Finds ports matching a combination of filters (AND logic).
 *
 * @param filters - Filter criteria. See {@link PortFilters}.
 * @param options - Pagination and sorting. See {@link ListOptions}.
 * @returns Matching ports.
 * @throws If a filter or option is unrecognized or has the wrong type or range.
 *
 * @example
 * ```typescript
 * const ports = await findPorts({ country_code: 'NL', harbor_size: 'Large' });
 * const deepest = await findPorts({ region: 'Netherlands' }, { sortBy: 'channel_depth_m', order: 'desc', limit: 5 });
 * const withCranes = await findPorts({ flags: { crane_container: true }, ranges: { max_vessel_length_m: { min: 300 } } });
 * ```
 */
export async function findPorts(filters: PortFilters = {}, options: ListOptions = {}): Promise<Port[]> {
    await loadData();
    const normalized = normalizeFilters(filters);
    const opts = requireOptions<ListOptions>(options, 'list options', ['limit', 'offset', 'sortBy', 'order']);
    const page = normalizePage(opts);
    const matches = applyFilters(normalized);
    const sorted = opts.sortBy === undefined && opts.order === undefined ? matches : sortPorts(matches, opts);
    return copyPorts(paginate(sorted, page));
}

/**
 * Counts ports matching a combination of filters.
 *
 * @param filters - Filter criteria. See {@link PortFilters}.
 * @returns Number of matching ports.
 * @throws If a filter key is unrecognized or a filter value has the wrong type or range.
 */
export async function getPortCount(filters: PortFilters = {}): Promise<number> {
    await loadData();
    return applyFilters(normalizeFilters(filters)).length;
}

/**
 * Looks up multiple ports by their UN/LOCODEs in a single call.
 *
 * Some LOCODEs are shared by several ports; for those, the port with the lowest
 * WPI number is returned. Use {@link lookupPorts} to see which inputs were ambiguous
 * or unresolved, and {@link getPortsByWpiNumbers} to select a specific port.
 *
 * @param locodes - Array of UN/LOCODEs. Case-insensitive; whitespace is ignored.
 * @returns Array of port objects (or null for codes with no match, including non-string entries),
 *          same order and length as input.
 * @throws If `locodes` is not an array.
 */
export async function getMultiplePorts(locodes: string[] = []): Promise<(Port | null)[]> {
    await loadData();
    requireArray(locodes, 'locodes');
    return locodes.map(code => {
        const port = resolveLocode(code);
        return port ? copyPort(port) : null;
    });
}

/**
 * Looks up multiple ports and reports, for each input, whether it resolved to exactly one
 * port, to several ports (an ambiguous LOCODE), or to none.
 *
 * @param identifiers - UN/LOCODE strings (case-insensitive; whitespace ignored) and/or WPI numbers.
 * @returns One {@link LocodeLookupResult} per input, same order and length as input.
 * @throws If `identifiers` is not an array.
 *
 * @example
 * ```typescript
 * const [result] = await lookupPorts(['ISFAS']);
 * result.status;     // 'ambiguous'
 * result.candidates; // [450, 453]
 * ```
 */
export async function lookupPorts(identifiers: Array<string | number> = []): Promise<LocodeLookupResult[]> {
    await loadData();
    requireArray(identifiers, 'identifiers');
    return identifiers.map(input => {
        const resolution = resolveIdentifier(input);
        return { ...resolution, port: resolution.port ? copyPort(resolution.port) : null };
    });
}

/**
 * Looks up a port by its NGA World Port Index number, the dataset's stable unique key.
 * Use this to select a specific port when a LOCODE is shared by several ports.
 *
 * @param wpiNumber - WPI number (e.g. 450). Not always an integer (e.g. 9510.1).
 * @returns The port, or null if no port has this WPI number.
 * @throws If `wpiNumber` is not a positive finite number.
 *
 * @example
 * ```typescript
 * const port = await getPortByWpiNumber(450);
 * ```
 */
export async function getPortByWpiNumber(wpiNumber: number): Promise<Port | null> {
    await loadData();
    if (!isValidWpiNumber(wpiNumber)) {
        throw new TypeError(`WPI number must be a positive finite number. Received ${describeType(wpiNumber)}${typeof wpiNumber === 'number' ? ` (${wpiNumber})` : ''}.`);
    }
    const port = getWpiIndex().get(wpiNumber);
    return port ? copyPort(port) : null;
}

/**
 * Looks up multiple ports by WPI number in a single call.
 *
 * @param wpiNumbers - Array of WPI numbers.
 * @returns Array of ports (or null for unknown or invalid entries), same order and length as input.
 * @throws If `wpiNumbers` is not an array.
 */
export async function getPortsByWpiNumbers(wpiNumbers: number[] = []): Promise<(Port | null)[]> {
    await loadData();
    requireArray(wpiNumbers, 'wpiNumbers');
    const index = getWpiIndex();
    return wpiNumbers.map(n => {
        const port = isValidWpiNumber(n) ? index.get(n) : undefined;
        return port ? copyPort(port) : null;
    });
}

/**
 * Computes the great-circle distance in kilometers between two ports.
 *
 * @param locode1 - UN/LOCODE of the first port.
 * @param locode2 - UN/LOCODE of the second port.
 *
 * If a LOCODE is shared by several ports, the port with the lowest WPI number is used
 * (see {@link lookupPorts}).
 *
 * @param options - `unit`: 'km' (default), 'nm' or 'mi'.
 * @returns Distance (2 decimal places), or null if either port isn't found (including non-string input).
 */
export async function calculateDistance(locode1: string, locode2: string, options: DistanceOptions = {}): Promise<number | null> {
    await loadData();
    const { unit } = requireOptions<DistanceOptions>(options, 'distance options', ['unit']);
    const resolvedUnit = requireUnit(unit);
    const a = resolveLocode(locode1);
    const b = resolveLocode(locode2);
    if (!a || !b) return null;
    return roundDistance(haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude), resolvedUnit);
}

/**
 * Computes a full pairwise distance matrix for a set of ports.
 *
 * Inputs are normalized and deduplicated. LOCODEs shared by several ports use the port with
 * the lowest WPI number and are reported in `ambiguous`; inputs with no match are reported
 * in `unresolved`. Distances use the same 2-decimal precision as {@link calculateDistance}.
 *
 * @param locodes - Array of UN/LOCODEs.
 * @param options - See {@link DistanceMatrixOptions}.
 * @returns A {@link DistanceMatrix} with distances in kilometers.
 * @throws If `locodes` is not an array, or has more distinct entries than `maxPorts`.
 *
 * @example
 * ```typescript
 * const { distances, unresolved } = await calculateDistanceMatrix(['SGKEP', 'NLRTM', 'XXXXX']);
 * distances.SGKEP.NLRTM; // km
 * unresolved;            // ['XXXXX']
 * ```
 */
export async function calculateDistanceMatrix(
    locodes: string[] = [],
    options: DistanceMatrixOptions = {}
): Promise<DistanceMatrix> {
    await loadData();
    requireArray(locodes, 'locodes');
    const opts = requireOptions<DistanceMatrixOptions>(options, 'matrix options', ['maxPorts', 'unit']);
    const unit = requireUnit(opts.unit);
    const maxPorts = opts.maxPorts ?? DEFAULT_MATRIX_MAX_PORTS;
    if (!Number.isInteger(maxPorts) || maxPorts < 1) {
        throw new RangeError(`maxPorts must be a positive integer. Received ${String(maxPorts)}.`);
    }

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const input of locodes) {
        const key = normalizeLocode(input) ?? String(input);
        if (!seen.has(key)) {
            seen.add(key);
            unique.push(key);
        }
    }
    if (unique.length > maxPorts) {
        throw new RangeError(
            `calculateDistanceMatrix accepts at most ${maxPorts} distinct LOCODEs; received ${unique.length}. ` +
            'Pass a larger options.maxPorts to raise the limit.'
        );
    }

    const resolved: Array<{ code: string; port: Port }> = [];
    const unresolved: string[] = [];
    const ambiguous: AmbiguousLocode[] = [];

    for (const code of unique) {
        const candidates = locodeCandidates(code);
        if (candidates.length === 0) {
            unresolved.push(code);
            continue;
        }
        if (candidates.length > 1) {
            ambiguous.push({ locode: code, wpi_numbers: candidates.map(p => p.wpi_number) });
        }
        resolved.push({ code, port: candidates[0] });
    }

    const ports = resolved.map(({ code, port }) => ({ locode: code, wpi_number: port.wpi_number, name: port.name }));
    // Null-prototype objects: keys are user-supplied codes, so avoid any
    // chance of writing through to Object.prototype (e.g. "__proto__").
    const distances: Record<string, Record<string, number>> = Object.create(null);

    for (const a of resolved) {
        distances[a.code] = Object.create(null);
    }
    for (let i = 0; i < resolved.length; i++) {
        const a = resolved[i];
        distances[a.code][a.code] = 0;
        for (let j = i + 1; j < resolved.length; j++) {
            const b = resolved[j];
            const km = roundDistance(haversineDistance(a.port.latitude, a.port.longitude, b.port.latitude, b.port.longitude), unit);
            distances[a.code][b.code] = km;
            distances[b.code][a.code] = km;
        }
    }

    return { ports, distances, unresolved, ambiguous };
}

/**
 * Validates whether a string is a syntactically well-formed UN/LOCODE that exists in the dataset.
 *
 * @param code - The code to validate.
 * @returns True if the code exists in the dataset.
 */
export async function validateLocode(code: string = ''): Promise<boolean> {
    await loadData();
    const normalized = normalizeLocode(code);
    if (normalized === null || !LOCODE_PATTERN.test(normalized)) return false;
    return getLocodeIndex().has(normalized);
}

/**
 * Returns provenance and version information for the bundled dataset.
 * Does not decompress the dataset.
 *
 * @returns A {@link DataInfo} object.
 *
 * @example
 * ```typescript
 * const info = await getDataInfo();
 * console.log(info.edition);      // "April 2025"
 * console.log(info.record_count); // 3802
 * ```
 */
export async function getDataInfo(): Promise<DataInfo> {
    return { ...portsMeta, library_version: VERSION };
}
