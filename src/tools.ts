/**
 * @module seaport-data-js/tools
 *
 * JSON Schema tool definitions for every seaport-data-js function, for LLM tool calling
 * (Anthropic tool use, OpenAI function calling, Vercel AI SDK, LangChain, ...), plus
 * {@link callPortTool} to execute a tool call against the library.
 *
 * Schemas are strict (`additionalProperties: false`) and bounded: coordinates are range-checked,
 * strings have patterns and length limits, arrays have `maxItems`, and list results default to
 * small limits so tool responses stay compact. The library re-validates every argument at runtime.
 *
 * This entry point does not load the port dataset: pass the core module to {@link callPortTool}.
 *
 * @example
 * ```typescript
 * import * as seaports from 'seaport-data-js';
 * import { portTools, callPortTool } from 'seaport-data-js/tools';
 *
 * // Anthropic tool use
 * const response = await anthropic.messages.create({
 *     model: 'claude-opus-5-5',
 *     max_tokens: 1024,
 *     messages,
 *     tools: portTools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })),
 * });
 * for (const block of response.content) {
 *     if (block.type === 'tool_use') {
 *         const result = await callPortTool(seaports, block.name, block.input as Record<string, unknown>);
 *     }
 * }
 *
 * // OpenAI function calling
 * const tools = portTools.map(t => ({ type: 'function', function: t }));
 * ```
 */

import type * as SeaportApi from './index.js';
import { BOOLEAN_PORT_FIELDS, NUMERIC_PORT_FIELDS, SORT_FIELDS } from './types.js';

/** The subset of JSON Schema used by these tool definitions. */
export interface JsonSchema {
    type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null'
        | Array<'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null'>;
    description?: string;
    enum?: Array<string | number | boolean | null>;
    default?: unknown;
    minimum?: number;
    maximum?: number;
    exclusiveMinimum?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    items?: JsonSchema;
    minItems?: number;
    maxItems?: number;
    properties?: Record<string, JsonSchema>;
    required?: string[];
    additionalProperties?: boolean | JsonSchema;
    propertyNames?: JsonSchema;
    minProperties?: number;
    maxProperties?: number;
    anyOf?: JsonSchema[];
}

/** A tool definition: name, description and a strict JSON Schema for its arguments. */
export interface ToolDefinition {
    name: string;
    description: string;
    parameters: JsonSchema & {
        type: 'object';
        properties: Record<string, JsonSchema>;
        required: string[];
        additionalProperties: false;
    };
}

// ----------------------------------------------------------------------------
// Shared schema fragments
// ----------------------------------------------------------------------------

/** Default page size applied by {@link callPortTool} to list tools. */
export const TOOL_DEFAULT_LIMIT = 20;
/** Largest page size the list tools accept. */
export const TOOL_MAX_LIMIT = 100;

const locode = (description: string): JsonSchema => ({
    type: 'string', description, minLength: 5, maxLength: 6, pattern: '^[A-Za-z]{2} ?[A-Za-z0-9]{3}$'
});
const countryCode: JsonSchema = {
    type: 'string', description: '2-letter ISO 3166-1 alpha-2 country code, e.g. "SG", "NL", "US"',
    minLength: 2, maxLength: 2, pattern: '^[A-Za-z]{2}$'
};
const wpiNumber: JsonSchema = {
    type: 'number', exclusiveMinimum: 0,
    description: 'NGA World Port Index number (stable unique port ID; not always an integer, e.g. 9510.1)'
};
const identifier: JsonSchema = {
    anyOf: [locode('UN/LOCODE'), wpiNumber],
    description: 'A UN/LOCODE string (e.g. "NLRTM") or a WPI number (e.g. 450)'
};
const lat: JsonSchema = { type: 'number', minimum: -90, maximum: 90, description: 'Latitude in decimal degrees' };
const lon: JsonSchema = { type: 'number', minimum: -180, maximum: 180, description: 'Longitude in decimal degrees' };
const unit: JsonSchema = {
    type: 'string', enum: ['km', 'nm', 'mi'], default: 'km',
    description: 'Distance unit for distance inputs and outputs: kilometres, nautical miles, or statute miles'
};
const triState = (description: string): JsonSchema => ({
    type: ['boolean', 'null'],
    description: `${description} true = recorded as present; false = recorded as absent; null = only ports where it is unknown. Omit to not filter.`
});
const text = (description: string): JsonSchema => ({ type: 'string', minLength: 1, maxLength: 100, description });
const limit = (fallback: number = TOOL_DEFAULT_LIMIT, max: number = TOOL_MAX_LIMIT): JsonSchema => ({
    type: 'integer', minimum: 1, maximum: max, default: fallback, description: `Maximum number of results (default ${fallback})`
});
const offset: JsonSchema = { type: 'integer', minimum: 0, maximum: 100000, default: 0, description: 'Number of results to skip, for pagination' };
const distance = (description: string, fallback?: number): JsonSchema => ({
    type: 'number', minimum: 0, maximum: 40000, description, ...(fallback === undefined ? {} : { default: fallback })
});

/** Filter properties shared by every search tool; see PortFilters. */
const FILTER_PROPERTIES: Record<string, JsonSchema> = {
    country_code: countryCode,
    harbor_size: { type: 'string', enum: ['Very Small', 'Small', 'Medium', 'Large'], description: 'Harbor size' },
    harbor_type: text('Harbor type, e.g. "Coastal (Natural)", "River Natural", "Open Roadstead"'),
    harbor_use: { type: 'string', enum: ['Cargo', 'Ferry', 'Fishing', 'Military'], description: 'Harbor use (sparse: most ports have none recorded)' },
    shelter_afforded: { type: 'string', enum: ['None', 'Poor', 'Fair', 'Good', 'Excellent'], description: 'Shelter afforded' },
    region: text('Exact NGA region name; list valid values with getRegions'),
    water_body: text('Exact body of water; list valid values with getWaterBodies'),
    repairs: { type: 'string', enum: ['None', 'Emergency Only', 'Limited', 'Moderate', 'Major'], description: 'Repair capability' },
    dry_dock: { type: 'string', enum: ['None', 'Small', 'Medium', 'Large'], description: 'Exact dry dock capacity' },
    railway: { type: 'string', enum: ['None', 'Small', 'Medium', 'Large'], description: 'Exact railway capacity' },
    min_channel_depth_m: { type: 'number', minimum: 0, maximum: 100, description: 'Minimum channel depth in metres. Ports with unknown depth are excluded.' },
    has_pilotage: triState('Pilotage availability.'),
    has_container_facility: triState('Container handling facility.'),
    has_dry_dock: triState('Dry dock (any capacity).'),
    flags: {
        type: 'object',
        description: 'Exact true/false/null match on any boolean port field, e.g. {"crane_container": true, "supply_fuel_oil": true}. null matches only ports where the field is unknown.',
        propertyNames: { enum: [...BOOLEAN_PORT_FIELDS] },
        additionalProperties: { type: ['boolean', 'null'] },
        maxProperties: 20
    },
    ranges: {
        type: 'object',
        description: 'Inclusive numeric ranges on measurement fields, e.g. {"max_vessel_length_m": {"min": 300}}. Ports with unknown values are excluded.',
        propertyNames: { enum: [...NUMERIC_PORT_FIELDS] },
        additionalProperties: {
            type: 'object',
            properties: { min: { type: 'number' }, max: { type: 'number' } },
            additionalProperties: false,
            minProperties: 1
        },
        maxProperties: NUMERIC_PORT_FIELDS.length
    }
};
const FILTER_KEYS = Object.keys(FILTER_PROPERTIES);

function tool(toolName: string, description: string, properties: Record<string, JsonSchema>, required: string[] = []): ToolDefinition {
    return { name: toolName, description, parameters: { type: 'object', properties, required, additionalProperties: false } };
}

// ----------------------------------------------------------------------------
// Tool definitions
// ----------------------------------------------------------------------------

/** One tool per public library function. */
export const portTools: ToolDefinition[] = [
    tool('getPortByLocode',
        'Look up seaports by 5-character UN/LOCODE (e.g. "SGKEP" Keppel/Singapore, "NLRTM" Rotterdam). Returns full port details. A few LOCODEs are shared by several ports, so the result is a list.',
        { locode: locode('UN/LOCODE, e.g. "NLRTM"') }, ['locode']),
    tool('getPortByWpiNumber',
        'Look up a single seaport by its NGA World Port Index number. Use this to pick one port when a LOCODE is shared by several.',
        { wpi_number: wpiNumber }, ['wpi_number']),
    tool('lookupPorts',
        'Resolve several UN/LOCODEs and/or WPI numbers at once. Reports for each input whether it resolved to one port, to several (ambiguous LOCODE), or to none.',
        { identifiers: { type: 'array', items: identifier, minItems: 1, maxItems: TOOL_MAX_LIMIT, description: 'LOCODEs and/or WPI numbers' } },
        ['identifiers']),
    tool('getMultiplePorts',
        'Look up several ports by UN/LOCODE at once. Returns one port (or null) per input, in order. Prefer lookupPorts to also see ambiguous and unresolved inputs.',
        { locodes: { type: 'array', items: locode('UN/LOCODE'), minItems: 1, maxItems: TOOL_MAX_LIMIT, description: 'UN/LOCODEs' } },
        ['locodes']),
    tool('getPortsByWpiNumbers',
        'Look up several ports by WPI number at once. Returns one port (or null) per input, in order.',
        { wpi_numbers: { type: 'array', items: wpiNumber, minItems: 1, maxItems: TOOL_MAX_LIMIT, description: 'WPI numbers' } },
        ['wpi_numbers']),
    tool('getPortsByCountryCode',
        'List seaports in a country (paginated).',
        { country_code: countryCode, limit: limit(), offset }, ['country_code']),
    tool('searchByName',
        'Search seaports by name or alternate name (case- and accent-insensitive substring match). Set fuzzy=true to tolerate typos; results are then ranked by relevance.',
        { query: text('Search text, e.g. "rotterdam"'), fuzzy: { type: 'boolean', default: false, description: 'Tolerate typos and rank by relevance' }, limit: limit(), offset },
        ['query']),
    tool('getAutocompleteSuggestions',
        'Suggest seaports whose name starts with the given text.',
        {
            query: text('Partial port name'),
            limit: limit(10, 20),
            include_alternate_names: { type: 'boolean', default: false, description: 'Also match the start of alternate names' }
        },
        ['query']),
    tool('findNearbyPorts',
        'Find seaports within a radius of a geographic point, nearest first, optionally filtered.',
        { lat, lon, radius: distance('Search radius (in unit)', 100), unit, limit: limit(), ...FILTER_PROPERTIES },
        ['lat', 'lon']),
    tool('findNearestPort',
        'Find the single nearest seaport to a geographic point, optionally filtered (e.g. minimum channel depth, container facility) and within a maximum distance.',
        { lat, lon, max_distance: distance('Ignore ports farther than this (in unit)'), unit, ...FILTER_PROPERTIES },
        ['lat', 'lon']),
    tool('findPorts',
        'Find seaports matching filters (AND logic): country, region, water body, harbor size/type, depths, vessel-size ranges, facilities and services. Paginated and sortable.',
        {
            ...FILTER_PROPERTIES, limit: limit(), offset,
            sort_by: { type: 'string', enum: [...SORT_FIELDS], default: 'wpi_number', description: 'Sort field (unknown values sort last)' },
            order: { type: 'string', enum: ['asc', 'desc'], default: 'asc', description: 'Sort direction' }
        }),
    tool('getPortCount',
        'Count seaports matching filters (same filters as findPorts).',
        { ...FILTER_PROPERTIES }),
    tool('findPortsInBoundingBox',
        'Find seaports inside a latitude/longitude box. If west > east the box crosses the antimeridian.',
        {
            south: { ...lat, description: 'Southern edge latitude' }, west: { ...lon, description: 'Western edge longitude' },
            north: { ...lat, description: 'Northern edge latitude' }, east: { ...lon, description: 'Eastern edge longitude' },
            limit: limit(), offset, ...FILTER_PROPERTIES
        },
        ['south', 'west', 'north', 'east']),
    tool('findPortsNearRoute',
        'Find seaports within a distance of a route through waypoints (straight great-circle segments: geometric proximity only, NOT navigable sea routing).',
        {
            waypoints: {
                type: 'array', minItems: 1, maxItems: 50, description: 'Route waypoints in order',
                items: { type: 'object', properties: { lat, lon }, required: ['lat', 'lon'], additionalProperties: false }
            },
            max_distance: distance('Maximum distance from the route (in unit)'),
            unit,
            sort_by: { type: 'string', enum: ['route', 'distance'], default: 'route', description: 'Order by position along the route, or by distance from it' },
            limit: limit(),
            ...FILTER_PROPERTIES
        },
        ['waypoints', 'max_distance']),
    tool('findPortsForVessel',
        'Find seaports that can accommodate a vessel. Checks max vessel length/beam/draft, channel depth vs draft, and required facilities; each check is pass, fail, or unknown (no data). Incompatible ports are excluded.',
        {
            length_m: { type: 'number', exclusiveMinimum: 0, maximum: 500, description: 'Vessel length overall (m)' },
            beam_m: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Vessel beam (m)' },
            draft_m: { type: 'number', exclusiveMinimum: 0, maximum: 40, description: 'Vessel draft (m)' },
            under_keel_clearance_m: { type: 'number', minimum: 0, maximum: 10, default: 0, description: 'Extra clearance added to the draft for the channel-depth check (m)' },
            require_container_facility: { type: 'boolean', description: 'Port must have container handling' },
            require_dry_dock: { type: 'boolean', description: 'Port must have a dry dock' },
            require_pilotage: { type: 'boolean', description: 'Port must have pilotage available' },
            include_unknown: { type: 'boolean', default: true, description: 'Include ports where some check has no data' },
            limit: limit(), offset,
            ...FILTER_PROPERTIES
        }),
    tool('comparePorts',
        'Compare 1-10 seaports side by side: location, vessel dimensions, depths, harbor characteristics, facilities, services and repairs. Each field reports the values and whether they differ.',
        { identifiers: { type: 'array', items: identifier, minItems: 1, maxItems: 10, description: 'LOCODEs and/or WPI numbers' } },
        ['identifiers']),
    tool('findAlternativePorts',
        'Find nearby substitute ports for a reference port, nearest first, with the capability differences from the reference.',
        {
            reference: identifier,
            radius: distance('Search radius around the reference port (in unit)', 200),
            unit,
            min_channel_depth_m: { type: 'number', minimum: 0, maximum: 100, description: 'Minimum channel depth (m) for alternatives' },
            limit: limit(10, 50),
            ...FILTER_PROPERTIES
        },
        ['reference']),
    tool('calculateDistance',
        'Great-circle (straight-line) distance between two seaports by UN/LOCODE. Not a sailing distance.',
        { locode1: locode('UN/LOCODE of the first port'), locode2: locode('UN/LOCODE of the second port'), unit },
        ['locode1', 'locode2']),
    tool('calculateDistanceMatrix',
        'Pairwise great-circle distances between up to 25 seaports. Reports unresolved and ambiguous LOCODEs.',
        { locodes: { type: 'array', items: locode('UN/LOCODE'), minItems: 1, maxItems: 25, description: 'UN/LOCODEs' }, unit },
        ['locodes']),
    tool('getPortLocalTime',
        'Get the local date, time and UTC offset at a seaport (daylight saving included), now or at a given instant. Useful for local arrival times.',
        {
            identifier,
            date: {
                type: 'string', maxLength: 40,
                description: 'Instant to convert: ISO 8601 with "Z" or a UTC offset, e.g. "2026-07-01T12:00:00Z". Default: now'
            }
        },
        ['identifier']),
    tool('getPortStatsByCountry',
        'Aggregate statistics for a country: counts by harbor size/type, depth and vessel-size ranges, and facility/service coverage (present/absent/unknown).',
        { country_code: countryCode }, ['country_code']),
    tool('getPortStatsByRegion',
        'Aggregate statistics for an NGA region (exact name from getRegions).',
        { region: text('Exact region name') }, ['region']),
    tool('getPortStatsByWaterBody',
        'Aggregate statistics for a body of water (exact name from getWaterBodies).',
        { water_body: text('Exact water body name') }, ['water_body']),
    tool('getCountries',
        'List every country that has seaports, with ISO code, name and port count.',
        {}),
    tool('getRegions',
        'List NGA region names (valid values for the region filter), optionally for one country.',
        { country_code: countryCode, limit: limit(50), offset }),
    tool('getWaterBodies',
        'List bodies of water (valid values for the water_body filter), optionally for one country.',
        { country_code: countryCode, limit: limit(50), offset }),
    tool('validateLocode',
        'Check whether a UN/LOCODE is well-formed and exists in the seaport dataset.',
        { code: { type: 'string', minLength: 1, maxLength: 10, description: 'The code to validate' } }, ['code']),
    tool('getDataInfo',
        'Get the dataset source, edition, generation date, record count and library version.',
        {})
];

// ----------------------------------------------------------------------------
// Execution
// ----------------------------------------------------------------------------

type Args = Record<string, unknown>;
type Api = typeof SeaportApi;
type Adapter = (api: Api, args: Args) => Promise<unknown>;
type Unit = SeaportApi.DistanceUnit | undefined;

/** Splits flat tool arguments into PortFilters and the remaining arguments. */
function splitFilters(args: Args): { filters: SeaportApi.PortFilters; rest: Args } {
    const filters: Args = {};
    const rest: Args = {};
    for (const [key, value] of Object.entries(args)) {
        (FILTER_KEYS.includes(key) ? filters : rest)[key] = value;
    }
    return { filters: filters as SeaportApi.PortFilters, rest };
}

const num = (value: unknown): number | undefined => value as number | undefined;
const bool = (value: unknown): boolean | undefined => value as boolean | undefined;
const pageLimit = (value: unknown, fallback: number = TOOL_DEFAULT_LIMIT): number => (value as number | undefined) ?? fallback;

const adapters: Record<string, Adapter> = {
    getPortByLocode: (api, a) => api.getPortByLocode(a.locode as string),
    getPortByWpiNumber: (api, a) => api.getPortByWpiNumber(a.wpi_number as number),
    lookupPorts: (api, a) => api.lookupPorts(a.identifiers as Array<string | number>),
    getMultiplePorts: (api, a) => api.getMultiplePorts(a.locodes as string[]),
    getPortsByWpiNumbers: (api, a) => api.getPortsByWpiNumbers(a.wpi_numbers as number[]),
    getPortsByCountryCode: (api, a) => api.findPorts(
        { country_code: a.country_code as string },
        { limit: pageLimit(a.limit), offset: num(a.offset) }),
    searchByName: (api, a) => api.searchByName(a.query as string,
        { fuzzy: bool(a.fuzzy), limit: pageLimit(a.limit), offset: num(a.offset) }),
    getAutocompleteSuggestions: (api, a) => api.getAutocompleteSuggestions(a.query as string,
        { limit: num(a.limit), includeAlternateNames: bool(a.include_alternate_names) }),
    findNearbyPorts: (api, a) => {
        const { filters, rest } = splitFilters(a);
        return api.findNearbyPorts(rest.lat as number, rest.lon as number, num(rest.radius) ?? 100,
            { unit: rest.unit as Unit, limit: pageLimit(rest.limit), filters });
    },
    findNearestPort: (api, a) => {
        const { filters, rest } = splitFilters(a);
        return api.findNearestPort(rest.lat as number, rest.lon as number, filters,
            { maxDistance: num(rest.max_distance), unit: rest.unit as Unit });
    },
    findPorts: (api, a) => {
        const { filters, rest } = splitFilters(a);
        return api.findPorts(filters, {
            limit: pageLimit(rest.limit), offset: num(rest.offset),
            sortBy: rest.sort_by as SeaportApi.SortField | undefined, order: rest.order as 'asc' | 'desc' | undefined
        });
    },
    getPortCount: (api, a) => api.getPortCount(a as SeaportApi.PortFilters),
    findPortsInBoundingBox: (api, a) => {
        const { filters, rest } = splitFilters(a);
        return api.findPortsInBoundingBox(
            { south: rest.south as number, west: rest.west as number, north: rest.north as number, east: rest.east as number },
            { filters, limit: pageLimit(rest.limit), offset: num(rest.offset) });
    },
    findPortsNearRoute: (api, a) => {
        const { filters, rest } = splitFilters(a);
        return api.findPortsNearRoute(rest.waypoints as SeaportApi.Waypoint[], rest.max_distance as number, {
            unit: rest.unit as Unit, sortBy: rest.sort_by as 'route' | 'distance' | undefined,
            limit: pageLimit(rest.limit), filters
        });
    },
    findPortsForVessel: (api, a) => {
        const { filters, rest } = splitFilters(a);
        const vessel: SeaportApi.VesselSpec = {};
        if (rest.length_m !== undefined) vessel.length_m = rest.length_m as number;
        if (rest.beam_m !== undefined) vessel.beam_m = rest.beam_m as number;
        if (rest.draft_m !== undefined) vessel.draft_m = rest.draft_m as number;
        return api.findPortsForVessel(vessel, {
            require: {
                container_facility: bool(rest.require_container_facility),
                dry_dock: bool(rest.require_dry_dock),
                pilotage: bool(rest.require_pilotage)
            },
            underKeelClearance_m: num(rest.under_keel_clearance_m),
            includeUnknown: bool(rest.include_unknown),
            limit: pageLimit(rest.limit),
            offset: num(rest.offset),
            filters
        });
    },
    comparePorts: (api, a) => api.comparePorts(a.identifiers as Array<string | number>),
    findAlternativePorts: (api, a) => {
        const { filters, rest } = splitFilters(a);
        return api.findAlternativePorts(rest.reference as string | number, {
            radius: num(rest.radius), unit: rest.unit as Unit,
            min_channel_depth_m: num(rest.min_channel_depth_m), limit: num(rest.limit), filters
        });
    },
    calculateDistance: (api, a) => api.calculateDistance(a.locode1 as string, a.locode2 as string, { unit: a.unit as Unit }),
    calculateDistanceMatrix: (api, a) => api.calculateDistanceMatrix(a.locodes as string[], { maxPorts: 25, unit: a.unit as Unit }),
    getPortLocalTime: (api, a) => api.getPortLocalTime(a.identifier as string | number, a.date as string | undefined),
    getPortStatsByCountry: (api, a) => api.getPortStatsByCountry(a.country_code as string),
    getPortStatsByRegion: (api, a) => api.getPortStatsByRegion(a.region as string),
    getPortStatsByWaterBody: (api, a) => api.getPortStatsByWaterBody(a.water_body as string),
    getCountries: api => api.getCountries(),
    getRegions: (api, a) => api.getRegions(
        { country_code: a.country_code as string | undefined, limit: pageLimit(a.limit, 50), offset: num(a.offset) }),
    getWaterBodies: (api, a) => api.getWaterBodies(
        { country_code: a.country_code as string | undefined, limit: pageLimit(a.limit, 50), offset: num(a.offset) }),
    validateLocode: (api, a) => api.validateLocode(a.code as string),
    getDataInfo: api => api.getDataInfo()
};

const toolsByName = new Map(portTools.map(t => [t.name, t]));

/**
 * Executes a tool call from an LLM against the library.
 *
 * Checks the tool name, rejects unknown or missing arguments (mirroring the schema's
 * `additionalProperties: false` and `required`), applies bounded default page sizes, and maps
 * the flat tool arguments onto the library function's signature. All values are then validated
 * by the library itself, which throws descriptive errors suitable for returning to the model.
 *
 * @param api - The seaport-data-js module (e.g. `import * as seaports from 'seaport-data-js'`).
 * @param name - Tool name, as in {@link portTools}.
 * @param args - The tool call's arguments object.
 * @returns The library function's result.
 * @throws If the tool or an argument is unknown, a required argument is missing, or a value is invalid.
 */
export async function callPortTool(api: Api, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const definition = toolsByName.get(name);
    const adapter = Object.prototype.hasOwnProperty.call(adapters, name) ? adapters[name] : undefined;
    if (!definition || !adapter) {
        throw new Error(`Unknown tool '${String(name)}'. Available tools: ${portTools.map(t => t.name).join(', ')}`);
    }
    if (typeof args !== 'object' || args === null || Array.isArray(args)) {
        throw new TypeError(`Arguments for '${name}' must be an object.`);
    }
    const { properties, required } = definition.parameters;
    for (const key of Object.keys(args)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key)) {
            throw new Error(`Unknown argument '${key}' for tool '${name}'. Allowed: ${Object.keys(properties).join(', ') || '(none)'}`);
        }
    }
    for (const key of required) {
        if (args[key] === undefined) throw new Error(`Missing required argument '${key}' for tool '${name}'.`);
    }
    return adapter(api, args);
}
