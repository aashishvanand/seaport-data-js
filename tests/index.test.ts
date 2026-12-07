import type { Port, PortWithDistance, PortCountryStats, DistanceMatrix } from '../src/index';
import {
    getPortByLocode,
    getPortsByCountryCode,
    searchByName,
    getAutocompleteSuggestions,
    findNearbyPorts,
    findNearestPort,
    findPorts,
    getPortCount,
    getMultiplePorts,
    calculateDistance,
    calculateDistanceMatrix,
    getPortStatsByCountry,
    validateLocode,
    lookupPorts,
    getPortByWpiNumber,
    getPortsByWpiNumbers,
    DEFAULT_MATRIX_MAX_PORTS
} from '../src/index';

// Unit tests import the TypeScript source directly so they never run against stale build output.
// Deliberately invalid runtime arguments are passed through `any` to simulate untyped JS/LLM callers.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const untyped = (value: unknown): any => value;

describe('Seaport Data Library (Live Data)', () => {

    describe('getPortByLocode', () => {
        test('should retrieve port data for a valid LOCODE', async () => {
            const [port]: Port[] = await getPortByLocode('SGKEP');
            expect(port.locode).toBe('SGKEP');
            expect(port.country_code).toBe('SG');
        });

        test('should be case-insensitive and tolerate a space', async () => {
            const [port]: Port[] = await getPortByLocode('sg kep');
            expect(port.locode).toBe('SGKEP');
        });

        test('should return an empty array for an unknown LOCODE', async () => {
            const results: Port[] = await getPortByLocode('ZZZZZ');
            expect(results).toEqual([]);
        });

        test('should throw on malformed input', async () => {
            await expect(getPortByLocode('X')).rejects.toThrow();
        });
    });

    describe('getPortsByCountryCode', () => {
        test('should retrieve all ports for a country', async () => {
            const ports: Port[] = await getPortsByCountryCode('SG');
            expect(ports.length).toBeGreaterThan(0);
            expect(ports.every(p => p.country_code === 'SG')).toBe(true);
        });
    });

    describe('searchByName', () => {
        test('should find ports by partial name match', async () => {
            const results: Port[] = await searchByName('rotterdam');
            expect(results.length).toBeGreaterThan(0);
            expect(results.some(p => p.name?.toLowerCase().includes('rotterdam'))).toBe(true);
        });

        test('should return an empty array for an empty query', async () => {
            const results: Port[] = await searchByName('');
            expect(results).toEqual([]);
        });
    });

    describe('getAutocompleteSuggestions', () => {
        test('should return prefix matches capped at 10', async () => {
            const results: Port[] = await getAutocompleteSuggestions('port');
            expect(results.length).toBeLessThanOrEqual(10);
            expect(results.every(p => p.name?.toLowerCase().startsWith('port'))).toBe(true);
        });
    });

    describe('findNearbyPorts', () => {
        test('should find ports within a radius, sorted nearest-first', async () => {
            const results: PortWithDistance[] = await findNearbyPorts(1.29, 103.85, 50);
            expect(results.length).toBeGreaterThan(0);
            for (let i = 1; i < results.length; i++) {
                expect(results[i].distance).toBeGreaterThanOrEqual(results[i - 1].distance);
            }
        });
    });

    describe('findNearestPort', () => {
        test('should find the single nearest port', async () => {
            const nearest: PortWithDistance | null = await findNearestPort(1.29, 103.85);
            expect(nearest).not.toBeNull();
            expect(nearest!.distance).toBeGreaterThanOrEqual(0);
        });

        test('should respect filters', async () => {
            const nearest: PortWithDistance | null = await findNearestPort(1.29, 103.85, { country_code: 'NL' });
            expect(nearest).not.toBeNull();
            expect(nearest!.country_code).toBe('NL');
        });
    });

    describe('findPorts', () => {
        test('should combine filters with AND logic', async () => {
            const ports: Port[] = await findPorts({ country_code: 'SG', harbor_size: 'Large' });
            expect(ports.every(p => p.country_code === 'SG' && p.harbor_size === 'Large')).toBe(true);
        });

        test('should throw on an unrecognized filter key', async () => {
            await expect(findPorts({ bogus_key: 'x' } as never)).rejects.toThrow();
        });
    });

    describe('getPortCount', () => {
        test('should count matching ports', async () => {
            const count: number = await getPortCount({ country_code: 'SG' });
            const ports: Port[] = await getPortsByCountryCode('SG');
            expect(count).toBe(ports.length);
        });
    });

    describe('getMultiplePorts', () => {
        test('should resolve multiple LOCODEs in order, with null for unknowns', async () => {
            const results: (Port | null)[] = await getMultiplePorts(['SGKEP', 'ZZZZZ']);
            expect(results[0]?.locode).toBe('SGKEP');
            expect(results[1]).toBeNull();
        });
    });

    describe('calculateDistance', () => {
        test('should compute a positive distance between two known ports', async () => {
            const distance: number | null = await calculateDistance('SGKEP', 'NLRTM');
            expect(distance).not.toBeNull();
            expect(distance as number).toBeGreaterThan(1000);
        });

        test('should return null for an unknown port', async () => {
            const distance: number | null = await calculateDistance('SGKEP', 'ZZZZZ');
            expect(distance).toBeNull();
        });
    });

    describe('calculateDistanceMatrix', () => {
        test('should build a symmetric matrix', async () => {
            const matrix: DistanceMatrix = await calculateDistanceMatrix(['SGKEP', 'NLRTM']);
            expect(matrix.distances['SGKEP']['NLRTM']).toBe(matrix.distances['NLRTM']['SGKEP']);
            expect(matrix.distances['SGKEP']['SGKEP']).toBe(0);
        });

        test('uses the same precision as calculateDistance', async () => {
            const matrix = await calculateDistanceMatrix(['SGKEP', 'NLRTM']);
            expect(matrix.distances.SGKEP.NLRTM).toBe(await calculateDistance('SGKEP', 'NLRTM'));
        });

        test('deduplicates normalized inputs', async () => {
            const matrix = await calculateDistanceMatrix(['SGKEP', 'sgkep', ' SG KEP', 'NLRTM']);
            expect(matrix.ports.map(p => p.locode)).toEqual(['SGKEP', 'NLRTM']);
        });

        test('reports unresolved and ambiguous LOCODEs', async () => {
            const matrix = await calculateDistanceMatrix(['SGKEP', 'ZZZZZ', 'isfas']);
            expect(matrix.unresolved).toEqual(['ZZZZZ']);
            expect(matrix.ambiguous).toEqual([{ locode: 'ISFAS', wpi_numbers: [450, 453] }]);
            expect(matrix.ports.find(p => p.locode === 'ISFAS')?.wpi_number).toBe(450);
            expect(matrix.distances.ZZZZZ).toBeUndefined();
        });

        test('enforces a configurable maximum input count', async () => {
            const codes = Array.from({ length: DEFAULT_MATRIX_MAX_PORTS + 1 }, (_, i) => `ZZ${String(i).padStart(3, '0')}`);
            await expect(calculateDistanceMatrix(codes)).rejects.toThrow(RangeError);
            await expect(calculateDistanceMatrix(['SGKEP', 'NLRTM', 'USNYC'], { maxPorts: 2 })).rejects.toThrow(/at most 2/);
            // duplicates do not count toward the limit
            await expect(calculateDistanceMatrix(['SGKEP', 'SGKEP', 'NLRTM'], { maxPorts: 2 })).resolves.toBeDefined();
            const big = await calculateDistanceMatrix(codes, { maxPorts: codes.length });
            expect(big.unresolved.length).toBe(codes.length);
        });

        test('rejects an invalid maxPorts option', async () => {
            await expect(calculateDistanceMatrix(['SGKEP'], { maxPorts: 0 })).rejects.toThrow(RangeError);
            await expect(calculateDistanceMatrix(['SGKEP'], { maxPorts: 1.5 })).rejects.toThrow(RangeError);
        });

        test('returns an empty matrix for empty input', async () => {
            expect(await calculateDistanceMatrix([])).toEqual({ ports: [], distances: {}, unresolved: [], ambiguous: [] });
        });
    });

    describe('duplicate LOCODEs and WPI lookups', () => {
        test('ambiguous LOCODEs resolve to the lowest WPI number everywhere', async () => {
            const all = await getPortByLocode('ISFAS');
            expect(all.map(p => p.wpi_number)).toEqual([450, 453]);
            const [first] = await getMultiplePorts(['ISFAS']);
            expect(first?.wpi_number).toBe(450);
            const viaWpi = await getPortByWpiNumber(450);
            expect(await calculateDistance('ISFAS', 'NLRTM')).toBe(
                (await calculateDistanceMatrix(['ISFAS', 'NLRTM'])).distances.ISFAS.NLRTM
            );
            expect(viaWpi?.locode).toBe('ISFAS');
        });

        test('lookupPorts reports resolved, ambiguous, and unresolved inputs', async () => {
            const results = await lookupPorts(untyped(['sgkep', 'ISFAS', 'ZZZZZ', 42]));
            expect(results.map(r => r.status)).toEqual(['resolved', 'ambiguous', 'unresolved', 'unresolved']);
            expect(results[0].locode).toBe('SGKEP');
            expect(results[1].candidates).toEqual([450, 453]);
            expect(results[1].port?.wpi_number).toBe(450);
            expect(results[2].port).toBeNull();
            expect(results[3]).toMatchObject({ input: 42, locode: null, candidates: [] });
            await expect(lookupPorts(untyped('SGKEP'))).rejects.toThrow(TypeError);
        });

        test('getPortByWpiNumber finds ports, including non-integer WPI numbers', async () => {
            expect((await getPortByWpiNumber(453))?.wpi_number).toBe(453);
            expect((await getPortByWpiNumber(9510.1))?.name).toBe('Puerto Progreso');
            expect(await getPortByWpiNumber(1)).toBeNull();
        });

        test('getPortByWpiNumber rejects invalid input', async () => {
            await expect(getPortByWpiNumber(untyped('450'))).rejects.toThrow(TypeError);
            await expect(getPortByWpiNumber(-1)).rejects.toThrow(TypeError);
            await expect(getPortByWpiNumber(Number.NaN)).rejects.toThrow(TypeError);
        });

        test('getPortsByWpiNumbers preserves order with null for unknown or invalid', async () => {
            const results = await getPortsByWpiNumbers(untyped([453, 1, 'x', 450]));
            expect(results.map(p => p?.wpi_number ?? null)).toEqual([453, null, null, 450]);
            await expect(getPortsByWpiNumbers(untyped(450))).rejects.toThrow(TypeError);
        });
    });

    describe('getPortStatsByCountry', () => {
        test('should aggregate stats for a country', async () => {
            const stats: PortCountryStats = await getPortStatsByCountry('SG');
            expect(stats.total).toBeGreaterThan(0);
            const sizeSum = Object.values(stats.byHarborSize).reduce((a, b) => a + b, 0);
            expect(sizeSum).toBeLessThanOrEqual(stats.total);
        });
    });

    describe('validateLocode', () => {
        test('should return true for a known LOCODE', async () => {
            expect(await validateLocode('SGKEP')).toBe(true);
        });

        test('should return false for a malformed or unknown code', async () => {
            expect(await validateLocode('X')).toBe(false);
            expect(await validateLocode('ZZZZZ')).toBe(false);
        });
    });

    describe('input normalization', () => {
        test('country codes are trimmed and case-insensitive across APIs', async () => {
            const expected = (await getPortsByCountryCode('SG')).length;
            expect((await getPortsByCountryCode(' sg ')).length).toBe(expected);
            expect((await findPorts({ country_code: 'sg' })).length).toBe(expected);
            expect(await getPortCount({ country_code: ' Sg' })).toBe(expected);
            expect((await getPortStatsByCountry('sg')).total).toBe(expected);
        });

        test('malformed country codes throw', async () => {
            await expect(getPortsByCountryCode('SGP')).rejects.toThrow(/country code/);
            await expect(getPortStatsByCountry('')).rejects.toThrow(/country code/);
            await expect(findPorts({ country_code: 'S1' })).rejects.toThrow(/country code/);
        });

        test('search queries are trimmed', async () => {
            const plain = await searchByName('rotterdam');
            expect(await searchByName('  rotterdam  ')).toEqual(plain);
            const prefix = await getAutocompleteSuggestions('port');
            expect(await getAutocompleteSuggestions('  port ')).toEqual(prefix);
            expect(await searchByName('   ')).toEqual([]);
            expect(await getAutocompleteSuggestions('\t')).toEqual([]);
        });

        test('locode filters are normalized like getPortByLocode', async () => {
            const ports = await findPorts({ locode: 'sg kep' });
            expect(ports.map(p => p.locode)).toEqual(['SGKEP']);
            await expect(findPorts({ locode: 'X' })).rejects.toThrow(/UN\/LOCODE/);
        });
    });

    describe('non-string runtime arguments', () => {
        test('lookups throw a TypeError instead of crashing', async () => {
            await expect(getPortByLocode(untyped(12345))).rejects.toThrow(TypeError);
            await expect(getPortByLocode(untyped(null))).rejects.toThrow(TypeError);
            await expect(getPortsByCountryCode(untyped(42))).rejects.toThrow(TypeError);
            await expect(getPortStatsByCountry(untyped({}))).rejects.toThrow(TypeError);
        });

        test('searches return an empty array', async () => {
            expect(await searchByName(untyped(123))).toEqual([]);
            expect(await getAutocompleteSuggestions(untyped(null))).toEqual([]);
        });

        test('batch and distance functions treat non-strings as unresolved', async () => {
            const results = await getMultiplePorts(untyped(['SGKEP', 42, null]));
            expect(results[0]?.locode).toBe('SGKEP');
            expect(results.slice(1)).toEqual([null, null]);
            expect(await calculateDistance(untyped(1), 'NLRTM')).toBeNull();
            const matrix = await calculateDistanceMatrix(untyped(['SGKEP', 7, 'NLRTM']));
            expect(matrix.ports.map(p => p.locode)).toEqual(['SGKEP', 'NLRTM']);
            expect(await validateLocode(untyped(5))).toBe(false);
        });

        test('batch functions reject non-array input', async () => {
            await expect(getMultiplePorts(untyped('SGKEP'))).rejects.toThrow(TypeError);
            await expect(calculateDistanceMatrix(untyped('SGKEP'))).rejects.toThrow(TypeError);
        });
    });

    describe('coordinate validation', () => {
        test.each([
            [91, 0], [-91, 0], [0, 181], [0, -181]
        ])('findNearbyPorts rejects out-of-range (%s, %s)', async (lat, lon) => {
            await expect(findNearbyPorts(lat, lon)).rejects.toThrow(RangeError);
        });

        test.each([
            [Number.NaN, 0], [0, Infinity]
        ])('findNearbyPorts rejects non-finite (%s, %s)', async (lat, lon) => {
            await expect(findNearbyPorts(lat, lon)).rejects.toThrow(TypeError);
        });

        test('findNearestPort rejects invalid coordinates', async () => {
            await expect(findNearestPort(100, 0)).rejects.toThrow(RangeError);
            await expect(findNearestPort(untyped('1.29'), 103.85)).rejects.toThrow(TypeError);
        });

        test('boundary coordinates are accepted', async () => {
            await expect(findNearbyPorts(90, 180, 0)).resolves.toBeInstanceOf(Array);
            await expect(findNearbyPorts(-90, -180, 0)).resolves.toBeInstanceOf(Array);
        });

        test('radius must be a finite non-negative number', async () => {
            await expect(findNearbyPorts(1.29, 103.85, -1)).rejects.toThrow(RangeError);
            await expect(findNearbyPorts(1.29, 103.85, Number.NaN)).rejects.toThrow(TypeError);
            await expect(findNearbyPorts(1.29, 103.85, untyped('50'))).rejects.toThrow(TypeError);
        });
    });

    describe('filter validation', () => {
        test('undefined filter values are ignored', async () => {
            const all = await getPortCount();
            expect(await getPortCount({ country_code: undefined, has_pilotage: undefined })).toBe(all);
            expect(await getPortCount({ country_code: 'SG', harbor_size: undefined }))
                .toBe(await getPortCount({ country_code: 'SG' }));
            const nearest = await findNearestPort(1.29, 103.85, { country_code: undefined });
            expect(nearest).not.toBeNull();
        });

        test('wrongly typed filter values throw', async () => {
            await expect(findPorts(untyped({ has_pilotage: 'yes' }))).rejects.toThrow(TypeError);
            await expect(findPorts(untyped({ harbor_size: 3 }))).rejects.toThrow(TypeError);
            await expect(findPorts(untyped({ min_channel_depth_m: '10' }))).rejects.toThrow(TypeError);
            await expect(findPorts(untyped('SG'))).rejects.toThrow(TypeError);
        });

        test('numeric filter ranges are validated', async () => {
            await expect(findPorts({ min_channel_depth_m: -1 })).rejects.toThrow(RangeError);
            await expect(findPorts({ min_channel_depth_m: Number.NaN })).rejects.toThrow(TypeError);
        });

        test('min_channel_depth_m excludes ports with unknown depth', async () => {
            const ports = await findPorts({ min_channel_depth_m: 0 });
            expect(ports.length).toBeGreaterThan(0);
            expect(ports.every(p => p.channel_depth_m !== null && p.channel_depth_m >= 0)).toBe(true);
        });
    });

    describe('three-state boolean filters', () => {
        test.each([
            ['has_pilotage', 'pilotage_available'],
            ['has_container_facility', 'facility_container']
        ] as const)('%s distinguishes explicit false from unknown', async (filter, field) => {
            const yes = await findPorts({ [filter]: true });
            const no = await findPorts({ [filter]: false });
            const unknown = await findPorts({ [filter]: null });

            expect(yes.every(p => p[field] === true)).toBe(true);
            expect(no.every(p => p[field] === false)).toBe(true);
            expect(unknown.every(p => p[field] === null)).toBe(true);
            expect(no.length).toBeGreaterThan(0);
            expect(unknown.length).toBeGreaterThan(0);
            expect(yes.length + no.length + unknown.length).toBe(await getPortCount());
        });

        test('has_dry_dock maps capacities, "None", and unknown', async () => {
            const yes = await findPorts({ has_dry_dock: true });
            const no = await findPorts({ has_dry_dock: false });
            const unknown = await findPorts({ has_dry_dock: null });

            expect(yes.every(p => ['Small', 'Medium', 'Large'].includes(p.dry_dock as string))).toBe(true);
            expect(no.every(p => p.dry_dock === 'None')).toBe(true);
            expect(unknown.every(p => p.dry_dock === null || p.dry_dock === 'Unknown')).toBe(true);
            expect(no.length).toBeGreaterThan(0);
            expect(yes.length + no.length + unknown.length).toBe(await getPortCount());
        });

        test('withContainerFacility counts only explicit true', async () => {
            const stats = await getPortStatsByCountry('US');
            expect(stats.withContainerFacility)
                .toBe(await getPortCount({ country_code: 'US', has_container_facility: true }));
        });
    });
});
