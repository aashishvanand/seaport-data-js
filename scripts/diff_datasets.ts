/**
 * Compares two versions of the cleaned port dataset and reports added/removed ports and changed
 * coordinates, depths, vessel limits, facilities, services and LOCODEs.
 *
 * Usage:
 *   npm run diff:data -- <old.json> <new.json> [--json] [--coordinate-tolerance <degrees>] [--max <n>]
 *
 * Example (compare the committed dataset with a freshly cleaned one):
 *   git show HEAD:data/ports.json > /tmp/old.json
 *   npm run diff:data -- /tmp/old.json data/ports.json
 *
 * --json prints the full machine-readable diff; otherwise a human-readable summary is printed.
 */

import fs from 'node:fs';
import { diffDatasets, formatDiff, type PortRecord } from './lib/dataset_diff';

function main(argv: string[]): void {
    const files: string[] = [];
    let json = false;
    let tolerance = 0;
    let max = 50;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--json') json = true;
        else if (arg === '--coordinate-tolerance') tolerance = Number(argv[++i]);
        else if (arg === '--max') max = Number(argv[++i]);
        else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}`);
        else files.push(arg);
    }
    if (files.length !== 2 || !Number.isFinite(tolerance) || tolerance < 0 || !Number.isInteger(max) || max < 0) {
        console.error('Usage: npm run diff:data -- <old.json> <new.json> [--json] [--coordinate-tolerance <degrees>] [--max <n>]');
        process.exit(2);
    }
    const [before, after] = files.map(f => JSON.parse(fs.readFileSync(f, 'utf8')) as PortRecord[]);
    const diff = diffDatasets(before, after, { coordinateTolerance: tolerance });
    console.log(json ? JSON.stringify(diff, null, 2) : formatDiff(diff, max));
}

main(process.argv.slice(2));
