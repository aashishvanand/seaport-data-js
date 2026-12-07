/**
 * Aggregated statistics by country, region, or water body.
 * @module
 */

import type { Port, BooleanPortField, NumericPortField } from '../types.js';
import { loadData, getCountryIndex, getData, requireCountryCode, describeType, dryDockState } from '../internal.js';

/** Minimum, maximum and coverage of a numeric field within a group. */
export interface NumericFieldRange {
    /** Smallest known value, or null if no port in the group has a value */
    min: number | null;
    /** Largest known value, or null if no port in the group has a value */
    max: number | null;
    /** Number of ports with a known value */
    known: number;
}

/** Three-state coverage counts for a boolean field within a group. */
export interface FieldCoverage {
    /** Recorded as present */
    true: number;
    /** Recorded as absent */
    false: number;
    /** Not recorded by NGA */
    unknown: number;
}

/** Numeric fields summarized in {@link PortStats.depthRanges}. */
export const STATS_RANGE_FIELDS = [
    'channel_depth_m', 'anchorage_depth_m', 'cargo_pier_depth_m', 'oil_terminal_depth_m',
    'max_vessel_length_m', 'max_vessel_beam_m', 'max_vessel_draft_m'
] as const satisfies readonly NumericPortField[];

/** Facility/service fields summarized in {@link PortStats.coverage}. `dry_dock` is derived. */
export const STATS_COVERAGE_FIELDS = [
    'facility_container', 'facility_ro_ro', 'facility_solid_bulk', 'facility_liquid_bulk', 'facility_breakbulk',
    'facility_oil_terminal', 'facility_lng_terminal', 'pilotage_available', 'pilotage_compulsory',
    'tugs_assistance', 'crane_container', 'supply_fuel_oil', 'supply_potable_water', 'medical_facilities',
    'garbage_disposal'
] as const satisfies readonly BooleanPortField[];

/**
 * Aggregated statistics for a group of ports.
 *
 * Unknown values are never counted as present or absent: see {@link FieldCoverage}.
 */
export interface PortStats {
    /** Total number of ports in the group (0 for an empty or unknown group) */
    total: number;
    /** Count of ports grouped by harbor size (ports with no recorded size are omitted) */
    byHarborSize: Record<string, number>;
    /** Count of ports grouped by harbor type (ports with no recorded type are omitted) */
    byHarborType: Record<string, number>;
    /** Number of ports recorded as having container handling facilities */
    withContainerFacility: number;
    /** Min/max/known count for key depth and vessel-size fields */
    depthRanges: Record<typeof STATS_RANGE_FIELDS[number], NumericFieldRange>;
    /** true/false/unknown counts for key facility and service fields, plus derived `dry_dock` */
    coverage: Record<typeof STATS_COVERAGE_FIELDS[number] | 'dry_dock', FieldCoverage>;
}

/** @deprecated Use {@link PortStats}; kept for backward compatibility. */
export type PortCountryStats = PortStats;

/**
 * Aggregates statistics over any group of ports. The single implementation behind every
 * statistics function.
 * @private
 */
function aggregate(ports: readonly Port[]): PortStats {
    const byHarborSize: Record<string, number> = {};
    const byHarborType: Record<string, number> = {};
    const depthRanges = {} as PortStats['depthRanges'];
    const coverage = {} as PortStats['coverage'];
    for (const field of STATS_RANGE_FIELDS) depthRanges[field] = { min: null, max: null, known: 0 };
    for (const field of [...STATS_COVERAGE_FIELDS, 'dry_dock'] as const) coverage[field] = { true: 0, false: 0, unknown: 0 };

    const bump = (c: FieldCoverage, value: boolean | null): void => {
        if (value === true) c.true++;
        else if (value === false) c.false++;
        else c.unknown++;
    };

    for (const port of ports) {
        if (port.harbor_size) byHarborSize[port.harbor_size] = (byHarborSize[port.harbor_size] ?? 0) + 1;
        if (port.harbor_type) byHarborType[port.harbor_type] = (byHarborType[port.harbor_type] ?? 0) + 1;
        for (const field of STATS_RANGE_FIELDS) {
            const value = port[field];
            if (value === null) continue;
            const range = depthRanges[field];
            range.known++;
            range.min = range.min === null ? value : Math.min(range.min, value);
            range.max = range.max === null ? value : Math.max(range.max, value);
        }
        for (const field of STATS_COVERAGE_FIELDS) bump(coverage[field], port[field]);
        bump(coverage.dry_dock, dryDockState(port));
    }

    return {
        total: ports.length,
        byHarborSize,
        byHarborType,
        withContainerFacility: coverage.facility_container.true,
        depthRanges,
        coverage
    };
}

function requireName(value: unknown, name: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new TypeError(`${name} must be a non-empty string. Received ${describeType(value)}.`);
    }
    return value.trim();
}

/**
 * Computes aggregated statistics for ports within a country.
 *
 * @param countryCode - ISO 3166-1 alpha-2 country code. Case-insensitive; surrounding whitespace is ignored.
 * @returns A {@link PortStats} summary (`total: 0` for a well-formed code with no ports).
 * @throws If the country code is not a 2-letter string.
 *
 * @example
 * ```typescript
 * const stats = await getPortStatsByCountry('US');
 * stats.byHarborSize.Large;
 * stats.depthRanges.channel_depth_m; // { min, max, known }
 * stats.coverage.facility_container; // { true, false, unknown }
 * ```
 */
export async function getPortStatsByCountry(countryCode: string = ''): Promise<PortStats> {
    await loadData();
    return aggregate(getCountryIndex().get(requireCountryCode(countryCode)) ?? []);
}

/**
 * Computes aggregated statistics for ports in an NGA region (exact name; see getRegions()).
 *
 * @param region - Region name, e.g. "India East Coast".
 * @returns A {@link PortStats} summary (`total: 0` for an unknown region).
 * @throws If `region` is not a non-empty string.
 */
export async function getPortStatsByRegion(region: string): Promise<PortStats> {
    await loadData();
    const name = requireName(region, 'region');
    return aggregate(getData().filter(p => p.region === name));
}

/**
 * Computes aggregated statistics for ports on a body of water (exact name; see getWaterBodies()).
 *
 * @param waterBody - Water body name, e.g. "Singapore Strait".
 * @returns A {@link PortStats} summary (`total: 0` for an unknown water body).
 * @throws If `waterBody` is not a non-empty string.
 */
export async function getPortStatsByWaterBody(waterBody: string): Promise<PortStats> {
    await loadData();
    const name = requireName(waterBody, 'waterBody');
    return aggregate(getData().filter(p => p.water_body === name));
}
