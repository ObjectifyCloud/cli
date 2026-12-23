import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { answers, dir, fail, file, objectify, seen } from './helpers.js';

const confirm = vi.fn();
vi.mock('../src/utils/prompt.js', () => ({ confirm: (question: string) => confirm(question) }));

const SETUP = {
  format: 'objectify.setup',
  version: 1,
  exported_at: '2026-12-23T10:00:00Z',
  tables: [{ name: 'customers', description: null, properties: [{ name: 'email', data_type: 'email' }] }],
};
const setupFile = () => file('setup.json', JSON.stringify(SETUP));
const preview = (...changes: object[]) => ({ changes, can_apply: true });
const NEW_TABLE = { section: 'tables', name: 'orders', action: 'create', details: ['3 columns'] };
const SAME = { section: 'tables', name: 'customers', action: 'same', details: [] };

describe('schema pull', () => {
  it('saves the set-up, and leaves the file alone when only the time differs', async () => {
    let time = 0;
    answers({ 'GET /v1/setup': () => ({ ...SETUP, exported_at: `2026-12-23T10:00:0${time++}Z` }) });
    const path = join(dir, 'pulled.json');

    expect((await objectify('schema', 'pull', path)).out).toContain(`Saved to ${path}`);
    expect(seen[0].query).toEqual({ include: 'tables,policies' });
    const saved = readFileSync(path, 'utf8');
    expect(JSON.parse(saved)).toEqual({ ...SETUP, exported_at: '2026-12-23T10:00:00Z' });

    expect((await objectify('schema', 'pull', path)).out).toContain('is up to date');
    expect(readFileSync(path, 'utf8')).toBe(saved);
  });

  it('writes only the set-up to the standard output', async () => {
    answers({ 'GET /v1/setup': SETUP });
    const { out } = await objectify('schema', 'pull', '-', '--include', 'all');
    expect(JSON.parse(out)).toEqual(SETUP);
    expect(seen[0].query.include).toContain('branding');
  });
});

describe('schema diff', () => {
  it.each([
    [0, preview(SAME, { section: 'roles', name: 'editor', action: 'extra', details: [] })],
    [2, preview(SAME, NEW_TABLE)],
    [2, { changes: [{ ...NEW_TABLE, action: 'conflict' }], can_apply: false }],
    [1, fail(403, 'FORBIDDEN', 'No')],
  ])('exits with %i', async (code, answer) => {
    answers({ 'POST /v1/setup/preview': answer });
    expect((await objectify('schema', 'diff', setupFile())).code).toBe(code);
    expect(seen.map((s) => s.path)).toEqual(['/v1/setup/preview']);
    expect(seen[0].body).toEqual({ setup: SETUP });
  });

  it('refuses a file that is something else', async () => {
    const { err, code } = await objectify('schema', 'diff', file('x.json', '{"tables":[]}'));
    expect(err).toContain('is not a set-up file');
    expect(code).toBe(1);
    expect(seen).toEqual([]);
  });
});

describe('schema push', () => {
  it('shows the differences, asks, and applies them', async () => {
    answers({
      'POST /v1/setup/preview': preview(SAME, NEW_TABLE),
      'POST /v1/setup/apply': { applied: [NEW_TABLE], failed: [] },
    });
    confirm.mockResolvedValueOnce(true);
    const { out, code } = await objectify('schema', 'push', setupFile());
    expect(out).toContain('+ add      tables: orders');
    expect(out).toContain('3 columns');
    expect(out).toContain('1 to add, 0 to change, 0 in conflict.');
    expect(out).toContain('Applied 1 change');
    expect(code).toBe(0);
    expect(seen.at(-1)).toMatchObject({ path: '/v1/setup/apply', body: { setup: SETUP, confirm: true } });
  });

  it('applies nothing when the answer is no', async () => {
    answers({ 'POST /v1/setup/preview': preview(NEW_TABLE) });
    confirm.mockResolvedValueOnce(false);
    const { err, code } = await objectify('schema', 'push', setupFile());
    expect(err).toContain('Nothing was changed.');
    expect(code).toBe(1);
    expect(seen).toHaveLength(1);
  });

  it('does not ask with --yes, and fails when a part did not work', async () => {
    confirm.mockClear();
    answers({
      'POST /v1/setup/preview': preview(NEW_TABLE),
      'POST /v1/setup/apply': { applied: [], failed: [{ ...NEW_TABLE, error: 'Too many tables' }] },
    });
    const { err, code } = await objectify('schema', 'push', setupFile(), '--yes');
    expect(confirm).not.toHaveBeenCalled();
    expect(err).toContain('Too many tables');
    expect(code).toBe(1);
  });

  it('stops at a conflict, also with --yes', async () => {
    answers({ 'POST /v1/setup/preview': { changes: [{ ...NEW_TABLE, action: 'conflict' }], can_apply: false } });
    const { err, code } = await objectify('schema', 'push', setupFile(), '--yes');
    expect(err).toContain('cannot be applied');
    expect(code).toBe(1);
    expect(seen).toHaveLength(1);
  });

  it('has nothing to do when the project is the same', async () => {
    answers({ 'POST /v1/setup/preview': preview(SAME) });
    const { out, code } = await objectify('schema', 'push', setupFile());
    expect(out).toContain('already has everything');
    expect(code).toBe(0);
    expect(seen).toHaveLength(1);
  });
});

describe('types', () => {
  it('writes only the types to the standard output', async () => {
    answers({
      'GET /v1/object-types/t1/properties': [{ name: 'email', data_type: 'email', is_required: 1 }],
      'GET /v1/object-types/t2/properties': [
        { name: 'state', data_type: 'enum', validation_json: '{"enum_values":["open","paid"]}' },
        { name: 'customer', data_type: 'relation', validation_json: '{"target_type_id":"t1"}' },
      ],
    });
    const { out, code } = await objectify('types');
    expect(code).toBe(0);
    expect(out.startsWith('// The tables of this Objectify project.')).toBe(true);
    expect(out).toContain('export interface Customers {\n  /** email */\n  email: string;\n}');
    expect(out).toContain('state?: "open" | "paid" | null;');
    expect(out).toContain('customer?: string | null;');
    expect(out.endsWith('  customers: Customers;\n  orders: Orders;\n}\n')).toBe(true);
  });
});

describe('records', () => {
  const ROW = { object_id: 'o1', version: 2, properties: { name: 'Ada', city: 'London' } };

  it('updates only the columns that are given, in a table by name', async () => {
    answers({ 'PATCH /v1/objects/t1/o1': ROW });
    const { out } = await objectify('records', 'update', 'customers', 'o1', '--data', '{"city":"London"}');
    expect(out).toContain('Updated: o1');
    expect(seen.at(-1)!.body).toEqual({ properties: { city: 'London' } });
    expect(seen.at(-1)!.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f]{32}$/);
  });

  it('creates a record from a file', async () => {
    answers({ 'POST /v1/objects/t1': ROW });
    const { out } = await objectify('objects', 'create', 't1', '--data', `@${file('new.json', '{"name":"Ada"}')}`);
    expect(out).toContain('Created: o1');
    expect(seen.at(-1)!.body).toEqual({ properties: { name: 'Ada' } });
  });

  it('searches by columns, keeps "=" inside a value, and shows the columns', async () => {
    answers({ 'POST /v1/objects/t1/search': { results: [ROW], next_cursor: 'c2' } });
    const { out } = await objectify('records', 'search', 'customers', '--filter', 'formula=a=b', '--filter', 'x=1');
    expect(seen.at(-1)!.body).toEqual({
      filters: [
        { property_id: 'formula', operator: 'eq', value: 'a=b' },
        { property_id: 'x', operator: 'eq', value: '1' },
      ],
      limit: 20,
    });
    expect(out).toMatch(/o1 +Ada +London/);
    expect(out).toContain('--cursor c2');
  });

  it('names the tables when there is no such table', async () => {
    const { err, code } = await objectify('records', 'list', 'custmers');
    expect(err).toContain('There is no table "custmers". Tables here: customers, orders');
    expect(code).toBe(1);
  });

  it('exits with 1 and the reason after an API error', async () => {
    answers({ 'GET /v1/objects/t1/x': fail(404, 'NOT_FOUND', 'Object x not found') });
    const { err, code } = await objectify('records', 'get', 'customers', 'x');
    expect(err).toContain('Object x not found (NOT_FOUND, request req-1)');
    expect(code).toBe(1);
  });
});

describe('import', () => {
  const IMPORT = 'POST /v1/data/import';

  it('sends a CSV in parts, each with the header, and does not cut a value in two', async () => {
    answers({ [IMPORT]: ({ text }: { text: string }) => ({ imported: text.split('\nrow').length - 1, errors: [] }) });
    const rows = Array.from({ length: 900 }, (_, i) => (i === 799 ? 'row799,"two\nlines"' : `row${i},x`));
    const { out, code } = await objectify('import', 'customers', file('c.csv', `\uFEFFname,note\r\n${rows.join('\r\n')}\r\n`));
    expect(code).toBe(0);
    expect(out).toContain('Imported 900 rows into customers');
    const parts = seen.filter((s) => s.path === '/v1/data/import');
    expect(parts.map((p) => p.text.split('\n').length - 1)).toEqual([799, 102]);
    for (const part of parts) {
      expect(part.text.startsWith('name,note\nrow')).toBe(true);
      expect(part.headers.get('Content-Type')).toBe('text/csv');
      expect(part.headers.get('X-Object-Type-Id')).toBe('t1');
    }
    expect(parts[1].text).toContain('row799,"two\nlines"');
  });

  it('names refused rows by their place in the file', async () => {
    const data = Array.from({ length: 801 }, (_, i) => ({ n: i }));
    answers({
      [IMPORT]: ({ body }: { body: { data: unknown[] } }) =>
        body.data.length === 1
          ? { imported: 0, errors: [{ row: 1, error: 'n is not a word' }] }
          : { imported: 800, errors: [] },
    });
    const { err, code } = await objectify('import', 'customers', file('c.json', JSON.stringify(data)));
    expect(err).toContain('Row 801: n is not a word');
    expect(err).toContain('Imported 800 rows. 1 were refused');
    expect(code).toBe(1);
  });

  it('says where to go on when it stops half way, and can go on there', async () => {
    let calls = 0;
    answers({
      [IMPORT]: ({ body }: { body: { data: unknown[] } }) =>
        ++calls === 2
          ? fail(400, 'VALIDATION_ERROR', 'Maximum 20 imports per hour. Try again later.')
          : { imported: body.data.length, errors: [] },
    });
    const path = file('c.json', JSON.stringify(Array.from({ length: 1000 }, (_, n) => ({ n }))));
    const { err, code } = await objectify('import', 'customers', path);
    expect(err).toContain('--from-row 801');
    expect(err).toContain('Maximum 20 imports per hour');
    expect(code).toBe(1);

    expect((await objectify('import', 'customers', path, '--from-row', '801')).out).toContain('Imported 200 rows');
    expect(seen.at(-1)!.body.data[0]).toEqual({ n: 800 });
  });
});

describe('export', () => {
  const exported = (truncated: boolean) => ({
    'POST /v1/data/export': { export_id: 'e1', record_count: 2, truncated, download_path: '/v1/data/export/e1' },
    'GET /v1/data/export/e1': new Response('name\nAda\n', { headers: { 'Content-Type': 'text/csv' } }),
  });

  it('saves the format that the file name says', async () => {
    answers(exported(false));
    const path = join(dir, 'out.csv');
    const { out, code } = await objectify('export', 'orders', '--output', path);
    expect(out).toContain('Saved 2 records');
    expect(code).toBe(0);
    expect(readFileSync(path, 'utf8')).toBe('name\nAda\n');
    expect(seen.find((s) => s.method === 'POST')!.body).toEqual({ object_type_id: 't2', format: 'csv' });
    expect(seen.at(-1)!.headers.get('Authorization')).toBe('Bearer obj_key');
  });

  it('fails when records are missing, so that a script does not trust a part', async () => {
    answers(exported(true));
    const { out, err, code } = await objectify('export', 'orders', '--format', 'csv');
    expect(out).toBe('name\nAda\n');
    expect(err).toContain('Only the first 2 records');
    expect(code).toBe(1);
  });
});

describe('files', () => {
  it('uploads a small file in one request', async () => {
    answers({ 'POST /v1/files/upload': { file_id: 'f1', filename: 'a.csv' } });
    const args = ['--folder', 'in', '--table', 'customers', '--record', 'o1'];
    const { out } = await objectify('files', 'upload', file('a.csv', 'a,b'), ...args);
    expect(out).toContain('Uploaded: f1');
    const { text } = seen.at(-1)!;
    for (const part of ['filename="a.csv"', 'Content-Type: text/csv', 'private', 'in', 't1', 'o1']) {
      expect(text).toContain(part);
    }
  });

  it('uploads a large file in parts', async () => {
    const size = 26 * 1024 * 1024;
    const part_size = 10 * 1024 * 1024;
    const content = Buffer.alloc(size, 'x');
    const parts: Record<string, string> = {};
    const PATH = '/v1/files/uploads/u1';
    answers({
      'POST /v1/files/uploads': { upload_id: 'u1', file_id: 'f2', part_size, part_count: 3 },
      ...Object.fromEntries(
        [1, 2, 3].map((n) => [
          `PUT ${PATH}/parts/${n}`,
          ({ text }: { text: string }) => {
            parts[n] = `${text.length} ${createHash('sha256').update(text).digest('hex')}`;
            return { part_number: n, etag: `e${n}` };
          },
        ]),
      ),
      [`POST ${PATH}/complete`]: { file_id: 'f2', filename: 'big.bin' },
    });
    expect((await objectify('files', 'upload', file('big.bin', content))).out).toContain('Uploaded: f2');
    expect(seen[0].body).toMatchObject({ filename: 'big.bin', size_bytes: size, access: 'private' });
    expect(parts).toEqual(
      Object.fromEntries(
        [1, 2, 3].map((n) => {
          const piece = content.subarray((n - 1) * part_size, n * part_size);
          return [n, `${piece.length} ${createHash('sha256').update(piece).digest('hex')}`];
        }),
      ),
    );
  }, 60_000);

  it('lists files', async () => {
    answers({ 'POST /v1/files/search': { results: [{ file_id: 'f1', filename: 'a.txt' }], next_cursor: null } });
    expect((await objectify('files', 'list')).out).toMatch(/f1 +a\.txt/);
  });
});

describe('keys', () => {
  it('prints a new key alone, for a script', async () => {
    answers({ 'POST /v1/keys': { key: { key_id: 'key_1' }, token: 'obj_new' } });
    const { out, err } = await objectify('keys', 'create', '--name', 'ci', '--scopes', 'read, files');
    expect(out).toBe('obj_new\n');
    expect(err).toContain('key_1');
    expect(seen.at(-1)!.body).toEqual({ label: 'ci', scopes: ['read', 'files'] });
  });

  it('lists, replaces and revokes keys of the project', async () => {
    answers({
      'GET /v1/keys': [{ key_id: 'key_1', label: 'ci', scopes: ['read', 'write'] }],
      'POST /v1/keys/key_1/rotate': { old_key: {}, new_key: { key_id: 'key_2' }, token: 'obj_two' },
      'DELETE /v1/keys/key_2': {},
    });
    expect((await objectify('keys', 'list')).out).toContain('["read","write"]');
    expect((await objectify('keys', 'rotate', 'key_1')).out).toBe('obj_two\n');
    expect((await objectify('keys', 'revoke', 'key_2')).out).toContain('Revoked.');
  });

  it('explains that there is no project to choose', async () => {
    const { err, code } = await objectify('keys', 'list', '--tenant', 'demo');
    expect(err).toContain('belong to the project of your sign-in');
    expect(code).toBe(1);
    expect(seen).toEqual([]);
  });
});

describe('logs', () => {
  it('shows failed requests', async () => {
    const log = { created_at: '2026-12-23', status: 422, method: 'POST', path: '/v1/x', request_id: 'r9' };
    answers({ 'GET /v1/request-logs': { logs: [log], next_cursor: null, keep_days: 7 } });
    const { out } = await objectify('logs', '--status', '4xx', '--method', 'post');
    expect(seen[0].query).toEqual({ status: '4xx', method: 'POST', limit: '50' });
    expect(out).toContain('r9');
  });
});

describe('other commands', () => {
  it.each([
    [['tenants', 'list', '--json'], 'belongs to one project'],
    [['schema', 'export'], 'schema pull'],
    [['config', 'get', 'nope'], 'There is no setting "nope"'],
    [['config', 'set', 'base-url', 'nope'], 'is not a web address'],
  ])('%j says what to do and exits with 1', async (args, message) => {
    const { err, code } = await objectify(...args);
    expect(err).toContain(message);
    expect(code).toBe(1);
    expect(seen).toEqual([]);
  });

  it('health needs no sign-in', async () => {
    vi.stubEnv('OBJECTIFY_API_KEY', '');
    answers({ 'GET /health': { status: 'ok' } });
    const { out, code } = await objectify('health');
    expect(out).toContain('http://api.test — ok');
    expect(code).toBe(0);
    expect(seen[0].headers.has('Authorization')).toBe(false);
  });

  it('whoami checks that the sign-in works', async () => {
    const { out } = await objectify('whoami');
    expect(out).toContain('an API key from OBJECTIFY_API_KEY');
    expect(out).toContain('customers, orders');
    expect(out).not.toContain('obj_key');
  });

  it('config keeps the address of another API', async () => {
    vi.stubEnv('OBJECTIFY_API_URL', '');
    await objectify('config', 'set', 'base-url', 'http://localhost:8787/');
    expect((await objectify('config', 'get', 'base-url')).out).toBe('http://localhost:8787\n');
    expect(existsSync(join(dir, 'config.json'))).toBe(true);
  });
});
