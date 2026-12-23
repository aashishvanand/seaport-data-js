/**
 * Checks whether NGA or UNECE has published something newer than the committed data was built from.
 * Changes nothing in the repository. Run monthly by .github/workflows/data-editions.yml.
 *
 * Usage: npm run check:editions -- <report.md> [--wpi-csv <file>]
 *
 * Writes the report only when there is something to review. Exits with code 1 if a source could
 * not be read, for example when NGA's site refuses the request. --wpi-csv uses a file you
 * downloaded instead (needs Python 3, for scripts/clean_wpi.py).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PortRecord } from './lib/dataset_diff';
import { diffWithExport, editionReport, latestUnlocodeEdition } from './lib/editions';

const WPI_CSV_URL = 'https://msi.nga.mil/api/publications/download?type=view&key=16920959/SFH00000/UpdatedPub150.csv';
const UNLOCODE_URL = 'https://unlocode.unece.org/publications';
const root = path.join(__dirname, '..');

async function download(url: string): Promise<Buffer> {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return Buffer.from(await response.arrayBuffer());
        } catch (cause) {
            if (attempt === 3) throw new Error(`Could not download ${url}: ${(cause as Error).message}`);
            await new Promise(resolve => setTimeout(resolve, attempt * 5_000));
        }
    }
}

/** Cleans the export in a temporary directory and describes how it differs from data/ports.json. */
function describeChanges(csv: Buffer, current: PortRecord[]): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seaport-editions-'));
    try {
        const file = (name: string): string => path.join(dir, name);
        fs.writeFileSync(file('wpi.csv'), csv);
        const run = spawnSync('python3', [path.join(root, 'scripts/clean_wpi.py'), file('wpi.csv'), '--edition', 'check',
            '--output', file('ports.json'), '--metadata', file('metadata.json')], { encoding: 'utf8' });
        // Expected when NGA fixes something data/overrides.json corrects: that is worth reporting too.
        if (run.status !== 0) return `scripts/clean_wpi.py stopped:\n${run.stderr || String(run.error)}`.trim();
        return diffWithExport(current, JSON.parse(fs.readFileSync(file('ports.json'), 'utf8')) as PortRecord[]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

async function main(argv: string[]): Promise<void> {
    const [reportPath, flag, csvPath] = argv;
    if (!reportPath || (flag !== undefined && (flag !== '--wpi-csv' || !csvPath))) {
        console.error('Usage: npm run check:editions -- <report.md> [--wpi-csv <file>]');
        process.exit(2);
    }
    const recorded = JSON.parse(fs.readFileSync(path.join(root, 'data/metadata.json'), 'utf8'));
    const current = JSON.parse(fs.readFileSync(path.join(root, 'data/ports.json'), 'utf8')) as PortRecord[];

    const [wpi, unlocode] = await Promise.allSettled([
        csvPath ? Promise.resolve(fs.readFileSync(csvPath)) : download(WPI_CSV_URL).then(body => {
            if (!body.subarray(0, 500).includes('World Port Index Number')) {
                throw new Error(`${WPI_CSV_URL} did not return the WPI CSV`);
            }
            return body;
        }),
        download(UNLOCODE_URL).then(body => latestUnlocodeEdition(body.toString('utf8')))
    ]);
    for (const [source, result] of [['World Port Index', wpi], ['UN/LOCODE', unlocode]] as const) {
        if (result.status === 'rejected') {
            console.error(`::error title=${source} not checked::${(result.reason as Error).message}. Check it by hand; see "Refreshing the data" in the README.`);
            process.exitCode = 1;
        }
    }

    // A source that could not be read counts as unchanged, so the other one is still reported.
    const wpiSha256 = wpi.status === 'fulfilled' ? createHash('sha256').update(wpi.value).digest('hex') : recorded.source_sha256;
    const changes = wpi.status === 'fulfilled' && wpiSha256 !== recorded.source_sha256 ? describeChanges(wpi.value, current) : '';
    const report = editionReport(recorded, {
        wpiSha256,
        unlocodeEdition: unlocode.status === 'fulfilled' ? unlocode.value : recorded.unlocode_edition
    }, changes);
    if (report) {
        fs.writeFileSync(reportPath, report);
        console.log(report);
    } else {
        console.log('No newer editions found.');
    }
}

void main(process.argv.slice(2));
