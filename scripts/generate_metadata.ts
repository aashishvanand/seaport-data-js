/**
 * Writes data/metadata.json describing the current data/ports.json.
 *
 * Source fields (source, source_url, edition, source_file, source_sha256, overrides_applied) are written by
 * scripts/clean_wpi.py and preserved here. This script recomputes record_count and
 * data_sha256, and updates generated_at only when the data itself changed.
 *
 * Usage: npx tsx scripts/generate_metadata.ts
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..');
const dataPath = path.join(root, 'data/ports.json');
const metaPath = path.join(root, 'data/metadata.json');

const raw = fs.readFileSync(dataPath);
const ports = JSON.parse(raw.toString('utf8')) as unknown[];
const dataSha256 = createHash('sha256').update(raw).digest('hex');

const existing = fs.existsSync(metaPath)
    ? (JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>)
    : {};

const changed = existing.data_sha256 !== dataSha256;
const metadata = {
    source: existing.source ?? 'NGA World Port Index (Pub. 150)',
    source_url: existing.source_url ?? 'https://msi.nga.mil/Publications/WPI',
    edition: existing.edition ?? null,
    source_file: existing.source_file ?? null,
    source_sha256: existing.source_sha256 ?? null,
    generated_at: changed || !existing.generated_at ? new Date().toISOString().slice(0, 10) : existing.generated_at,
    record_count: ports.length,
    overrides_applied: existing.overrides_applied ?? 0,
    data_sha256: dataSha256
};

fs.writeFileSync(metaPath, JSON.stringify(metadata, null, 2) + '\n');
console.log(`${changed ? 'Updated' : 'Verified'} data/metadata.json (${ports.length} records).`);
