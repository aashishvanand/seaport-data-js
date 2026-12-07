import { foldText, boundedEditDistance, matchRank, maxTypos } from '../src/text';
import {
    haversineDistance, distanceToSegment, inBoundingBox, fromKm, toKm, toUnitVector, segmentCap, outsideSegmentCap
} from '../src/geo';

describe('text helpers', () => {
    test('foldText strips diacritics, lowercases and collapses whitespace', () => {
        expect(foldText('  São   Tomé ')).toBe('sao tome');
        expect(foldText('ÅLESUND')).toBe('alesund');
    });

    test('boundedEditDistance counts edits and transpositions, capped at max + 1', () => {
        expect(boundedEditDistance('rotterdam', 'roterdam', 3)).toBe(1);
        expect(boundedEditDistance('abcd', 'abdc', 3)).toBe(1);
        expect(boundedEditDistance('kitten', 'sitting', 3)).toBe(3);
        expect(boundedEditDistance('kitten', 'sitting', 2)).toBe(3);
        expect(boundedEditDistance('a', 'abcdef', 2)).toBe(3);
    });

    test('matchRank orders exact < prefix < word prefix < substring < fuzzy', () => {
        expect(matchRank('rotterdam', 'rotterdam', true)).toBe(0);
        expect(matchRank('rotter', 'rotterdam', true)).toBe(1);
        expect(matchRank('said', 'port said', true)).toBe(2);
        expect(matchRank('terda', 'rotterdam', true)).toBe(3);
        expect(matchRank('roterdam', 'rotterdam', true)).toBe(5);
        expect(matchRank('roterdam', 'rotterdam', false)).toBeNull();
        expect(maxTypos(3)).toBe(0);
    });
});

describe('geo helpers', () => {
    test('haversine distance and unit conversion', () => {
        expect(haversineDistance(0, 0, 0, 1)).toBeCloseTo(111.19, 1);
        expect(fromKm(1.852, 'nm')).toBeCloseTo(1);
        expect(toKm(1, 'mi')).toBeCloseTo(1.609344);
    });

    test('distanceToSegment handles interior, before-start, beyond-end and zero-length cases', () => {
        const a = { lat: 0, lon: 0 };
        const b = { lat: 0, lon: 10 };
        const mid = distanceToSegment({ lat: 1, lon: 5 }, a, b);
        expect(mid.distance).toBeCloseTo(haversineDistance(1, 5, 0, 5), 0);
        expect(mid.along).toBeCloseTo(haversineDistance(0, 0, 0, 5), 0);
        expect(distanceToSegment({ lat: 0, lon: -3 }, a, b).distance).toBeCloseTo(haversineDistance(0, -3, 0, 0), 3);
        expect(distanceToSegment({ lat: 0, lon: 13 }, a, b).distance).toBeCloseTo(haversineDistance(0, 13, 0, 10), 3);
        expect(distanceToSegment({ lat: 1, lon: 1 }, a, a)).toEqual({ distance: haversineDistance(1, 1, 0, 0), along: 0 });
        // Behind A by bearing but just past B across the antimeridian: nearest is B, not A.
        const wrap = distanceToSegment({ lat: 0, lon: -179.9 }, { lat: 0, lon: 0 }, { lat: 0, lon: 179.9 });
        expect(wrap.distance).toBeCloseTo(haversineDistance(0, -179.9, 0, 179.9), 3);
        expect(wrap.distance).toBeLessThan(50);
    });

    test('inBoundingBox handles the antimeridian', () => {
        const box = { south: -10, west: 170, north: 10, east: -170 };
        expect(inBoundingBox(0, 175, box)).toBe(true);
        expect(inBoundingBox(0, -175, box)).toBe(true);
        expect(inBoundingBox(0, 0, box)).toBe(false);
        expect(inBoundingBox(20, 175, box)).toBe(false);
    });
});

describe('segment cap prefilter', () => {
    // Deterministic pseudo-random points
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const point = () => ({ lat: rnd() * 180 - 90, lon: rnd() * 360 - 180 });

    test('never rejects a point that is within maxKm of the segment', () => {
        for (let i = 0; i < 5000; i++) {
            const a = point();
            const b = rnd() < 0.5 ? { lat: a.lat + rnd() * 10 - 5, lon: a.lon + rnd() * 10 - 5 } : point();
            const p = point();
            const maxKm = rnd() * 3000;
            const { distance } = distanceToSegment(p, a, b);
            if (distance <= maxKm) {
                expect(outsideSegmentCap(toUnitVector(p.lat, p.lon), segmentCap(a, b), maxKm)).toBe(false);
            }
        }
    });

    test('rejects points far from a short segment', () => {
        const cap = segmentCap({ lat: 0, lon: 0 }, { lat: 0, lon: 1 });
        expect(outsideSegmentCap(toUnitVector(10, 0.5), cap, 100)).toBe(true);
        expect(outsideSegmentCap(toUnitVector(0.5, 0.5), cap, 100)).toBe(false);
    });

    test('antipodal endpoints and huge radii disable pruning', () => {
        expect(segmentCap({ lat: 0, lon: 0 }, { lat: 0, lon: 180 }).halfAngle).toBe(Math.PI);
        const cap = segmentCap({ lat: 0, lon: 0 }, { lat: 0, lon: 1 });
        expect(outsideSegmentCap(toUnitVector(0, 180), cap, 25000)).toBe(false);
    });
});
