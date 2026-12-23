/**
 * Cross-checks the dataset's LOCODEs against an official UN/LOCODE release and writes
 * data/locode_review.json:
 *
 *   not_listed        LOCODEs in the dataset that are not in UN/LOCODE
 *   no_port_function  LOCODEs whose UN/LOCODE entry lacks function 1 (port)
 *   proposals         ports without a LOCODE, with nearby UN/LOCODE port entries in the same country
 *
 * Nothing is applied automatically. To accept a proposal, add it to data/overrides.json.
 * The release is not committed; its edition and SHA-256 are recorded in the review file, from
 * which `npm run generate:metadata` copies them to data/metadata.json.
 *
 * Usage (needs `unzip`):
 *   curl -L -o unlocode.zip "https://opensource.unicc.org/un/unece/uncefact/vocab-locode/-/jobs/artifacts/2025-1/download?job=package-release"
 *   npm run check:locodes -- unlocode.zip --edition 2025-1
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseUnlocode, reviewLocodes, type ReviewPort } from './lib/unlocode';

const root = path.join(__dirname, '..');

function main(argv: string[]): void {
    const [zip, flag, edition] = argv;
    if (!zip || flag !== '--edition' || !/^\d{4}-[12]$/.test(edition ?? '')) {
        console.error('Usage: npm run check:locodes -- <release.zip> --edition <YYYY-N>');
        process.exit(2);
    }
    const csv = execFileSync('unzip', ['-p', zip, 'release/csv/UNLOCODE CodeListPart*.csv'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const entries = parseUnlocode(csv);
    if (entries.length < 50_000) throw new Error(`Only ${entries.length} UN/LOCODE entries found. Is this a full release?`);

    const ports = JSON.parse(fs.readFileSync(path.join(root, 'data/ports.json'), 'utf8')) as ReviewPort[];
    const review = reviewLocodes(ports, entries);
    const output = {
        unlocode_edition: edition,
        unlocode_sha256: createHash('sha256').update(fs.readFileSync(zip)).digest('hex'),
        ...review
    };
    // One entry per line keeps diffs between editions readable.
    const body = Object.entries(output).map(([key, value]) => Array.isArray(value)
        ? `  "${key}": [\n${value.map(v => `    ${JSON.stringify(v)}`).join(',\n')}\n  ]`
        : `  "${key}": ${JSON.stringify(value)}`);
    fs.writeFileSync(path.join(root, 'data/locode_review.json'), `{\n${body.join(',\n')}\n}\n`);

    const named = review.proposals.filter(p => p.candidates[0].name_match).length;
    console.log(`UN/LOCODE ${edition}: ${entries.length} entries.`);
    console.log(`Not listed: ${review.not_listed.length}. Without port function: ${review.no_port_function.length}.`);
    console.log(`Ports without a LOCODE that have a candidate: ${review.proposals.length} (${named} with a matching name).`);
    console.log('Wrote data/locode_review.json. Run `npm run generate:data` to update the metadata.');
}

main(process.argv.slice(2));
