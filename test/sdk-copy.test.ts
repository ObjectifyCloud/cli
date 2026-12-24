import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tableTypes } from '../src/sdk/table-types.js';

/** src/sdk has copies of files of the SDK, so that the tool, the SDK and the dashboard do the same thing. */
const SDK = resolve(process.env.OBJECTIFY_SDK_DIR ?? resolve(import.meta.dirname, '../../api/sdk'));

describe.skipIf(!existsSync(resolve(SDK, 'http.ts')))('src/sdk', () => {
  it.each(['http.ts', 'upload.ts', 'table-types.ts'])('%s is the same as in the SDK', (name) => {
    expect(readFileSync(resolve(import.meta.dirname, '../src/sdk', name), 'utf8')).toBe(
      readFileSync(resolve(SDK, name), 'utf8'),
    );
  });

  it('makes the types that the SDK and the dashboard make', () => {
    const fixture = resolve(SDK, '../test/unit/sdk/table-types.fixture.json');
    const { tables, expected } = JSON.parse(readFileSync(fixture, 'utf8'));
    expect(tableTypes(tables)).toBe(expected.join('\n'));
  });
});
