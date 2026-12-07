/**
 * Validates data/ports.json and the generated src/ports.data.ts / src/ports.meta.ts modules.
 *
 * Errors (exit code 1):
 *   - duplicate wpi_number values, or invalid WPI numbers
 *   - missing fields, unexpected fields, or values whose type does not match the `Port` interface
 *   - non-finite or out-of-range coordinates
 *   - malformed LOCODEs or country codes
 *   - src/ports.data.ts not matching data/ports.json, or metadata out of sync
 *
 * Warnings (reported, do not fail):
 *   - LOCODEs shared by several ports (the library resolves these to the lowest WPI number)
 *   - LOCODEs whose 2-letter prefix differs from country_code (kept as published by NGA)
 *
 * Usage: npx tsx scripts/validate_data.ts
 */

import { gunzipSync } from 'node:zlib';
import { gzip as bundledGzip } from '../src/ports.data';
import { meta as bundledMeta } from '../src/ports.meta';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type FieldType = { base: 'number' | 'string' | 'boolean'; nullable: boolean };
type Record_ = Record<string, unknown>;

const root = path.join(__dirname, '..');
const errors: string[] = [];
const warnings: string[] = [];

function error(message: string): void {
    errors.push(message);
}

function warn(message: string): void {
    warnings.push(message);
}

/**
 * Reads the field names and types of the `Port` interface from src/types.ts, so the
 * validator always matches the published types.
 */
function readPortSchema(): Map<string, FieldType> {
    const source = fs.readFileSync(path.join(root, 'src/types.ts'), 'utf8');
    const match = source.match(/export interface Port \{([\s\S]*?)\n\}/);
    if (!match) throw new Error('Could not find `export interface Port` in src/types.ts');

    const schema = new Map<string, FieldType>();
    for (const line of match[1].split('\n')) {
        const field = line.match(/^\s{4}(\w+):\s*([^;]+);/);
        if (!field) continue;
        const parts = field[2].split('|').map(t => t.trim());
        const base = parts.find(t => t !== 'null') as FieldType['base'];
        if (!['number', 'string', 'boolean'].includes(base)) {
            throw new Error(`Unsupported type for Port.${field[1]}: ${field[2]}`);
        }
        schema.set(field[1], { base, nullable: parts.includes('null') });
    }
    return schema;
}

function label(port: Record_): string {
    return `WPI ${String(port.wpi_number)} (${String(port.name)})`;
}

function validateRecords(ports: Record_[], schema: Map<string, FieldType>): void {
    const seenWpi = new Map<unknown, number>();
    const byLocode = new Map<string, number[]>();
    const prefixMismatches: string[] = [];

    for (const port of ports) {
        // Field presence and types
        for (const [field, type] of schema) {
            if (!(field in port)) {
                error(`${label(port)}: missing field '${field}'`);
                continue;
            }
            const value = port[field];
            if (value === null) {
                if (!type.nullable) error(`${label(port)}: '${field}' must not be null`);
            } else if (typeof value !== type.base) {
                error(`${label(port)}: '${field}' should be ${type.base}${type.nullable ? ' | null' : ''}, got ${typeof value}`);
            } else if (type.base === 'number' && !Number.isFinite(value as number)) {
                error(`${label(port)}: '${field}' is not finite`);
            } else if (type.base === 'string' && ((value as string) === '' || (value as string).trim() !== value)) {
                error(`${label(port)}: '${field}' has blank or untrimmed text`);
            }
        }
        for (const field of Object.keys(port)) {
            if (!schema.has(field)) error(`${label(port)}: unexpected field '${field}'`);
        }

        // Primary key
        const wpi = port.wpi_number;
        if (typeof wpi !== 'number' || !(wpi > 0)) error(`${label(port)}: invalid wpi_number`);
        seenWpi.set(wpi, (seenWpi.get(wpi) ?? 0) + 1);

        // Coordinates
        const { latitude: lat, longitude: lon } = port as { latitude: number; longitude: number };
        if (typeof lat === 'number' && (lat < -90 || lat > 90)) error(`${label(port)}: latitude ${lat} out of range`);
        if (typeof lon === 'number' && (lon < -180 || lon > 180)) error(`${label(port)}: longitude ${lon} out of range`);

        // Codes
        const cc = port.country_code;
        if (typeof cc === 'string' && !/^[A-Z]{2}$/.test(cc)) error(`${label(port)}: malformed country_code '${cc}'`);

        const locode = port.locode;
        if (typeof locode === 'string') {
            if (!/^[A-Z]{2}[A-Z0-9]{3}$/.test(locode)) {
                error(`${label(port)}: malformed locode '${locode}'`);
            } else {
                if (!byLocode.has(locode)) byLocode.set(locode, []);
                byLocode.get(locode)!.push(wpi as number);
                if (typeof cc === 'string' && locode.slice(0, 2) !== cc) {
                    prefixMismatches.push(`${locode} → country_code ${cc} (${label(port)})`);
                }
            }
        }
    }

    for (const [wpi, count] of seenWpi) {
        if (count > 1) error(`wpi_number ${String(wpi)} appears ${count} times`);
    }

    const duplicates = [...byLocode].filter(([, wpis]) => wpis.length > 1);
    if (duplicates.length > 0) {
        warn(
            `${duplicates.length} LOCODEs are shared by several ports (resolved to the lowest WPI number):\n` +
            duplicates.map(([code, wpis]) => `    ${code}: WPI ${wpis.sort((a, b) => a - b).join(', ')}`).join('\n')
        );
    }
    if (prefixMismatches.length > 0) {
        warn(
            `${prefixMismatches.length} LOCODEs have a country prefix different from country_code (kept as published):\n` +
            prefixMismatches.map(m => `    ${m}`).join('\n')
        );
    }
}

function validatePayload(rawPorts: Buffer): void {
    const decoded = JSON.parse(gunzipSync(Buffer.from(bundledGzip, 'base64')).toString('utf8'));
    const expected = JSON.parse(rawPorts.toString('utf8'));
    if (JSON.stringify(decoded) !== JSON.stringify(expected)) {
        error('src/ports.data.ts does not match data/ports.json. Run `npm run generate:data`.');
    }

    const metaPath = path.join(root, 'data/metadata.json');
    if (!fs.existsSync(metaPath)) {
        error('data/metadata.json is missing');
        return;
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record_;
    const sha256 = createHash('sha256').update(rawPorts).digest('hex');
    if (meta.record_count !== expected.length) {
        error(`data/metadata.json record_count ${String(meta.record_count)} does not match ${expected.length} ports`);
    }
    if (meta.data_sha256 !== sha256) {
        error('data/metadata.json data_sha256 does not match data/ports.json. Run `npm run generate:data`.');
    }
    if (JSON.stringify(bundledMeta) !== JSON.stringify(meta)) {
        error('src/ports.meta.ts does not match data/metadata.json. Run `npm run generate:data`.');
    }
}

function main(): void {
    const rawPorts = fs.readFileSync(path.join(root, 'data/ports.json'));
    const ports = JSON.parse(rawPorts.toString('utf8')) as Record_[];
    if (!Array.isArray(ports)) throw new Error('data/ports.json must contain an array');

    validateRecords(ports, readPortSchema());
    validatePayload(rawPorts);

    for (const message of warnings) console.warn(`WARN: ${message}`);
    if (errors.length > 0) {
        const shown = errors.slice(0, 50);
        for (const message of shown) console.error(`ERROR: ${message}`);
        if (errors.length > shown.length) console.error(`... and ${errors.length - shown.length} more errors`);
        process.exitCode = 1;
    } else {
        console.log(`OK: ${ports.length} ports passed validation (${warnings.length} warning group(s)).`);
    }
}

main();
