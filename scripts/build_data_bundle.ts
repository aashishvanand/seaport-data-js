/**
 * Builds the versioned data bundle attached to each GitHub Release, for language ports:
 *
 *   seaport-data-<version>.tar.gz
 *     ports.json             the cleaned dataset
 *     metadata.json          provenance, including source and data SHA-256
 *     port.schema.json       JSON Schema of a port record, generated from src/types.ts
 *     tools.json             the LLM tool definitions (portTools)
 *     conformance/cases.json expected results every port of the library must reproduce
 *     SHA256SUMS             checksums of the files above (check with `sha256sum -c`)
 *
 * Usage: npm run build:bundle [-- <output directory>]   (default: data-bundle/)
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { portTools } from '../src/tools';
import { VERSION } from '../src/version';
import { readPortSchema, toJsonSchema } from './lib/port_schema';

const root = path.join(__dirname, '..');
const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';

function main(outDir: string): void {
    const name = `seaport-data-${VERSION}`;
    const files: Record<string, string | Buffer> = {
        'ports.json': fs.readFileSync(path.join(root, 'data/ports.json')),
        'metadata.json': fs.readFileSync(path.join(root, 'data/metadata.json')),
        'port.schema.json': json(toJsonSchema(readPortSchema())),
        'tools.json': json(portTools),
        'conformance/cases.json': fs.readFileSync(path.join(root, 'conformance/cases.json'))
    };
    files['SHA256SUMS'] = Object.entries(files)
        .map(([file, content]) => `${createHash('sha256').update(content).digest('hex')}  ${file}\n`)
        .join('');

    const staging = path.join(outDir, name);
    fs.rmSync(staging, { recursive: true, force: true });
    try {
        for (const [file, content] of Object.entries(files)) {
            const target = path.join(staging, file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, content);
        }
        execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: outDir, env: { ...process.env, COPYFILE_DISABLE: '1' } });
    } finally {
        fs.rmSync(staging, { recursive: true, force: true });
    }
    console.log(`Wrote ${path.join(outDir, `${name}.tar.gz`)} (${Object.keys(files).length} files).`);
}

main(path.resolve(process.argv[2] ?? path.join(root, 'data-bundle')));
