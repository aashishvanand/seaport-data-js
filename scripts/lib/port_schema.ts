/**
 * Reads the `Port` interface from src/types.ts, so scripts always match the published types.
 */

import fs from 'node:fs';
import path from 'node:path';

export interface FieldType {
    base: 'number' | 'string' | 'boolean';
    nullable: boolean;
    /** Text of the field's doc comment, if it has one. */
    description?: string;
}

const TYPES_PATH = path.join(__dirname, '../../src/types.ts');

export function readPortSchema(source: string = fs.readFileSync(TYPES_PATH, 'utf8')): Map<string, FieldType> {
    const match = source.match(/export interface Port \{([\s\S]*?)\n\}/);
    if (!match) throw new Error('Could not find `export interface Port` in src/types.ts');

    const schema = new Map<string, FieldType>();
    let description: string | undefined;
    for (const line of match[1].split('\n')) {
        const comment = line.match(/^\s{4}\/\*\*\s*(.*?)\s*\*\/$/);
        if (comment) {
            description = comment[1];
            continue;
        }
        const field = line.match(/^\s{4}(\w+):\s*([^;]+);/);
        if (!field) continue;
        const parts = field[2].split('|').map(t => t.trim());
        const base = parts.find(t => t !== 'null') as FieldType['base'];
        if (!['number', 'string', 'boolean'].includes(base)) {
            throw new Error(`Unsupported type for Port.${field[1]}: ${field[2]}`);
        }
        schema.set(field[1], { base, nullable: parts.includes('null'), ...(description && { description }) });
        description = undefined;
    }
    return schema;
}

/** JSON Schema (draft 2020-12) for one record of ports.json. */
export function toJsonSchema(schema: Map<string, FieldType>): Record<string, unknown> {
    const properties: Record<string, unknown> = {};
    for (const [field, { base, nullable, description }] of schema) {
        properties[field] = { type: nullable ? [base, 'null'] : base, ...(description && { description }) };
    }
    return {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        title: 'Port',
        description: 'A seaport record from seaport-data-js. ports.json is an array of these.',
        type: 'object',
        properties,
        required: [...schema.keys()],
        additionalProperties: false
    };
}
