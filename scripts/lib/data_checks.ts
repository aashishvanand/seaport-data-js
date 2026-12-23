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
