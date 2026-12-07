/**
 * Vessel-compatibility search.
 * @module
 */

import type { Port, PortFilters } from '../types.js';
import {
    loadData, copyPort, requireNumberInRange, requirePlainObject, requireOptions, normalizeFilters, applyFilters,
    normalizePage, paginate, dryDockState, describeType
} from '../internal.js';

/** Vessel dimensions in metres. At least one dimension or requirement must be given. */
export interface VesselSpec {
    /** Length overall (m) */
    length_m?: number;
    /** Beam (m) */
    beam_m?: number;
    /** Draft (m) */
    draft_m?: number;
}

/** Facility/service requirements; `true` means the port must have it. */
export interface VesselRequirements {
    container_facility?: boolean;
    dry_dock?: boolean;
    pilotage?: boolean;
}

/** Options for {@link findPortsForVessel}. */
export interface VesselSearchOptions {
    /** Facility/service requirements. */
    require?: VesselRequirements;
    /** Restrict candidate ports with ordinary filters. */
    filters?: PortFilters;
    /** Extra under-keel clearance (m) added to the draft for the channel-depth check. Default 0. */
    underKeelClearance_m?: number;
    /** Include ports where some constraint is unknown (no data). Default `true`. */
    includeUnknown?: boolean;
    /** Include ports that fail a constraint. Default `false`. */
    includeIncompatible?: boolean;
    /** Maximum number of results (positive integer). Default: no limit. */
    limit?: number;
    /** Number of results to skip (integer >= 0). Default 0. */
    offset?: number;
}

/** Outcome of a single constraint. `unknown` means the port has no data for it. */
export type ConstraintResult = 'pass' | 'fail' | 'unknown';

/** Name of a checked constraint. */
export type VesselConstraint =
    | 'length' | 'beam' | 'draft' | 'channel_depth' | 'container_facility' | 'dry_dock' | 'pilotage';

/** A single constraint check. */
export interface ConstraintCheck {
    constraint: VesselConstraint;
    result: ConstraintResult;
    /** What the vessel needs (metres, or `true` for a facility) */
    required: number | boolean;
    /** What the port offers, or null if unknown */
    actual: number | boolean | null;
}

/** A port evaluated against a vessel. */
export interface VesselCompatibility {
    port: Port;
    /** `fail` if any check fails; else `unknown` if any check is unknown; else `pass` */
    overall: ConstraintResult;
    checks: ConstraintCheck[];
}

const VESSEL_KEYS = ['length_m', 'beam_m', 'draft_m'] as const;
const REQUIREMENT_KEYS = ['container_facility', 'dry_dock', 'pilotage'] as const;

function dimensionCheck(constraint: VesselConstraint, required: number, actual: number | null): ConstraintCheck {
    return { constraint, required, actual, result: actual === null ? 'unknown' : actual >= required ? 'pass' : 'fail' };
}

function facilityCheck(constraint: VesselConstraint, actual: boolean | null): ConstraintCheck {
    return { constraint, required: true, actual, result: actual === null ? 'unknown' : actual ? 'pass' : 'fail' };
}

const RESULT_ORDER: Record<ConstraintResult, number> = { pass: 0, unknown: 1, fail: 2 };

/**
 * Finds ports that can accommodate a vessel, with a per-constraint `pass` / `fail` / `unknown`
 * result. Missing source data is always `unknown`: never treated as a pass or a fail.
 *
 * Checks: length vs `max_vessel_length_m`, beam vs `max_vessel_beam_m`, draft vs
 * `max_vessel_draft_m`, draft (+ under-keel clearance) vs `channel_depth_m`, plus any required
 * facilities (`facility_container`, dry dock capacity, `pilotage_available`).
 *
 * Results are ordered: all-pass first, then by fewest unknown checks, then by WPI number.
 *
 * @param vessel - Vessel dimensions. See {@link VesselSpec}.
 * @param options - Requirements, filters and result controls. See {@link VesselSearchOptions}.
 * @returns {@link VesselCompatibility} entries.
 * @throws If dimensions are not positive finite numbers, or no constraint is given.
 *
 * @example
 * ```typescript
 * const results = await findPortsForVessel(
 *     { length_m: 300, beam_m: 48, draft_m: 14.5 },
 *     { require: { container_facility: true }, filters: { country_code: 'NL' }, includeUnknown: false }
 * );
 * ```
 */
export async function findPortsForVessel(vessel: VesselSpec, options: VesselSearchOptions = {}): Promise<VesselCompatibility[]> {
    await loadData();
    const spec = requirePlainObject(vessel, 'vessel');
    for (const key of Object.keys(spec)) {
        if (!(VESSEL_KEYS as readonly string[]).includes(key)) {
            throw new Error(`Unrecognized vessel property '${key}'. Allowed: ${VESSEL_KEYS.join(', ')}`);
        }
    }
    const dims: Partial<Record<typeof VESSEL_KEYS[number], number>> = {};
    for (const key of VESSEL_KEYS) {
        if (spec[key] !== undefined) dims[key] = requireNumberInRange(spec[key], `vessel.${key}`, Number.MIN_VALUE, 1e5);
    }

    const opts = requireOptions<VesselSearchOptions>(options, 'vessel options',
        ['require', 'filters', 'underKeelClearance_m', 'includeUnknown', 'includeIncompatible', 'limit', 'offset']);
    const require = opts.require === undefined ? {} : requirePlainObject(opts.require, 'require');
    for (const [key, value] of Object.entries(require)) {
        if (!(REQUIREMENT_KEYS as readonly string[]).includes(key)) {
            throw new Error(`Unrecognized requirement '${key}'. Allowed: ${REQUIREMENT_KEYS.join(', ')}`);
        }
        if (value !== undefined && typeof value !== 'boolean') {
            throw new TypeError(`require.${key} must be a boolean. Received ${describeType(value)}.`);
        }
    }
    for (const key of ['includeUnknown', 'includeIncompatible'] as const) {
        if (opts[key] !== undefined && typeof opts[key] !== 'boolean') {
            throw new TypeError(`${key} must be a boolean. Received ${describeType(opts[key])}.`);
        }
    }
    const ukc = opts.underKeelClearance_m === undefined ? 0 : requireNumberInRange(opts.underKeelClearance_m, 'underKeelClearance_m', 0, 1e3);
    const includeUnknown = opts.includeUnknown ?? true;
    const includeIncompatible = opts.includeIncompatible ?? false;
    const page = normalizePage(opts);

    const required = REQUIREMENT_KEYS.filter(key => require[key] === true);
    if (Object.keys(dims).length === 0 && required.length === 0) {
        throw new Error('findPortsForVessel needs at least one vessel dimension or facility requirement.');
    }

    const results: Array<VesselCompatibility & { unknowns: number }> = [];
    for (const port of applyFilters(normalizeFilters(opts.filters))) {
        const checks: ConstraintCheck[] = [];
        if (dims.length_m !== undefined) checks.push(dimensionCheck('length', dims.length_m, port.max_vessel_length_m));
        if (dims.beam_m !== undefined) checks.push(dimensionCheck('beam', dims.beam_m, port.max_vessel_beam_m));
        if (dims.draft_m !== undefined) {
            checks.push(dimensionCheck('draft', dims.draft_m, port.max_vessel_draft_m));
            checks.push(dimensionCheck('channel_depth', dims.draft_m + ukc, port.channel_depth_m));
        }
        if (require.container_facility === true) checks.push(facilityCheck('container_facility', port.facility_container));
        if (require.dry_dock === true) checks.push(facilityCheck('dry_dock', dryDockState(port)));
        if (require.pilotage === true) checks.push(facilityCheck('pilotage', port.pilotage_available));

        const overall: ConstraintResult = checks.some(c => c.result === 'fail')
            ? 'fail'
            : checks.some(c => c.result === 'unknown') ? 'unknown' : 'pass';
        if (overall === 'fail' && !includeIncompatible) continue;
        if (overall === 'unknown' && !includeUnknown) continue;
        results.push({ port, overall, checks, unknowns: checks.filter(c => c.result === 'unknown').length });
    }

    results.sort((a, b) =>
        RESULT_ORDER[a.overall] - RESULT_ORDER[b.overall] || a.unknowns - b.unknowns || a.port.wpi_number - b.port.wpi_number);
    return paginate(results, page).map(({ port, overall, checks }) => ({ port: copyPort(port), overall, checks }));
}
