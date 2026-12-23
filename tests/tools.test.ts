import * as seaports from '../src/index';
import { portTools, callPortTool, TOOL_DEFAULT_LIMIT, type JsonSchema } from '../src/tools';

const walk = (schema: JsonSchema, visit: (s: JsonSchema, path: string) => void, path = '') => {
    visit(schema, path);
    for (const [key, child] of Object.entries(schema.properties ?? {})) walk(child, visit, `${path}.${key}`);
    if (schema.items) walk(schema.items, visit, `${path}[]`);
    if (typeof schema.additionalProperties === 'object') walk(schema.additionalProperties, visit, `${path}{}`);
    for (const option of schema.anyOf ?? []) walk(option, visit, `${path}|`);
};

describe('tool definitions', () => {
    test('there is one uniquely named tool per public async function', () => {
        const names = portTools.map(t => t.name);
        expect(new Set(names).size).toBe(names.length);
        const exportedFunctions = Object.entries(seaports)
            .filter(([, value]) => typeof value === 'function')
            .map(([name]) => name)
            .sort();
        expect([...names].sort()).toEqual(exportedFunctions);
    });

    test('every object schema is closed and every array is bounded', () => {
        for (const t of portTools) {
            expect(t.parameters.additionalProperties).toBe(false);
            walk(t.parameters, (schema, path) => {
                if (schema.type === 'object' && schema.properties) {
                    expect({ tool: t.name, path, closed: schema.additionalProperties === false })
                        .toEqual({ tool: t.name, path, closed: true });
                }
                if (schema.type === 'array') expect(schema.maxItems).toBeGreaterThan(0);
                if (schema.type === 'string' && !schema.enum) expect(schema.maxLength).toBeGreaterThan(0);
            });
            for (const key of t.parameters.required) expect(t.parameters.properties).toHaveProperty(key);
        }
    });

    test('coordinates are bounded', () => {
        const nearby = portTools.find(t => t.name === 'findNearbyPorts')!.parameters.properties;
        expect(nearby.lat).toMatchObject({ minimum: -90, maximum: 90 });
        expect(nearby.lon).toMatchObject({ minimum: -180, maximum: 180 });
    });

    test('definitions are plain JSON', () => {
        expect(JSON.parse(JSON.stringify(portTools))).toEqual(portTools);
    });
});

describe('callPortTool', () => {
    test('executes every tool with sample arguments', async () => {
        const samples: Record<string, Record<string, unknown>> = {
            getPortByLocode: { locode: 'SGKEP' },
            getPortByWpiNumber: { wpi_number: 450 },
            lookupPorts: { identifiers: ['ISFAS', 453] },
            getMultiplePorts: { locodes: ['SGKEP'] },
            getPortsByWpiNumbers: { wpi_numbers: [450] },
            getPortsByCountryCode: { country_code: 'US' },
            searchByName: { query: 'roterdam', fuzzy: true },
            getAutocompleteSuggestions: { query: 'port' },
            findNearbyPorts: { lat: 51.9, lon: 4.1, radius: 50, has_container_facility: true },
            findNearestPort: { lat: 1.29, lon: 103.85, min_channel_depth_m: 10 },
            findPorts: { country_code: 'NL', sort_by: 'channel_depth_m', order: 'desc' },
            getPortCount: { country_code: 'SG' },
            findPortsInBoundingBox: { south: 51, west: 3, north: 54, east: 7 },
            findPortsNearRoute: { waypoints: [{ lat: 1.26, lon: 103.84 }, { lat: 6.95, lon: 79.84 }], max_distance: 50 },
            findPortsForVessel: { length_m: 300, draft_m: 14, require_container_facility: true },
            comparePorts: { identifiers: ['NLRTM', 'BEANR'] },
            findAlternativePorts: { reference: 'NLRTM', radius: 100 },
            calculateDistance: { locode1: 'SGKEP', locode2: 'NLRTM', unit: 'nm' },
            calculateDistanceMatrix: { locodes: ['SGKEP', 'NLRTM'] },
            getPortLocalTime: { identifier: 'SGKEP', date: '2026-07-01T12:00:00Z' },
            getPortStatsByCountry: { country_code: 'SG' },
            getPortStatsByRegion: { region: 'Singapore' },
            getPortStatsByWaterBody: { water_body: 'Singapore Strait' },
            getCountries: {},
            getRegions: { country_code: 'NL' },
            getWaterBodies: {},
            validateLocode: { code: 'SGKEP' },
            getDataInfo: {}
        };
        expect(Object.keys(samples).sort()).toEqual(portTools.map(t => t.name).sort());
        for (const [name, args] of Object.entries(samples)) {
            await expect(callPortTool(seaports, name, args), name).resolves.toBeDefined();
        }
    });

    test('applies bounded default limits to list tools', async () => {
        const ports = await callPortTool(seaports, 'getPortsByCountryCode', { country_code: 'US' }) as unknown[];
        expect(ports).toHaveLength(TOOL_DEFAULT_LIMIT);
        const all = await callPortTool(seaports, 'findPorts', {}) as unknown[];
        expect(all).toHaveLength(TOOL_DEFAULT_LIMIT);
    });

    test('maps flat filter arguments onto the library signature', async () => {
        const viaTool = await callPortTool(seaports, 'findNearestPort', { lat: 1.29, lon: 103.85, country_code: 'NL' });
        const direct = await seaports.findNearestPort(1.29, 103.85, { country_code: 'NL' });
        expect(viaTool).toEqual(direct);
    });

    test('rejects unknown tools, unknown arguments and missing required arguments', async () => {
        await expect(callPortTool(seaports, 'deleteEverything', {})).rejects.toThrow(/Unknown tool/);
        await expect(callPortTool(seaports, 'toString', {})).rejects.toThrow(/Unknown tool/);
        await expect(callPortTool(seaports, 'getPortByLocode', { locode: 'SGKEP', extra: 1 })).rejects.toThrow(/Unknown argument/);
        await expect(callPortTool(seaports, 'getPortByLocode', {})).rejects.toThrow(/Missing required/);
        await expect(callPortTool(seaports, 'findNearbyPorts', { lat: 95, lon: 0 })).rejects.toThrow(RangeError);
    });
});
