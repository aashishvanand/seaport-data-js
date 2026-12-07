/**
 * Filter-discovery functions: list the valid values for country, region and water-body filters.
 * @module
 */

import { loadData, getData, requireCountryCode, requireOptions, normalizePage } from '../internal.js';

/** A country present in the dataset. */
export interface CountryInfo {
    /** ISO 3166-1 alpha-2 code */
    code: string;
    /** Country name as published by NGA (the most common one, if several share a code) */
    name: string;
    /** Number of ports */
    port_count: number;
}

/** A region or water body present in the dataset. */
export interface NamedGroupInfo {
    /** Exact name, usable as a filter value */
    name: string;
    /** ISO country codes with ports in this group, sorted */
    country_codes: string[];
    /** Number of ports */
    port_count: number;
}

/** Options for {@link getRegions} and {@link getWaterBodies}. */
export interface GroupListOptions {
    /**
     * Only consider ports in this country: groups without such ports are omitted, and
     * `port_count` / `country_codes` then describe only this country's ports in each group.
     */
    country_code?: string;
    /** Maximum number of results (positive integer). Default: no limit. */
    limit?: number;
    /** Number of results to skip (integer >= 0). Default 0. */
    offset?: number;
}

/**
 * Lists every country with ports, sorted by code.
 *
 * @returns {@link CountryInfo} entries (about 190).
 *
 * @example
 * ```typescript
 * const countries = await getCountries();
 * // [{ code: 'AE', name: 'United Arab Emirates', port_count: 30 }, ...]
 * ```
 */
export async function getCountries(): Promise<CountryInfo[]> {
    await loadData();
    const byCode = new Map<string, { count: number; names: Map<string, number> }>();
    for (const port of getData()) {
        if (!port.country_code) continue;
        let entry = byCode.get(port.country_code);
        if (!entry) {
            entry = { count: 0, names: new Map() };
            byCode.set(port.country_code, entry);
        }
        entry.count++;
        if (port.country_name) entry.names.set(port.country_name, (entry.names.get(port.country_name) ?? 0) + 1);
    }

    return [...byCode.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([code, { count, names }]) => ({
            code,
            name: [...names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? code,
            port_count: count
        }));
}

function listGroups(field: 'region' | 'water_body', options: unknown): NamedGroupInfo[] {
    const opts = requireOptions<GroupListOptions>(options, `${field} options`, ['country_code', 'limit', 'offset']);
    const country = opts.country_code === undefined ? null : requireCountryCode(opts.country_code);
    const page = normalizePage(opts);

    const groups = new Map<string, { count: number; countries: Set<string> }>();
    for (const port of getData()) {
        const name = port[field];
        if (!name) continue;
        if (country !== null && port.country_code !== country) continue;
        let entry = groups.get(name);
        if (!entry) {
            entry = { count: 0, countries: new Set() };
            groups.set(name, entry);
        }
        entry.count++;
        if (port.country_code) entry.countries.add(port.country_code);
    }

    const sorted = [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, { count, countries }]) => ({ name, country_codes: [...countries].sort(), port_count: count }));
    return sorted.slice(page.offset, page.limit === Infinity ? undefined : page.offset + page.limit);
}

/**
 * Lists NGA regions with ports, sorted by name.
 *
 * @param options - Optionally restrict to a country and paginate. See {@link GroupListOptions}.
 * @returns {@link NamedGroupInfo} entries; `name` is a valid `region` filter value.
 */
export async function getRegions(options: GroupListOptions = {}): Promise<NamedGroupInfo[]> {
    await loadData();
    return listGroups('region', options);
}

/**
 * Lists bodies of water with ports, sorted by name.
 *
 * @param options - Optionally restrict to a country and paginate. See {@link GroupListOptions}.
 * @returns {@link NamedGroupInfo} entries; `name` is a valid `water_body` filter value.
 */
export async function getWaterBodies(options: GroupListOptions = {}): Promise<NamedGroupInfo[]> {
    await loadData();
    return listGroups('water_body', options);
}
