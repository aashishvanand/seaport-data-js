/**
 * Comparison of the committed dataset with the current upstream editions, used by
 * scripts/check_editions.ts.
 */

import { diffDatasets, formatDiff, type PortRecord } from './dataset_diff';

export interface EditionState {
    /** SHA-256 of the current WPI CSV */
    wpiSha256: string;
    /** Newest official UN/LOCODE release, e.g. "2025-1" */
    unlocodeEdition: string;
}

/** Finds the newest official release linked from https://unlocode.unece.org/publications. */
export function latestUnlocodeEdition(html: string): string {
    const editions = [...html.matchAll(/\/jobs\/artifacts\/(\d{4}-[12])\/download/g)].map(m => m[1]).sort();
    if (editions.length === 0) throw new Error('No UN/LOCODE release link found on the publications page. Has the page changed?');
    return editions[editions.length - 1];
}

/** Identifies a pair of editions, so the same finding is reported only once. */
export function editionMarker(state: EditionState): string {
    return `<!-- editions: wpi=${state.wpiSha256} unlocode=${state.unlocodeEdition} -->`;
}

/** Fields that do not come from the WPI, so a freshly cleaned export lacks them. */
const DERIVED_FIELDS = ['timezone'];

export function diffWithExport(current: PortRecord[], cleaned: PortRecord[]): string {
    const comparable = current.map(port => {
        const copy: PortRecord = { ...port };
        for (const field of DERIVED_FIELDS) delete copy[field];
        // The April 2025 data has 0 where the export has no chart number.
        if (copy.standard_nautical_chart === 0) copy.standard_nautical_chart = null;
        return copy;
    });
    return formatDiff(diffDatasets(comparable, cleaned), 25);
}

/** Issue text, or null when both editions are the ones already in use. */
export function editionReport(
    recorded: { edition: unknown; source_sha256: unknown; unlocode_edition: unknown },
    latest: EditionState,
    wpiChanges: string
): string | null {
    const wpiChanged = latest.wpiSha256 !== recorded.source_sha256;
    const unlocodeChanged = latest.unlocodeEdition !== recorded.unlocode_edition;
    if (!wpiChanged && !unlocodeChanged) return null;

    const lines = ['Nothing has been changed automatically. The refresh steps are in the README under "Refreshing the data".', ''];
    if (wpiChanged) {
        lines.push('## World Port Index', '',
            `The CSV published by NGA differs from the source of the committed data (${String(recorded.edition)}).`, '',
            `- Published SHA-256: \`${latest.wpiSha256}\``,
            `- Recorded SHA-256: \`${String(recorded.source_sha256)}\``, '',
            'Changes after cleaning and applying `data/overrides.json`:', '',
            '```', wpiChanges, '```', '');
    }
    if (unlocodeChanged) {
        lines.push('## UN/LOCODE', '',
            `Release ${latest.unlocodeEdition} is out. LOCODEs were last checked against ${String(recorded.unlocode_edition)}. Run \`npm run check:locodes\` with the new release.`, '');
    }
    lines.push(editionMarker(latest));
    return lines.join('\n') + '\n';
}
