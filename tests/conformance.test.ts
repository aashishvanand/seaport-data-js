import { readFileSync } from 'node:fs';
import * as seaports from '../src/index';

interface Case {
    id: string;
    function: string;
    args: unknown[];
    expect: { equals?: unknown; matches?: object; length?: number; throws?: true };
}

const { cases } = JSON.parse(readFileSync('conformance/cases.json', 'utf8')) as { cases: Case[] };

describe('conformance/cases.json', () => {
    test('case ids are unique', () => {
        expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
    });

    test.each(cases)('$id', async ({ function: name, args, expect: expected }) => {
        const fn = (seaports as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name];
        expect(fn).toBeTypeOf('function');
        const known = ['equals', 'matches', 'length', 'throws'];
        expect(Object.keys(expected).length).toBeGreaterThan(0);
        expect(Object.keys(expected).filter(k => !known.includes(k))).toEqual([]);

        if (expected.throws) {
            await expect(fn(...args)).rejects.toThrow();
            return;
        }
        const result = await fn(...args);
        if ('equals' in expected) expect(result).toEqual(expected.equals);
        if (expected.matches !== undefined) expect(result).toMatchObject(expected.matches);
        if (expected.length !== undefined) expect(result).toHaveLength(expected.length);
    });
});
