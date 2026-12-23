/**
 * Compares two versions of the cleaned port dataset (data/ports.json format), keyed by wpi_number.
 * Used by scripts/diff_datasets.ts; kept separate so it can be unit-tested.
 */

export type PortRecord = Record<string, unknown> & { wpi_number: number };

/** Field categories reported in a diff. Fields not listed here are reported under `other`. */
export const DIFF_CATEGORIES: Record<string, (field: string) => boolean> = {
    identity: f => ['locode', 'name', 'alternate_name', 'country_code', 'country_name', 'region', 'water_body', 'timezone'].includes(f),
    coordinates: f => f === 'latitude' || f === 'longitude',
    depths: f => f.endsWith('_depth_m') || f === 'tidal_range_m' || f === 'entrance_width_m',
    vessel_limits: f => f.includes('max_vessel_'),
    facilities: f => /^(facility_|crane_|lift_)/.test(f) || f === 'dry_dock' || f === 'railway' || f === 'repairs',
    services: f => /^(service_|supply_|pilotage_|tugs_|comm_)/.test(f)
};

export interface FieldChange {
    field: string;
    category: string;
    before: unknown;
    after: unknown;
}

export interface PortChange {
    wpi_number: number;
    name: unknown;
    changes: FieldChange[];
}

export interface DatasetDiff {
    summary: {
        before_count: number;
        after_count: number;
        added: number;
        removed: number;
        changed: number;
        /** Number of changed ports per category */
        changed_by_category: Record<string, number>;
    };
    added: Array<{ wpi_number: number; name: unknown; locode: unknown }>;
    removed: Array<{ wpi_number: number; name: unknown; locode: unknown }>;
    changed: PortChange[];
}

export interface DiffOptions {
    /** Ignore coordinate moves smaller than this many degrees (default 0: report every change). */
    coordinateTolerance?: number;
}

export function categoryOf(field: string): string {
    for (const [category, test] of Object.entries(DIFF_CATEGORIES)) {
        if (test(field)) return category;
    }
    return 'other';
}

function indexByWpi(records: PortRecord[], label: string): Map<number, PortRecord> {
    if (!Array.isArray(records)) throw new TypeError(`${label} dataset must be an array of port records.`);
    const map = new Map<number, PortRecord>();
    for (const record of records) {
        if (typeof record?.wpi_number !== 'number') throw new TypeError(`${label} dataset has a record without a numeric wpi_number.`);
        if (map.has(record.wpi_number)) throw new Error(`${label} dataset has duplicate wpi_number ${record.wpi_number}.`);
        map.set(record.wpi_number, record);
    }
    return map;
}

const summarize = (r: PortRecord) => ({ wpi_number: r.wpi_number, name: r.name ?? null, locode: r.locode ?? null });

/** Computes the differences between two datasets. Output is sorted by wpi_number. */
export function diffDatasets(before: PortRecord[], after: PortRecord[], options: DiffOptions = {}): DatasetDiff {
    const tolerance = options.coordinateTolerance ?? 0;
    const a = indexByWpi(before, 'Old');
    const b = indexByWpi(after, 'New');
    const byNumber = (x: { wpi_number: number }, y: { wpi_number: number }) => x.wpi_number - y.wpi_number;

    const added = [...b.values()].filter(r => !a.has(r.wpi_number)).map(summarize).sort(byNumber);
    const removed = [...a.values()].filter(r => !b.has(r.wpi_number)).map(summarize).sort(byNumber);
    const changed: PortChange[] = [];
    const changedByCategory: Record<string, number> = {};

    for (const [wpi, oldRecord] of a) {
        const newRecord = b.get(wpi);
        if (!newRecord) continue;
        const fields = new Set([...Object.keys(oldRecord), ...Object.keys(newRecord)]);
        const changes: FieldChange[] = [];
        for (const field of [...fields].sort()) {
            const before = oldRecord[field] ?? null;
            const after = newRecord[field] ?? null;
            if (JSON.stringify(before) === JSON.stringify(after)) continue;
            const category = categoryOf(field);
            if (category === 'coordinates' && typeof before === 'number' && typeof after === 'number'
                && Math.abs(before - after) <= tolerance) continue;
            changes.push({ field, category, before, after });
        }
        if (changes.length > 0) {
            changed.push({ wpi_number: wpi, name: newRecord.name ?? oldRecord.name ?? null, changes });
            for (const category of new Set(changes.map(c => c.category))) {
                changedByCategory[category] = (changedByCategory[category] ?? 0) + 1;
            }
        }
    }
    changed.sort(byNumber);

    return {
        summary: {
            before_count: a.size,
            after_count: b.size,
            added: added.length,
            removed: removed.length,
            changed: changed.length,
            changed_by_category: changedByCategory
        },
        added,
        removed,
        changed
    };
}

const fmt = (value: unknown): string => (value === null ? '∅' : JSON.stringify(value));

/** Renders a diff as human-readable text. `maxPorts` caps how many changed ports are listed. */
export function formatDiff(diff: DatasetDiff, maxPorts: number = 50): string {
    const { summary } = diff;
    const lines = [
        `Ports: ${summary.before_count} → ${summary.after_count}`,
        `Added: ${summary.added}   Removed: ${summary.removed}   Changed: ${summary.changed}`
    ];
    const categories = Object.entries(summary.changed_by_category).sort(([x], [y]) => x.localeCompare(y));
    if (categories.length > 0) {
        lines.push(`Changed ports by category: ${categories.map(([c, n]) => `${c} ${n}`).join(', ')}`);
    }
    const list = (title: string, items: DatasetDiff['added']) => {
        if (items.length === 0) return;
        lines.push('', `${title}:`);
        const sign = title === 'Removed' ? '-' : '+';
        for (const p of items.slice(0, maxPorts)) lines.push(`  ${sign} WPI ${p.wpi_number} ${fmt(p.name)} ${fmt(p.locode)}`);
        if (items.length > maxPorts) lines.push(`  ... and ${items.length - maxPorts} more`);
    };
    list('Added', diff.added);
    list('Removed', diff.removed);
    if (diff.changed.length > 0) {
        lines.push('', 'Changed:');
        for (const port of diff.changed.slice(0, maxPorts)) {
            lines.push(`  WPI ${port.wpi_number} ${fmt(port.name)}`);
            for (const c of port.changes) lines.push(`    [${c.category}] ${c.field}: ${fmt(c.before)} → ${fmt(c.after)}`);
        }
        if (diff.changed.length > maxPorts) lines.push(`  ... and ${diff.changed.length - maxPorts} more`);
    }
    return lines.join('\n');
}
