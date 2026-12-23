/**
 * Sets `timezone` (an IANA name) on every port in data/ports.json from its coordinates.
 *
 * - Zones come from geo-tz (boundaries from timezone-boundary-builder, © OpenStreetMap contributors).
 * - Offshore terminals fall in generic `Etc/GMT±n` sea zones. They get the zone of the nearest
 *   port in the same country instead, because that is the time they work to.
 * - Every zone is checked against the port's country. WPI coordinates are rounded to a minute or
 *   so, which can put a port on the wrong side of a border. A mismatch that is not listed below
 *   stops the script.
 *
 * Usage: npm run generate:timezones   (part of `npm run generate:data`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { find } from 'geo-tz/all';
import { haversineDistance } from '../src/geo';

interface PortRecord {
    wpi_number: number;
    name: string;
    country_code: string;
    latitude: number;
    longitude: number;
    timezone?: string;
}

/** Ports whose coordinates give the wrong zone. */
const CORRECTIONS: Record<number, { timezone: string; reason: string }> = {
    2700: { timezone: 'America/Toronto', reason: 'Brockville, Canada: coordinates fall on the US side of the St Lawrence' },
    4320: { timezone: 'America/Detroit', reason: 'Algonac, United States: coordinates fall on the Canadian side of the St Clair River' },
    38050: { timezone: 'Europe/Lisbon', reason: 'Vila Real de Santo António, Portugal: coordinates fall on the Spanish side of the Guadiana' },
    45762: { timezone: 'Africa/Casablanca', reason: 'Port Nador, Morocco: coordinates fall in Melilla' },
    50740: { timezone: 'Asia/Pontianak', reason: 'Kuala Kapuas, Indonesia: WPI latitude is 3 N, the port is at 3 S' }
};

/** Ports whose zone belongs to another country code, and is still right. */
const ACCEPTED: Record<number, string> = {
    11360: 'Marigot is on Saint Martin (MF); WPI lists it under France',
    11380: 'Gustavia is on Saint Barthélemy (BL); WPI lists it under Guadeloupe',
    19090: 'Hyder, Alaska keeps British Columbia time',
    27870: 'Åland Islands (AX); WPI lists them under Finland',
    27920: 'Åland Islands (AX); WPI lists them under Finland',
    47340: 'Dzaoudzi is on Mayotte (YT); WPI lists it under Comoros',
    56325: 'Johnston Atoll uses Pacific/Honolulu'
};

/** Zones used by a whole country (or by Antarctic bases) that tz names after another place. */
const ACCEPTED_ZONES: Record<string, (zone: string) => boolean> = {
    VN: zone => zone === 'Asia/Bangkok', // northern Vietnam
    AQ: zone => zone.startsWith('America/') // bases on the Antarctic Peninsula
};

const canonical = (zone: string): string => new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;

const countryZones = new Map<string, Set<string>>();
function belongsToCountry(zone: string, country: string): boolean {
    let zones = countryZones.get(country);
    if (!zones) {
        const locale = new Intl.Locale(`und-${country}`) as Intl.Locale & { getTimeZones(): string[] | undefined };
        zones = new Set((locale.getTimeZones() ?? []).map(canonical));
        countryZones.set(country, zones);
    }
    return zones.has(canonical(zone));
}

function main(): void {
    const file = path.join(__dirname, '../data/ports.json');
    const ports = JSON.parse(fs.readFileSync(file, 'utf8')) as PortRecord[];

    const zones = new Map<number, string>();
    const offshore: PortRecord[] = [];
    const problems: string[] = [];
    for (const port of ports) {
        const zone = CORRECTIONS[port.wpi_number]?.timezone ?? find(port.latitude, port.longitude)[0];
        if (zone.startsWith('Etc/')) {
            offshore.push(port);
            continue;
        }
        zones.set(port.wpi_number, zone);
        const { country_code: country } = port;
        if (!belongsToCountry(zone, country) && !ACCEPTED[port.wpi_number] && !ACCEPTED_ZONES[country]?.(zone)) {
            problems.push(`WPI ${port.wpi_number} (${port.name}, ${country}) got ${zone}`);
        }
    }
    if (problems.length > 0) {
        throw new Error('Zones outside the port\'s country. Add each to CORRECTIONS or ACCEPTED in ' +
            `scripts/generate_timezones.ts:\n  ${problems.join('\n  ')}`);
    }

    const onshore = ports.filter(p => zones.has(p.wpi_number));
    for (const port of offshore) {
        let best = { km: Infinity, port: undefined as PortRecord | undefined };
        for (const other of onshore) {
            if (other.country_code !== port.country_code) continue;
            const km = haversineDistance(port.latitude, port.longitude, other.latitude, other.longitude);
            if (km < best.km) best = { km, port: other };
        }
        if (!best.port) throw new Error(`WPI ${port.wpi_number} (${port.name}): no onshore port in ${port.country_code}`);
        const zone = zones.get(best.port.wpi_number)!;
        zones.set(port.wpi_number, zone);
        console.log(`  offshore: ${port.name} (${port.country_code}) uses ${zone}, from ${best.port.name}, ${best.km.toFixed(0)} km`);
    }

    // Keep `timezone` next to the coordinates it comes from.
    const output = ports.map(({ timezone: _old, ...port }) => {
        const entries = Object.entries(port);
        entries.splice(entries.findIndex(([field]) => field === 'longitude') + 1, 0, ['timezone', zones.get(port.wpi_number)!]);
        return Object.fromEntries(entries);
    });
    fs.writeFileSync(file, JSON.stringify(output));
    console.log(`Set timezone on ${output.length} ports (${new Set(zones.values()).size} zones, ${offshore.length} offshore).`);
}

main();
