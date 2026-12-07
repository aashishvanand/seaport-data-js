/**
 * Internal text-matching helpers for name search.
 * @module
 * @private
 */

/**
 * Folds text for matching: strips diacritics ("São" → "sao"), lowercases, and collapses whitespace.
 */
export function foldText(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Optimal-string-alignment edit distance (Levenshtein plus adjacent transpositions),
 * returning `max + 1` as soon as the distance is known to exceed `max`.
 */
export function boundedEditDistance(a: string, b: string, max: number): number {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    if (a === b) return 0;

    let prevPrev: number[] = [];
    let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const curr: number[] = [i];
        let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let value = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                value = Math.min(value, prevPrev[j - 2] + 1);
            }
            curr.push(value);
            if (value < rowMin) rowMin = value;
        }
        if (rowMin > max) return max + 1;
        prevPrev = prev;
        prev = curr;
    }
    return prev[b.length];
}

/** Maximum typo distance tolerated for a query of the given length. */
export function maxTypos(queryLength: number): number {
    if (queryLength < 4) return 0;
    if (queryLength <= 6) return 1;
    if (queryLength <= 10) return 2;
    return 3;
}

/**
 * Match rank of a folded query against a folded name (lower is better), or null for no match:
 *   0 exact, 1 prefix, 2 word prefix, 3 substring, 4 + edit distance for fuzzy matches.
 * Fuzzy matching compares the query against each run of consecutive words in the name with
 * the same word count as the query, and against prefixes of those runs of similar length.
 */
export function matchRank(query: string, name: string, fuzzy: boolean): number | null {
    if (name === query) return 0;
    if (name.startsWith(query)) return 1;
    if (name.includes(' ' + query)) return 2;
    if (name.includes(query)) return 3;
    if (!fuzzy) return null;

    const max = maxTypos(query.length);
    if (max === 0) return null;

    const words = name.split(' ');
    const span = query.split(' ').length;
    let best = max + 1;
    for (let i = 0; i + span <= words.length; i++) {
        const window = words.slice(i, i + span).join(' ');
        best = Math.min(best, boundedEditDistance(query, window, max));
        // Prefixes within the typo budget of the query length, e.g. "roterd" vs "rotter(dam)".
        for (let len = Math.max(1, query.length - max); len <= Math.min(window.length - 1, query.length + max); len++) {
            best = Math.min(best, boundedEditDistance(query, window.slice(0, len), max));
        }
        if (best === 1) break;
    }
    return best <= max ? 4 + best : null;
}
