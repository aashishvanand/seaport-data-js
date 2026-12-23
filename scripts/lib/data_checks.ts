/**
 * Dataset-level checks used by scripts/validate_data.ts. Each returns a list of error messages.
 */

type PortRecord = Record<string, unknown>;

/** One entry of data/overrides.json: a sourced correction to the published WPI data. */
export interface Override {
    wpi_number: number;
    field: string;
    /** Value in the WPI export. scripts/clean_wpi.py stops if the export no longer has it. */
    from: unknown;
    to: unknown;
    reason: string;
    source: string;
}

/**
 * Fields allowed to have no data. Remove an entry once the field is populated.
 * underkeel_clearance_mgmt: clean_wpi.py used to drop its values; needs a re-run on the WPI
 * export to fill it (issue #70).
 */
export const KNOWN_EMPTY_FIELDS: readonly string[] = ['underkeel_clearance_mgmt'];

/** Number of non-null values per field. */
export function fieldCoverage(ports: PortRecord[], fields: Iterable<string>): Map<string, number> {
    const coverage = new Map<string, number>();
    for (const field of fields) {
        coverage.set(field, ports.filter(p => p[field] !== null && p[field] !== undefined).length);
    }
    return coverage;
}

/** A field that is null in every record usually means a broken column mapping in clean_wpi.py. */
export function checkCoverage(coverage: Map<string, number>, knownEmpty: readonly string[] = KNOWN_EMPTY_FIELDS): string[] {
    const errors: string[] = [];
    for (const [field, count] of coverage) {
        if (count === 0 && !knownEmpty.includes(field)) {
            errors.push(`'${field}' is null for every port. Check its column mapping in scripts/clean_wpi.py.`);
        } else if (count > 0 && knownEmpty.includes(field)) {
            errors.push(`'${field}' now has data. Remove it from KNOWN_EMPTY_FIELDS in scripts/lib/data_checks.ts.`);
        }
    }
    return errors;
}

/** Checks that every override is documented, unique, and present in the cleaned data. */
export function checkOverrides(ports: PortRecord[], overrides: Override[], appliedCount: unknown): string[] {
    const errors: string[] = [];
    const byWpi = new Map(ports.map(p => [p.wpi_number, p]));
    const seen = new Set<string>();
    for (const o of overrides) {
        const where = `override for WPI ${o.wpi_number} '${o.field}'`;
        const key = `${o.wpi_number}/${o.field}`;
        if (seen.has(key)) errors.push(`${where} is duplicated`);
        seen.add(key);
        if (!o.reason || !o.source) errors.push(`${where} needs a reason and a source`);
        if (o.from === o.to) errors.push(`${where} changes nothing`);

        const port = byWpi.get(o.wpi_number);
        if (!port) errors.push(`${where}: no such port`);
        else if (!(o.field in port)) errors.push(`${where}: no such field`);
        else if (port[o.field] !== o.to) {
            errors.push(`${where}: expected ${JSON.stringify(o.to)}, data has ${JSON.stringify(port[o.field])}`);
        }
    }
    if (appliedCount !== overrides.length) {
        errors.push(`data/metadata.json overrides_applied ${String(appliedCount)} does not match ${overrides.length} overrides`);
    }
    return errors;
}

/** Whether this is an IANA name for a place. Generic `Etc/GMT±n` zones are not useful for a port. */
export function isUsableTimezone(timezone: string): boolean {
    if (!timezone.includes('/') || timezone.startsWith('Etc/')) return false;
    try {
        new Intl.DateTimeFormat('en', { timeZone: timezone });
        return true;
    } catch {
        return false;
    }
}

interface LocodeReviewFile {
    not_listed: Array<{ wpi_number: number; locode: string }>;
    no_port_function: Array<{ wpi_number: number; locode: string }>;
    proposals: Array<{ wpi_number: number }>;
}

/** Checks that data/locode_review.json still describes the LOCODEs in the data. */
export function checkReview(ports: PortRecord[], review: LocodeReviewFile): string[] {
    const locodes = new Map(ports.map(p => [p.wpi_number, p.locode]));
    const stale = [
        ...[...review.not_listed, ...review.no_port_function].filter(r => locodes.get(r.wpi_number) !== r.locode),
        ...review.proposals.filter(r => locodes.get(r.wpi_number) !== null)
    ].map(r => r.wpi_number);
    return stale.length === 0 ? [] :
        [`data/locode_review.json is out of date for WPI ${stale.join(', ')}. Run \`npm run check:locodes\`.`];
}
