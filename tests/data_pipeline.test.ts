import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCoverage, checkOverrides, fieldCoverage, type Override } from '../scripts/lib/data_checks';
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
