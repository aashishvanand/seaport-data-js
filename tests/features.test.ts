import {
    findPorts, getPortCount, searchByName, getAutocompleteSuggestions, findNearbyPorts, findNearestPort,
    calculateDistance, calculateDistanceMatrix, getPortStatsByCountry, getPortStatsByRegion, getPortStatsByWaterBody,
    getCountries, getRegions, getWaterBodies, findPortsInBoundingBox, findPortsNearRoute, findPortsForVessel,
    comparePorts, findAlternativePorts, getDataInfo, getPortByLocode, getPortByWpiNumber, lookupPorts,
    BOOLEAN_PORT_FIELDS, NUMERIC_PORT_FIELDS, MAX_ROUTE_WAYPOINTS, MAX_COMPARE_PORTS
} from '../src/index';
import type { Port } from '../src/index';
import { readFileSync } from 'node:fs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const untyped = (value: unknown): any => value;
const isSortedBy = <T>(items: T[], key: (item: T) => number) => items.every((item, i) => i === 0 || key(items[i - 1]) <= key(item));

describe('richer filters', () => {
    test('region and water_body filters match exactly', async () => {
        const [region] = await getRegions({ limit: 1 });
        const ports = await findPorts({ region: region.name });
        expect(ports.length).toBe(region.port_count);
        expect(ports.every(p => p.region === region.name)).toBe(true);

        const [water] = await getWaterBodies({ limit: 1 });
        expect(await getPortCount({ water_body: water.name })).toBe(water.port_count);
    });

    test('repairs, dry_dock and railway string filters', async () => {
        expect((await findPorts({ repairs: 'Major' })).every(p => p.repairs === 'Major')).toBe(true);
        expect((await findPorts({ dry_dock: 'Large' })).every(p => p.dry_dock === 'Large')).toBe(true);
        expect(await getPortCount({ railway: 'None' })).toBeGreaterThan(0);
    });

    test('flags match any boolean field with three states', async () => {
        const yes = await getPortCount({ flags: { crane_container: true } });
        const no = await getPortCount({ flags: { crane_container: false } });
        const unknown = await getPortCount({ flags: { crane_container: null } });
        expect(yes + no + unknown).toBe(await getPortCount());
        const both = await findPorts({ flags: { crane_container: true, supply_fuel_oil: true } });
        expect(both.every(p => p.crane_container === true && p.supply_fuel_oil === true)).toBe(true);
        expect(await getPortCount({ flags: { crane_container: undefined } })).toBe(await getPortCount());
    });

    test('ranges filter numeric fields and exclude unknown values', async () => {
        const ports = await findPorts({ ranges: { max_vessel_length_m: { min: 300 }, channel_depth_m: { min: 12, max: 20 } } });
        expect(ports.length).toBeGreaterThan(0);
        expect(ports.every(p => p.max_vessel_length_m! >= 300 && p.channel_depth_m! >= 12 && p.channel_depth_m! <= 20)).toBe(true);
    });

    test('invalid flags and ranges are rejected', async () => {
        await expect(findPorts(untyped({ flags: { not_a_field: true } }))).rejects.toThrow(/Unrecognized flag/);
        await expect(findPorts(untyped({ flags: { crane_container: 'yes' } }))).rejects.toThrow(TypeError);
        await expect(findPorts(untyped({ ranges: { name: { min: 1 } } }))).rejects.toThrow(/Unrecognized range/);
        await expect(findPorts({ ranges: { channel_depth_m: {} } })).rejects.toThrow(/min.*max/);
        await expect(findPorts({ ranges: { channel_depth_m: { min: 5, max: 1 } } })).rejects.toThrow(RangeError);
        await expect(findPorts(untyped({ ranges: { channel_depth_m: { minimum: 5 } } }))).rejects.toThrow(/unrecognized key/);
    });

    test('field lists cover every boolean and numeric field in the data', async () => {
        const [sample] = await findPorts({}, { limit: 1 });
        const record = sample as unknown as Record<string, unknown>;
        const sourceFields = Object.keys(record);
        const declaredBooleans = readFileSync('src/types.ts', 'utf8').match(/^\s{4}(\w+): boolean \| null;/gm)!.length;
        expect(BOOLEAN_PORT_FIELDS.length).toBe(declaredBooleans);
        for (const field of [...BOOLEAN_PORT_FIELDS, ...NUMERIC_PORT_FIELDS]) expect(sourceFields).toContain(field);
    });
});

describe('pagination and sorting', () => {
    test('limit and offset page deterministically', async () => {
        const all = await findPorts({ country_code: 'US' });
        const page1 = await findPorts({ country_code: 'US' }, { limit: 10 });
        const page2 = await findPorts({ country_code: 'US' }, { limit: 10, offset: 10 });
        expect(page1).toEqual(all.slice(0, 10));
        expect(page2).toEqual(all.slice(10, 20));
        expect(await findPorts({ country_code: 'US' }, { offset: 100000 })).toEqual([]);
    });

    test('sorting puts nulls last and breaks ties by WPI number', async () => {
        const desc = await findPorts({ country_code: 'NL' }, { sortBy: 'channel_depth_m', order: 'desc' });
        const known = desc.filter(p => p.channel_depth_m !== null);
        expect(desc.slice(0, known.length)).toEqual(known);
        expect(isSortedBy(known, p => -p.channel_depth_m!)).toBe(true);
        const byName = await findPorts({ country_code: 'NL' }, { sortBy: 'name' });
        expect(byName.map(p => p.name)).toEqual([...byName.map(p => p.name)].sort((a, b) => a!.localeCompare(b!)));
    });

    test('harbor_size sorts by size, not alphabetically', async () => {
        const ports = await findPorts({ country_code: 'US' }, { sortBy: 'harbor_size', order: 'desc', limit: 1 });
        expect(ports[0].harbor_size).toBe('Large');
    });

    test('invalid list options are rejected', async () => {
        await expect(findPorts({}, { limit: 0 })).rejects.toThrow(RangeError);
        await expect(findPorts({}, { limit: 1.5 })).rejects.toThrow(TypeError);
        await expect(findPorts({}, { offset: -1 })).rejects.toThrow(RangeError);
        await expect(findPorts({}, untyped({ sortBy: 'latitude' }))).rejects.toThrow(/sortBy/);
        await expect(findPorts({}, untyped({ order: 'up' }))).rejects.toThrow(/order/);
        await expect(findPorts({}, untyped({ page: 2 }))).rejects.toThrow(/Unrecognized option/);
    });
});

describe('search', () => {
    test('accent-insensitive and whitespace-collapsing queries', async () => {
        const plain = await searchByName('sao');
        expect(plain.length).toBeGreaterThan(0);
        expect(await searchByName('São')).toEqual(plain);
        expect(await searchByName('port   said')).toEqual(await searchByName('port said'));
    });

    test('fuzzy search tolerates typos and ranks exact/prefix matches first', async () => {
        expect(await searchByName('roterdam')).toEqual([]);
        const fuzzy = await searchByName('roterdam', { fuzzy: true });
        expect(fuzzy[0].name).toBe('Rotterdam');
        const ranked = await searchByName('rotterdam', { fuzzy: true });
        expect(ranked[0].name).toBe('Rotterdam');
        expect(await searchByName('xqzvw', { fuzzy: true })).toEqual([]);
    });

    test('short queries are not fuzzy-matched', async () => {
        const exact = await searchByName('rtm');
        expect(await searchByName('rtm', { fuzzy: true })).toHaveLength(exact.length);
    });

    test('search limit/offset and option validation', async () => {
        const all = await searchByName('port');
        expect(await searchByName('port', { limit: 3, offset: 2 })).toEqual(all.slice(2, 5));
        await expect(searchByName('port', untyped({ fuzzy: 'yes' }))).rejects.toThrow(TypeError);
    });

    test('autocomplete limits and alternate names', async () => {
        expect(await getAutocompleteSuggestions('port')).toHaveLength(10);
        expect(await getAutocompleteSuggestions('port', { limit: 3 })).toHaveLength(3);
        await expect(getAutocompleteSuggestions('port', { limit: 101 })).rejects.toThrow(RangeError);
        expect(await getAutocompleteSuggestions('')).toEqual([]);

        const withAlt = await getAutocompleteSuggestions('a', { includeAlternateNames: true, limit: 100 });
        const primaryOnly = await getAutocompleteSuggestions('a', { limit: 100 });
        expect(withAlt.length).toBeGreaterThanOrEqual(primaryOnly.length);
    });

    test('alternate-name autocomplete finds ports by their alternate name', async () => {
        const [port] = await findPorts({ country_code: 'NL' }, { limit: 200 }).then(ps => ps.filter(p => p.alternate_name));
        const prefix = port.alternate_name!.slice(0, 6);
        const results = await getAutocompleteSuggestions(prefix, { includeAlternateNames: true, limit: 100 });
        expect(results.map(p => p.wpi_number)).toContain(port.wpi_number);
    });
});

describe('geospatial', () => {
    test('units convert consistently', async () => {
        const km = (await calculateDistance('SGKEP', 'NLRTM'))!;
        const nm = (await calculateDistance('SGKEP', 'NLRTM', { unit: 'nm' }))!;
        const mi = (await calculateDistance('SGKEP', 'NLRTM', { unit: 'mi' }))!;
        expect(nm).toBeCloseTo(km / 1.852, 1);
        expect(mi).toBeCloseTo(km / 1.609344, 1);
        const matrix = await calculateDistanceMatrix(['SGKEP', 'NLRTM'], { unit: 'nm' });
        expect(matrix.distances.SGKEP.NLRTM).toBe(nm);
        await expect(calculateDistance('SGKEP', 'NLRTM', untyped({ unit: 'ft' }))).rejects.toThrow(/unit/);
    });

    test('findNearbyPorts supports unit, limit and filters', async () => {
        const kmResults = await findNearbyPorts(51.9, 4.1, 50);
        const nmResults = await findNearbyPorts(51.9, 4.1, 50 / 1.852, { unit: 'nm' });
        expect(nmResults.map(p => p.wpi_number)).toEqual(kmResults.map(p => p.wpi_number));
        const limited = await findNearbyPorts(51.9, 4.1, 50, { limit: 2 });
        expect(limited).toEqual(kmResults.slice(0, 2));
        const filtered = await findNearbyPorts(51.9, 4.1, 200, { filters: { country_code: 'BE' } });
        expect(filtered.every(p => p.country_code === 'BE')).toBe(true);
    });

    test('findNearestPort respects maxDistance', async () => {
        const nearest = (await findNearestPort(0, -30))!;
        expect(nearest.distance).toBeGreaterThan(100);
        expect(await findNearestPort(0, -30, {}, { maxDistanceKm: 100 })).toBeNull();
        expect(await findNearestPort(0, -30, {}, { maxDistance: nearest.distance + 1 })).not.toBeNull();
        const nm = await findNearestPort(0, -30, {}, { unit: 'nm' });
        expect(nm!.distance).toBeCloseTo(nearest.distance / 1.852, 1);
        await expect(findNearestPort(0, 0, {}, { maxDistanceKm: -1 })).rejects.toThrow(RangeError);
    });

    test('bounding box search, including the antimeridian', async () => {
        const nl = await findPortsInBoundingBox({ south: 51, west: 3, north: 54, east: 7 });
        expect(nl.length).toBeGreaterThan(0);
        expect(nl.every(p => p.latitude >= 51 && p.latitude <= 54 && p.longitude >= 3 && p.longitude <= 7)).toBe(true);

        const pacific = await findPortsInBoundingBox({ south: -30, west: 170, north: 0, east: -170 });
        expect(pacific.length).toBeGreaterThan(0);
        expect(pacific.every(p => p.longitude >= 170 || p.longitude <= -170)).toBe(true);

        expect(await findPortsInBoundingBox({ south: 51, west: 3, north: 54, east: 7 }, { limit: 2 })).toEqual(nl.slice(0, 2));
        await expect(findPortsInBoundingBox({ south: 10, west: 0, north: 5, east: 1 })).rejects.toThrow(RangeError);
        await expect(findPortsInBoundingBox(untyped({ south: 0, west: 0, north: 1 }))).rejects.toThrow(TypeError);
    });

    test('route corridor search orders ports along the route', async () => {
        const route: Array<[number, number]> = [[1.26, 103.84], [6.95, 79.84]];
        const ports = await findPortsNearRoute(route, 50);
        expect(ports.length).toBeGreaterThan(0);
        expect(ports.every(p => p.distance <= 50)).toBe(true);
        expect(isSortedBy(ports, p => p.route_position)).toBe(true);
        const byDistance = await findPortsNearRoute(route, 50, { sortBy: 'distance' });
        expect(isSortedBy(byDistance, p => p.distance)).toBe(true);
        expect(new Set(byDistance.map(p => p.wpi_number))).toEqual(new Set(ports.map(p => p.wpi_number)));
    });

    test('route segments report the closest segment index', async () => {
        const ports = await findPortsNearRoute([{ lat: 1.26, lon: 103.84 }, { lat: 6.95, lon: 79.84 }, { lat: 25.0, lon: 55.0 }], 30);
        expect(new Set(ports.map(p => p.segment_index))).toEqual(new Set([0, 1]));
    });

    test('degenerate routes behave like radius searches', async () => {
        const single = await findPortsNearRoute([[51.9, 4.1]], 20);
        const nearby = await findNearbyPorts(51.9, 4.1, 20);
        expect(new Set(single.map(p => p.wpi_number))).toEqual(new Set(nearby.map(p => p.wpi_number)));
        const repeated = await findPortsNearRoute([[51.9, 4.1], [51.9, 4.1]], 20);
        expect(new Set(repeated.map(p => p.wpi_number))).toEqual(new Set(nearby.map(p => p.wpi_number)));
    });

    test('route inputs are validated and bounded', async () => {
        await expect(findPortsNearRoute([], 10)).rejects.toThrow(RangeError);
        const tooMany = Array.from({ length: MAX_ROUTE_WAYPOINTS + 1 }, () => [0, 0] as [number, number]);
        await expect(findPortsNearRoute(tooMany, 10)).rejects.toThrow(RangeError);
        await expect(findPortsNearRoute([[100, 0]], 10)).rejects.toThrow(RangeError);
        await expect(findPortsNearRoute(untyped(['x']), 10)).rejects.toThrow(TypeError);
        await expect(findPortsNearRoute([[0, 0]], -5)).rejects.toThrow(RangeError);
    });
});

describe('statistics', () => {
    test('country stats include depth ranges and coverage', async () => {
        const stats = await getPortStatsByCountry('NL');
        const range = stats.depthRanges.channel_depth_m;
        const known = (await findPorts({ country_code: 'NL' })).filter(p => p.channel_depth_m !== null);
        expect(range.known).toBe(known.length);
        expect(range.min).toBe(Math.min(...known.map(p => p.channel_depth_m!)));
        const c = stats.coverage.facility_container;
        expect(c.true + c.false + c.unknown).toBe(stats.total);
        expect(stats.withContainerFacility).toBe(c.true);
    });

    test('region and water body stats reuse the same aggregation', async () => {
        const [region] = await getRegions({ country_code: 'NL', limit: 1 });
        const stats = await getPortStatsByRegion(region.name);
        expect(stats.total).toBe(region.port_count);
        const [scoped] = await getWaterBodies({ country_code: 'SG' });
        const water = (await getWaterBodies()).find(w => w.name === scoped.name)!;
        expect(scoped.port_count).toBeLessThanOrEqual(water.port_count);
        expect((await getPortStatsByWaterBody(water.name)).total).toBe(water.port_count);
    });

    test('empty groups return zeroed stats with null ranges', async () => {
        const stats = await getPortStatsByRegion('No Such Region');
        expect(stats.total).toBe(0);
        expect(stats.depthRanges.channel_depth_m).toEqual({ min: null, max: null, known: 0 });
        expect(stats.coverage.dry_dock).toEqual({ true: 0, false: 0, unknown: 0 });
        expect((await getPortStatsByCountry('ZZ')).total).toBe(0);
        await expect(getPortStatsByRegion('  ')).rejects.toThrow(TypeError);
    });
});

describe('filter discovery', () => {
    test('countries are sorted, non-empty, and counted', async () => {
        const countries = await getCountries();
        expect(countries.map(c => c.code)).toEqual([...countries.map(c => c.code)].sort());
        expect(countries.reduce((n, c) => n + c.port_count, 0)).toBe(await getPortCount());
        expect(countries.find(c => c.code === 'SG')).toMatchObject({ name: expect.any(String), port_count: expect.any(Number) });
    });

    test('regions and water bodies are sorted, scoped and paginated', async () => {
        const regions = await getRegions();
        expect(regions.length).toBeGreaterThan(100);
        expect(regions.map(r => r.name)).toEqual([...regions.map(r => r.name)].sort((a, b) => a.localeCompare(b)));
        expect(regions.every(r => r.name && r.port_count > 0)).toBe(true);
        const nl = await getRegions({ country_code: 'nl' });
        expect(nl.every(r => r.country_codes.includes('NL'))).toBe(true);
        expect(await getWaterBodies({ limit: 5, offset: 5 })).toEqual((await getWaterBodies()).slice(5, 10));
        await expect(getRegions(untyped({ country: 'NL' }))).rejects.toThrow(/Unrecognized option/);
    });
});

describe('vessel compatibility', () => {
    test('every returned port passes or is unknown, never fails', async () => {
        const results = await findPortsForVessel({ length_m: 300, draft_m: 14 });
        expect(results.length).toBeGreaterThan(0);
        expect(results.every(r => r.overall !== 'fail')).toBe(true);
        for (const r of results) {
            const length = r.checks.find(c => c.constraint === 'length')!;
            if (r.port.max_vessel_length_m === null) expect(length.result).toBe('unknown');
            else expect(r.port.max_vessel_length_m).toBeGreaterThanOrEqual(300);
        }
        const firstUnknown = results.findIndex(r => r.overall === 'unknown');
        expect(results.slice(0, firstUnknown === -1 ? undefined : firstUnknown).every(r => r.overall === 'pass')).toBe(true);
    });

    test('includeUnknown: false keeps only definite passes', async () => {
        const results = await findPortsForVessel({ length_m: 300, draft_m: 14 }, { includeUnknown: false });
        expect(results.every(r => r.overall === 'pass' && r.checks.every(c => c.result === 'pass'))).toBe(true);
    });

    test('incompatible ports report the failing constraint', async () => {
        const results = await findPortsForVessel({ draft_m: 30 }, { includeIncompatible: true, includeUnknown: false });
        const failing = results.filter(r => r.overall === 'fail');
        expect(failing.length).toBeGreaterThan(0);
        expect(failing.every(r => r.checks.some(c => c.result === 'fail'))).toBe(true);
    });

    test('facility requirements and under-keel clearance', async () => {
        const results = await findPortsForVessel({ draft_m: 10 }, {
            require: { container_facility: true, dry_dock: true }, underKeelClearance_m: 2, filters: { country_code: 'NL' }
        });
        for (const r of results) {
            expect(r.port.country_code).toBe('NL');
            expect(r.checks.find(c => c.constraint === 'channel_depth')!.required).toBe(12);
            expect(r.port.facility_container).not.toBe(false);
        }
    });

    test('invalid vessel input is rejected', async () => {
        await expect(findPortsForVessel({})).rejects.toThrow(/at least one/);
        await expect(findPortsForVessel({ length_m: -5 })).rejects.toThrow(RangeError);
        await expect(findPortsForVessel(untyped({ length: 300 }))).rejects.toThrow(/Unrecognized vessel property/);
        await expect(findPortsForVessel({ length_m: 300 }, untyped({ require: { cranes: true } }))).rejects.toThrow(/Unrecognized requirement/);
    });
});

describe('port comparison', () => {
    test('compares ports in input order and flags differing fields', async () => {
        const result = await comparePorts(['NLRTM', 'BEANR', 'NLRTM']);
        expect(result.ports.map(p => p.locode)).toEqual(['NLRTM', 'BEANR']);
        const country = result.fields.find(f => f.field === 'country_code')!;
        expect(country).toMatchObject({ category: 'location', values: ['NL', 'BE'], differs: true });
        expect(result.fields.some(f => !f.differs)).toBe(true);
    });

    test('reports unresolved and ambiguous inputs; accepts WPI numbers', async () => {
        const result = await comparePorts(['ISFAS', 'ZZZZZ', 453]);
        expect(result.unresolved).toEqual(['ZZZZZ']);
        expect(result.ambiguous).toEqual([{ input: 'ISFAS', wpi_numbers: [450, 453] }]);
        expect(result.ports.map(p => p.wpi_number)).toEqual([450, 453]);
    });

    test('bounds the number of ports', async () => {
        await expect(comparePorts([])).rejects.toThrow(RangeError);
        await expect(comparePorts(Array(MAX_COMPARE_PORTS + 1).fill('NLRTM'))).rejects.toThrow(RangeError);
    });
});

describe('alternative ports', () => {
    test('finds nearby substitutes with distances and differences', async () => {
        const result = await findAlternativePorts('NLRTM', { radius: 150, filters: { has_pilotage: true } });
        expect(result.status).toBe('resolved');
        expect(result.alternatives.length).toBeGreaterThan(0);
        expect(result.alternatives.every(a => a.port.locode !== 'NLRTM' && a.distance <= 150)).toBe(true);
        expect(result.alternatives.every(a => a.port.pilotage_available === true)).toBe(true);
        expect(isSortedBy(result.alternatives, a => a.distance)).toBe(true);
        for (const a of result.alternatives) {
            for (const d of a.differences) expect(d.reference).not.toEqual(d.alternative);
        }
    });

    test('min_channel_depth_m and limit', async () => {
        const result = await findAlternativePorts('NLRTM', { radius: 300, min_channel_depth_m: 12, limit: 3 });
        expect(result.alternatives.length).toBeLessThanOrEqual(3);
        expect(result.alternatives.every(a => a.port.channel_depth_m! >= 12)).toBe(true);
    });

    test('unknown references and no matches are explicit', async () => {
        expect(await findAlternativePorts('ZZZZZ')).toEqual({ status: 'unresolved', reference: null, candidates: [], alternatives: [] });
        const none = await findAlternativePorts('NLRTM', { radius: 0 });
        expect(none.status).toBe('resolved');
        expect(none.alternatives).toEqual([]);
        expect((await findAlternativePorts('ISFAS')).status).toBe('ambiguous');
    });
});

describe('dataset metadata', () => {
    test('getDataInfo matches the data and package version', async () => {
        const info = await getDataInfo();
        const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
        const meta = JSON.parse(readFileSync('data/metadata.json', 'utf8'));
        expect(info.library_version).toBe(pkg.version);
        expect(info).toMatchObject(meta);
        expect(info.record_count).toBe(await getPortCount());
    });

    test('README data edition matches the metadata', async () => {
        const info = await getDataInfo();
        expect(readFileSync('README.md', 'utf8')).toContain(`${info.edition} edition`);
    });
});

describe('cached records cannot be mutated by callers', () => {
    const mutate = (port: Port | null | undefined) => {
        if (port) (port as { name: string | null }).name = 'MUTATED';
    };

    test('every result type returns copies', async () => {
        mutate((await getPortByLocode('SGKEP'))[0]);
        mutate(await getPortByWpiNumber(450));
        mutate((await findPorts({ country_code: 'SG' }))[0]);
        mutate((await searchByName('keppel'))[0]);
        mutate((await findNearbyPorts(1.29, 103.85, 20))[0]);
        mutate(await findNearestPort(1.29, 103.85));
        mutate((await lookupPorts(['SGKEP']))[0].port);
        mutate((await comparePorts(['SGKEP'])).ports[0]);
        mutate((await findPortsForVessel({ length_m: 1 }))[0].port);
        mutate((await findAlternativePorts('SGKEP')).reference);
        mutate((await findPortsInBoundingBox({ south: 1, west: 103, north: 2, east: 104 }))[0]);
        mutate((await findPortsNearRoute([[1.29, 103.85]], 20))[0]);

        expect((await searchByName('MUTATED'))).toEqual([]);
        expect((await getPortByLocode('SGKEP'))[0].name).not.toBe('MUTATED');
        expect((await getPortByWpiNumber(450))!.name).not.toBe('MUTATED');
    });
});
