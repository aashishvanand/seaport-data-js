/**
 * Local time at a port.
 * @module
 */

import { loadData, describeType, resolveIdentifier } from '../internal.js';

/** Local time at a port, returned by {@link getPortLocalTime}. */
export interface PortLocalTime {
    /** IANA time zone of the port, e.g. "Asia/Singapore" */
    timezone: string;
    /** Local date-time with offset in ISO 8601 form, e.g. "2026-07-01T20:00:00+08:00" */
    iso: string;
    /** Local calendar date, "YYYY-MM-DD" */
    date: string;
    /** Local wall-clock time, "HH:mm:ss" (24-hour) */
    time: string;
    /** UTC offset at that instant, e.g. "+08:00", "-03:30" */
    utc_offset: string;
    /** UTC offset at that instant in minutes, e.g. 480, -210 */
    utc_offset_minutes: number;
}

const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/i;
// Zone boundaries in the dataset are only meaningful for current time-keeping.
const MIN_INSTANT = Date.UTC(1970, 0, 1);
const MAX_INSTANT = Date.UTC(9999, 0, 1);

function requireInstant(value: unknown): number {
    if (value === undefined) return Date.now();
    if (typeof value === 'string' && !INSTANT_PATTERN.test(value)) {
        throw new RangeError(`date must be an ISO 8601 string with "Z" or a UTC offset, e.g. "2026-07-01T12:00:00Z". Received "${value.slice(0, 40)}".`);
    }
    if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date)) {
        throw new TypeError(`date must be a Date, an ISO 8601 string or epoch milliseconds. Received ${describeType(value)}.`);
    }
    const instant = new Date(value).getTime();
    if (!(instant >= MIN_INSTANT && instant < MAX_INSTANT)) {
        throw new RangeError('date must be a valid date between the years 1970 and 9998.');
    }
    return instant;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
    let formatter = formatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        formatters.set(timeZone, formatter);
    }
    return formatter;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * Gets the local date and time at a port, accounting for daylight saving time.
 *
 * @param identifier - UN/LOCODE or WPI number. A LOCODE shared by several ports uses the lowest WPI number.
 * @param date - The instant to convert (default: now): a `Date`, epoch milliseconds, or an ISO 8601
 *               string. A string with a time needs `Z` or a UTC offset; a date alone means 00:00 UTC.
 * @returns Local time details, or null if no port matches.
 * @throws If `date` is invalid, has a time without an offset, or is before 1970.
 *
 * @example
 * ```typescript
 * const eta = await getPortLocalTime('NLRTM', '2026-07-01T12:00:00Z');
 * console.log(eta?.iso); // "2026-07-01T14:00:00+02:00"
 * ```
 */
export async function getPortLocalTime(identifier: string | number, date?: Date | string | number): Promise<PortLocalTime | null> {
    await loadData();
    const instant = requireInstant(date);
    const { port } = resolveIdentifier(identifier);
    if (!port) return null;

    const parts: Record<string, string> = {};
    for (const { type, value } of formatterFor(port.timezone).formatToParts(instant)) parts[type] = value;
    const { year, month, day, hour, minute, second } = parts;
    const local = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
    const offset = Math.round((local - instant) / 60000);

    const localDate = `${year}-${month}-${day}`;
    const time = `${hour}:${minute}:${second}`;
    const magnitude = Math.abs(offset);
    const utcOffset = `${offset < 0 ? '-' : '+'}${pad(Math.floor(magnitude / 60))}:${pad(magnitude % 60)}`;
    return {
        timezone: port.timezone,
        iso: `${localDate}T${time}${utcOffset}`,
        date: localDate,
        time,
        utc_offset: utcOffset,
        utc_offset_minutes: offset
    };
}
