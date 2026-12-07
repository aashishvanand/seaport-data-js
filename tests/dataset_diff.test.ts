import { readFileSync } from 'node:fs';
import { diffDatasets, formatDiff, categoryOf, type PortRecord } from '../scripts/lib/dataset_diff';

const load = (name: string): PortRecord[] => JSON.parse(readFileSync(`tests/fixtures/${name}`, 'utf8'));
const before = load('ports.before.json');
const after = load('ports.after.json');

describe('dataset diff', () => {
    test('reports added, removed and changed ports', () => {
        const diff = diffDatasets(before, after);
        expect(diff.summary).toMatchObject({ before_count: 3, after_count: 3, added: 1, removed: 1, changed: 2 });
        expect(diff.added).toEqual([{ wpi_number: 4, name: 'Delta', locode: null }]);
        expect(diff.removed).toEqual([{ wpi_number: 3, name: 'Charlie', locode: 'CCCCC' }]);
        const bravo = diff.changed.find(c => c.wpi_number === 2)!;
        expect(bravo.changes).toEqual([
            { field: 'facility_container', category: 'facilities', before: null, after: true },
            { field: 'locode', category: 'identity', before: 'BBBBB', after: 'BBBBX' }
        ]);
        expect(diff.summary.changed_by_category).toEqual({ coordinates: 1, depths: 1, facilities: 1, identity: 1 });
    });

    test('coordinate tolerance ignores tiny moves', () => {
        const diff = diffDatasets(before, after, { coordinateTolerance: 0.001 });
        const alpha = diff.changed.find(c => c.wpi_number === 1)!;
        expect(alpha.changes.map(c => c.field)).toEqual(['channel_depth_m']);
    });

    test('identical datasets produce an empty diff', () => {
        const diff = diffDatasets(before, before);
        expect(diff.summary).toMatchObject({ added: 0, removed: 0, changed: 0 });
        expect(formatDiff(diff)).toContain('Changed: 0');
    });

    test('human-readable output lists changes', () => {
        const text = formatDiff(diffDatasets(before, after));
        expect(text).toContain('+ WPI 4 "Delta"');
        expect(text).toContain('- WPI 3 "Charlie"');
        expect(text).toContain('[identity] locode: "BBBBB" → "BBBBX"');
    });

    test('rejects malformed datasets', () => {
        expect(() => diffDatasets([{ wpi_number: 1 }, { wpi_number: 1 }], [])).toThrow(/duplicate/);
        expect(() => diffDatasets([{} as PortRecord], [])).toThrow(TypeError);
    });

    test('categorizes fields', () => {
        expect(categoryOf('max_vessel_draft_m')).toBe('vessel_limits');
        expect(categoryOf('supply_fuel_oil')).toBe('services');
        expect(categoryOf('crane_container')).toBe('facilities');
        expect(categoryOf('navarea')).toBe('other');
    });
});
