import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCoverage, checkOverrides, checkReview, fieldCoverage, isUsableTimezone, type Override } from '../scripts/lib/data_checks';
import { diffWithExport, editionMarker, editionReport, latestUnlocodeEdition } from '../scripts/lib/editions';
import { parseCoordinates, parseCsvLine, parseUnlocode, reviewLocodes } from '../scripts/lib/unlocode';
import { readPortSchema, toJsonSchema } from '../scripts/lib/port_schema';

describe('field coverage', () => {
    const ports = [{ a: null, b: false }, { a: null, b: null }];

    test('fails on a field that is null in every record', () => {
        const coverage = fieldCoverage(ports, ['a', 'b']);
        expect(Object.fromEntries(coverage)).toEqual({ a: 0, b: 1 });
        const errors = checkCoverage(coverage, []);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain("'a' is null for every port");
    });

    test('allows known-empty fields until they have data', () => {
        const coverage = fieldCoverage(ports, ['a', 'b']);
        expect(checkCoverage(coverage, ['a'])).toEqual([]);
        expect(checkCoverage(coverage, ['a', 'b'])[0]).toContain("'b' now has data");
    });
});

describe('override validation', () => {
    const override: Override = { wpi_number: 1, field: 'locode', from: 'AAAAA', to: 'BBBBB', reason: 'r', source: 's' };

    test('accepts an applied override', () => {
        expect(checkOverrides([{ wpi_number: 1, locode: 'BBBBB' }], [override], 1)).toEqual([]);
    });

    test('rejects unapplied, undocumented, duplicated, unknown and miscounted overrides', () => {
        const ports = [{ wpi_number: 1, locode: 'BBBBB' }];
        expect(checkOverrides([{ wpi_number: 1, locode: 'AAAAA' }], [override], 1)[0]).toContain('data has "AAAAA"');
        expect(checkOverrides(ports, [{ ...override, source: '' }], 1)[0]).toContain('needs a reason and a source');
        expect(checkOverrides(ports, [override, override], 2)[0]).toContain('duplicated');
        expect(checkOverrides([], [override], 1)[0]).toContain('no such port');
        expect(checkOverrides(ports, [override], 0)[0]).toContain('does not match 1 overrides');
    });
});

describe('port JSON Schema', () => {
    test('is generated from the Port interface and describes the data', () => {
        const schema = toJsonSchema(readPortSchema()) as {
            properties: Record<string, { type: string | string[]; description?: string }>;
            required: string[];
        };
        const [port] = JSON.parse(readFileSync('data/ports.json', 'utf8')) as Array<Record<string, unknown>>;
        expect([...schema.required].sort()).toEqual(Object.keys(port).sort());
        expect(schema.properties.wpi_number.type).toBe('number');
        expect(schema.properties.locode.type).toEqual(['string', 'null']);
        expect(schema.properties.country_code.description).toBe('ISO 3166-1 alpha-2 country code');
        expect(schema.properties.tidal_range_m.description).toBeUndefined();
    });
});

describe('clean_wpi.py', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'seaport-clean-')); });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    const feature = (wpi: number, locode: string, underkeel: string) => ({
        properties: {
            World_Port_Index_Number: wpi, UN_LOCODE: locode, Country_Code: 'Testland', Main_Port_Name: `Port ${wpi}`,
            Latitude: 1, Longitude: 2, Underkeel_Clearance_Management_: underkeel
        }
    });

    function clean(features: object[], overrides: object[]) {
        const file = (name: string) => path.join(dir, name);
        writeFileSync(file('source.geojson'), JSON.stringify({ features }));
        writeFileSync(file('overrides.json'), JSON.stringify(overrides));
        const run = spawnSync('python3', ['scripts/clean_wpi.py', file('source.geojson'), '--edition', 'Test',
            '--output', file('ports.json'), '--metadata', file('metadata.json'), '--overrides', file('overrides.json')], { encoding: 'utf8' });
        const read = (name: string) => existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) : null;
        return { status: run.status, stderr: run.stderr, ports: read('ports.json'), metadata: read('metadata.json') };
    }

    test('reads the categorical underkeel clearance column', () => {
        const { ports } = clean([feature(1, 'TTAAA', 'None'), feature(2, 'TTBBB', 'Static'), feature(3, 'TTCCC', 'Unknown')], []);
        expect(ports.map((p: { underkeel_clearance_mgmt: unknown }) => p.underkeel_clearance_mgmt)).toEqual([false, true, null]);
    });

    test('reads the CSV published by NGA like the GeoJSON export', () => {
        const file = (name: string) => path.join(dir, name);
        writeFileSync(file('none.json'), '[]');
        writeFileSync(file('wpi.csv'), '\uFEFFWorld Port Index Number,Main Port Name,UN/LOCODE,Country Code,Tidal Range (m),' +
            'Underkeel Clearance Management System,Services -Steam,Standard Nautical Chart,Latitude,Longitude\r\n' +
            '9510.1,"Port, One",TT AAA,Testland,0.0,Dynamic,Yes,"12331, 12333",1.5,-2\r\n' +
            '20.0,Port Two,TT BBB,Testland,1.2,None,No,18400,3,4\r\n');
        const run = spawnSync('python3', ['scripts/clean_wpi.py', file('wpi.csv'), '--edition', 'Test', '--output', file('ports.json'),
            '--metadata', file('metadata.json'), '--overrides', file('none.json')], { encoding: 'utf8' });
        expect(run.stderr).toBe('');
        const ports = JSON.parse(readFileSync(file('ports.json'), 'utf8'));
        expect(ports).toMatchObject([
            { wpi_number: 20, locode: 'TTBBB', tidal_range_m: 1.2, underkeel_clearance_mgmt: false, service_steam: false, standard_nautical_chart: 18400 },
            { wpi_number: 9510.1, name: 'Port, One', locode: 'TTAAA', tidal_range_m: null, underkeel_clearance_mgmt: true, service_steam: true,
                standard_nautical_chart: null, latitude: 1.5, longitude: -2 }
        ]);
    });

    test('applies overrides and counts them in the metadata', () => {
        const { status, ports, metadata } = clean([feature(1, 'XXAAA', 'Unknown')],
            [{ wpi_number: 1, field: 'locode', from: 'XXAAA', to: 'TTAAA', reason: 'r', source: 's' }]);
        expect(status).toBe(0);
        expect(ports[0].locode).toBe('TTAAA');
        expect(metadata.overrides_applied).toBe(1);
    });

    test('stops without writing when an override is stale', () => {
        const { status, stderr, ports } = clean([feature(1, 'TTAAA', 'Unknown')],
            [{ wpi_number: 1, field: 'locode', from: 'XXAAA', to: 'TTAAA', reason: 'r', source: 's' }]);
        expect(status).not.toBe(0);
        expect(stderr).toContain("WPI 1 locode: expected 'XXAAA', source has 'TTAAA'");
        expect(ports).toBeNull();
    });
});

describe('time zones', () => {
    test('only IANA names of places are accepted', () => {
        expect(['Asia/Singapore', 'America/Argentina/Ushuaia'].every(isUsableTimezone)).toBe(true);
        expect(['Etc/GMT+6', 'UTC', 'Mars/Olympus', ''].some(isUsableTimezone)).toBe(false);
    });
});

describe('UN/LOCODE review', () => {
    // Columns: change, country, location, name, ASCII name, subdivision, function, status, date, IATA, coordinates, remarks
    const csv = [
        ',TT,,.TESTLAND,,,,,,,,',
        '=,TT,,Old = New,Old = New,,,,,,,',
        ',TT,AAA,"Alpha, Port",Alpha,,1-------,RL,0101,,0100N 00200E,',
        ',TT,INL,Inland,Inland,,--3-----,RL,0101,,0100N 00200E,',
        ',TT,NEW,São Novo,Sao Novo,,1-------,RL,0101,,0502S 01000W,',
        ',TT,BIG,Big City,Big City,,1-------,RL,0101,,0500S 01000W,',
        ',XX,FOR,Foreign,Foreign,,1-------,RL,0101,,0500S 01000W,'
    ].join('\n');
    const port = (wpi_number: number, locode: string | null, latitude = 1, longitude = 2, name = 'Port') =>
        ({ wpi_number, locode, name, alternate_name: null, country_code: 'TT', latitude, longitude });

    test('parses quoted fields and coordinates', () => {
        expect(parseCsvLine('a,"b, ""c""",')).toEqual(['a', 'b, "c"', '']);
        expect(parseCoordinates('0530S 01015W')).toEqual({ lat: -5.5, lon: -10.25 });
        expect(parseCoordinates('')).toBeNull();
        expect(parseUnlocode(csv).map(e => e.locode)).toEqual(['TTAAA', 'TTINL', 'TTNEW', 'TTBIG', 'XXFOR']);
    });

    test('reports unknown codes, codes without the port function, and nearby proposals', () => {
        const review = reviewLocodes([
            port(1, 'TTAAA'), port(2, 'TTZZZ'), port(3, 'TTINL'), port(4, null, -5, -10, 'Sao Novo'), port(5, null, 40, 40), port(6, 'TTBIG')
        ], parseUnlocode(csv));
        expect(review.not_listed.map(r => r.locode)).toEqual(['TTZZZ']);
        expect(review.no_port_function.map(r => r.locode)).toEqual(['TTINL']);
        expect(review.proposals).toHaveLength(1);
        expect(review.proposals[0]).toMatchObject({
            wpi_number: 4,
            candidates: [{ locode: 'TTNEW', name_match: true }, { locode: 'TTBIG', name_match: false, distance_km: 0, in_use_by: [6] }]
        });
    });

    test('a review that no longer matches the data is out of date', () => {
        const review = { not_listed: [], no_port_function: [{ wpi_number: 1, locode: 'TTINL' }], proposals: [{ wpi_number: 2 }] };
        expect(checkReview([{ wpi_number: 1, locode: 'TTINL' }, { wpi_number: 2, locode: null }], review)).toEqual([]);
        expect(checkReview([{ wpi_number: 1, locode: null }, { wpi_number: 2, locode: 'TTNEW' }], review)[0]).toContain('WPI 1, 2');
    });
});

describe('edition check', () => {
    const recorded = { edition: 'April 2025', source_sha256: 'aaa', unlocode_edition: '2025-1' };

    test('finds the newest official UN/LOCODE release', () => {
        const link = (e: string) => `<a href="https://example.org/-/jobs/artifacts/${e}/download?job=package-release">`;
        expect(latestUnlocodeEdition(link('2025-1') + link('2025-2') + link('2024-2'))).toBe('2025-2');
        expect(() => latestUnlocodeEdition('<html></html>')).toThrow(/Has the page changed/);
    });

    test('reports only what changed', () => {
        expect(editionReport(recorded, { wpiSha256: 'aaa', unlocodeEdition: '2025-1' }, '')).toBeNull();
        const wpi = { wpiSha256: 'bbb', unlocodeEdition: '2025-1' };
        const report = editionReport(recorded, wpi, 'Ports: 1 → 2')!;
        expect(report).toContain('Ports: 1 → 2');
        expect(report).toContain(editionMarker(wpi));
        expect(report).not.toContain('## UN/LOCODE');
        expect(editionReport(recorded, { wpiSha256: 'aaa', unlocodeEdition: '2025-2' }, '')).not.toContain('## World Port Index');
    });

    test('ignores fields that the WPI does not contain', () => {
        const current = [{ wpi_number: 1, name: 'A', timezone: 'Asia/Singapore', standard_nautical_chart: 0 }];
        expect(diffWithExport(current, [{ wpi_number: 1, name: 'A', standard_nautical_chart: null }])).toContain('Changed: 0');
        expect(diffWithExport(current, [{ wpi_number: 1, name: 'B', standard_nautical_chart: null }])).toContain('Changed: 1');
    });
});
