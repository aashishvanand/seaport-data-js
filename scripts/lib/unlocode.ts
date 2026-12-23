/**
 * UN/LOCODE parsing and comparison, used by scripts/check_locodes.ts.
 */

import { haversineDistance } from '../../src/geo';
import { foldText } from '../../src/text';

export interface UnlocodeEntry {
    locode: string;
    country: string;
    name: string;
    /** Whether the entry has function 1 (port, as defined in UN/ECE Recommendation 16) */
    isPort: boolean;
    functions: string;
    lat: number | null;
    lon: number | null;
}

export interface ReviewPort {
    wpi_number: number;
    name: string | null;
    alternate_name: string | null;
    country_code: string | null;
    locode: string | null;
    latitude: number;
    longitude: number;
}

export interface Candidate {
    locode: string;
    name: string;
    distance_km: number;
    /** Whether the UN/LOCODE name equals the port's name or alternate name (ignoring case and accents) */
    name_match: boolean;
    /** WPI numbers of ports that already have this LOCODE */
    in_use_by?: number[];
}

export interface LocodeReview {
    not_listed: Array<{ wpi_number: number; name: string | null; locode: string }>;
    no_port_function: Array<{ wpi_number: number; name: string | null; locode: string; unlocode_name: string; functions: string }>;
    proposals: Array<{ wpi_number: number; name: string | null; country_code: string | null; candidates: Candidate[] }>;
}

/** UN/LOCODE coordinates are whole minutes (up to about 2 km off) and often mark the town centre. */
export const MAX_DISTANCE_KM = 5;
const MAX_CANDIDATES = 3;

/** Splits one line of CSV. UN/LOCODE has no line breaks inside fields. */
export function parseCsvLine(line: string): string[] {
    const fields: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
            if (c !== '"') field += c;
            else if (line[i + 1] === '"') { field += '"'; i++; }
            else quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === ',') { fields.push(field); field = ''; }
        else field += c;
    }
    fields.push(field);
    return fields;
}

/** Parses "5138N 00427E" (degrees and minutes) to decimal degrees. */
export function parseCoordinates(text: string): { lat: number; lon: number } | null {
    const m = text.trim().match(/^(\d{2})(\d{2})([NS])\s+(\d{3})(\d{2})([EW])$/);
    if (!m) return null;
    return {
        lat: (Number(m[1]) + Number(m[2]) / 60) * (m[3] === 'S' ? -1 : 1),
        lon: (Number(m[4]) + Number(m[5]) / 60) * (m[6] === 'W' ? -1 : 1)
    };
}

/** Parses the CodeListPart CSV files (no header row). Columns: change, country, location, name, name without
 * diacritics, subdivision, function, status, date, IATA, coordinates, remarks. */
export function parseUnlocode(csv: string): UnlocodeEntry[] {
    const entries: UnlocodeEntry[] = [];
    for (const line of csv.split(/\r?\n/)) {
        const [, country, location, , name, , functions, , , , coordinates] = parseCsvLine(line);
        if (!location) continue; // country headings and aliases
        const at = parseCoordinates(coordinates ?? '');
        entries.push({
            locode: country + location, country, name, functions,
            isPort: functions.startsWith('1'), lat: at?.lat ?? null, lon: at?.lon ?? null
        });
    }
    return entries;
}

export function reviewLocodes(ports: ReviewPort[], entries: UnlocodeEntry[]): LocodeReview {
    // A code can have several entries (e.g. after a name change); it is a port if any of them is.
    const byCode = new Map<string, UnlocodeEntry>();
    const portsByCountry = new Map<string, UnlocodeEntry[]>();
    for (const entry of entries) {
        const known = byCode.get(entry.locode);
        if (!known || (entry.isPort && !known.isPort)) byCode.set(entry.locode, entry);
        if (entry.isPort && entry.lat !== null) {
            if (!portsByCountry.has(entry.country)) portsByCountry.set(entry.country, []);
            portsByCountry.get(entry.country)!.push(entry);
        }
    }
    const usedBy = new Map<string, number[]>();
    for (const { locode, wpi_number } of ports) {
        if (locode) usedBy.set(locode, [...(usedBy.get(locode) ?? []), wpi_number]);
    }

    const review: LocodeReview = { not_listed: [], no_port_function: [], proposals: [] };
    for (const port of ports) {
        const { wpi_number, name, locode, country_code } = port;
        if (locode) {
            const entry = byCode.get(locode);
            if (!entry) review.not_listed.push({ wpi_number, name, locode });
            else if (!entry.isPort) {
                review.no_port_function.push({ wpi_number, name, locode, unlocode_name: entry.name, functions: entry.functions });
            }
            continue;
        }
        const names = [port.name, port.alternate_name].filter((n): n is string => n !== null).map(foldText);
        const candidates = new Map<string, Candidate>();
        for (const entry of portsByCountry.get(country_code ?? '') ?? []) {
            const km = haversineDistance(port.latitude, port.longitude, entry.lat!, entry.lon!);
            if (km > MAX_DISTANCE_KM) continue;
            const inUse = usedBy.get(entry.locode);
            const candidate: Candidate = {
                locode: entry.locode, name: entry.name, distance_km: Math.round(km * 10) / 10,
                name_match: names.includes(foldText(entry.name)), ...(inUse && { in_use_by: inUse })
            };
            const known = candidates.get(entry.locode);
            if (!known || (candidate.name_match && !known.name_match)) candidates.set(entry.locode, candidate);
        }
        if (candidates.size > 0) {
            review.proposals.push({
                wpi_number, name, country_code,
                candidates: [...candidates.values()]
                    .sort((a, b) => Number(b.name_match) - Number(a.name_match) || a.distance_km - b.distance_km || (a.locode < b.locode ? -1 : 1))
                    .slice(0, MAX_CANDIDATES)
            });
        }
    }
    return review;
}
