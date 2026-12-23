import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { del, get, getTable, patch, post } from '../api.js';
import { run } from '../run.js';
import { printJson, printSuccess, printTable } from '../utils/output.js';

interface Row {
  object_id: string;
  version: number;
  properties: Record<string, unknown>;
}

interface Page {
  results: Row[];
  next_cursor: string | null;
}

export const recordsCmd = new Command('records')
  .alias('objects')
  .description('Records of a table. Give the table by its name or its id');

const path = async (table: string, id?: string) =>
  `/v1/objects/${(await getTable(table)).object_type_id}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;

/** The values of a record: JSON, or @file.json to read them from a file. */
function values(data: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.startsWith('@') ? readFileSync(data.slice(1), 'utf8') : data);
  } catch (err) {
    throw new Error(`--data is not JSON: ${err instanceof Error ? err.message : err}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('--data needs an object with the columns, for example \'{"name": "Ada"}\'');
  }
  return parsed as Record<string, unknown>;
}

function show(page: Page, json?: boolean): void {
  if (json) {
    printJson(page);
    return;
  }
  // As many columns as fit most screens; --json has them all.
  const columns = [...new Set(page.results.flatMap((row) => Object.keys(row.properties ?? {})))].slice(0, 5);
  printTable(
    page.results.map((row) => ({ ...row.properties, object_id: row.object_id })),
    ['object_id', ...columns],
  );
  if (page.next_cursor) console.log(`More: --cursor ${page.next_cursor}`);
}

interface ListOptions {
  limit: string;
  cursor?: string;
  json?: boolean;
}

recordsCmd
  .command('list <table>')
  .description('List records')
  .option('--limit <n>', 'How many. The most depends on your plan', '20')
  .option('--cursor <cursor>', 'Go on from an earlier list')
  .option('--json', 'JSON output')
  .action(
    run(async (table: string, opts: ListOptions) => {
      const query = { limit: Number(opts.limit), cursor: opts.cursor };
      show(await get<Page>(`${await path(table)}/list`, query), opts.json);
    }),
  );

recordsCmd
  .command('search <table>')
  .description('Find records by the value of a column, or by text')
  .option(
    '--filter <column=value>',
    'Only records with this value (can be repeated)',
    (value, all: string[]) => [...all, value],
    [],
  )
  .option('--text <text>', 'Only records that contain this text')
  .option('--limit <n>', 'How many. The most depends on your plan', '20')
  .option('--cursor <cursor>', 'Go on from an earlier search')
  .option('--json', 'JSON output')
  .action(
    run(async (table: string, opts: ListOptions & { filter: string[]; text?: string }) => {
      const filters = opts.filter.map((filter) => {
        const [column, ...value] = filter.split('=');
        if (!value.length) throw new Error(`"${filter}" is not a filter. Write it as column=value.`);
        return { property_id: column, operator: 'eq', value: value.join('=') };
      });
      const body = { filters, text_query: opts.text, limit: Number(opts.limit), cursor: opts.cursor };
      show(await post<Page>(`${await path(table)}/search`, body), opts.json);
    }),
  );

recordsCmd
  .command('get <table> <id>')
  .description('Show a record as JSON')
  .option('--json', 'JSON output (always on)')
  .action(run(async (table: string, id: string) => printJson(await get(await path(table, id)))));

recordsCmd
  .command('create <table>')
  .description('Create a record')
  .requiredOption('--data <json>', 'The columns as JSON, or @file.json')
  .option('--json', 'JSON output')
  .action(
    run(async (table: string, opts: { data: string; json?: boolean }) => {
      const properties = values(opts.data);
      const row = await post<Row>(await path(table), { properties });
      if (opts.json) printJson(row);
      else printSuccess(`Created: ${row.object_id}`);
    }),
  );

recordsCmd
  .command('update <table> <id>')
  .description('Change columns of a record. Columns you leave out stay as they are')
  .requiredOption('--data <json>', 'The columns to change as JSON, or @file.json')
  .option('--json', 'JSON output')
  .action(
    run(async (table: string, id: string, opts: { data: string; json?: boolean }) => {
      const properties = values(opts.data);
      const row = await patch<Row>(await path(table, id), { properties });
      if (opts.json) printJson(row);
      else printSuccess(`Updated: ${id}`);
    }),
  );

recordsCmd
  .command('delete <table> <id>')
  .description('Delete a record')
  .action(
    run(async (table: string, id: string) => {
      await del(await path(table, id));
      printSuccess('Deleted.');
    }),
  );
