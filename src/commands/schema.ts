import { existsSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { getAll, getTable, getTables, post, send } from '../api.js';
import { run } from '../run.js';
import type { ColumnInfo } from '../sdk/table-types.js';
import { moved } from '../utils/moved.js';
import { note, printError, printJson, printSuccess, printTable, writeOut } from '../utils/output.js';
import { confirm } from '../utils/prompt.js';

/** The parts of a project that a file can hold. */
const SECTIONS = 'tables,policies,forms,automations,views,dashboards,roles,workflows,branding';

interface Setup {
  format: string;
  version: number;
  exported_at?: string;
  [section: string]: unknown;
}

interface Change {
  section: string;
  name: string;
  table?: string;
  action: 'create' | 'update' | 'same' | 'conflict' | 'extra';
  details?: string[];
}

interface Preview {
  changes: Change[];
  can_apply: boolean;
}

export const schemaCmd = new Command('schema').description('Tables, columns and the rest of a project as a file');

schemaCmd
  .command('list')
  .description('List the tables')
  .option('--json', 'JSON output')
  .action(
    run(async (opts: { json?: boolean }) => {
      const tables = await getTables();
      if (opts.json) printJson(tables);
      else printTable(tables, ['object_type_id', 'name', 'created_at']);
    }),
  );

schemaCmd
  .command('get <table>')
  .description('Show the columns of a table')
  .option('--json', 'JSON output')
  .action(
    run(async (name: string, opts: { json?: boolean }) => {
      const table = await getTable(name);
      const columns = await getAll<ColumnInfo>(`/v1/object-types/${table.object_type_id}/properties`);
      if (opts.json) printJson({ ...table, columns });
      else printTable(columns, ['name', 'data_type', 'is_required', 'is_unique', 'is_indexed', 'is_sortable']);
    }),
  );

schemaCmd
  .command('create')
  .description('Create an empty table')
  .requiredOption('--name <name>', 'Name of the table')
  .action(
    run(async (opts: { name: string }) => {
      const table = await post<{ object_type_id: string }>('/v1/object-types', { name: opts.name });
      printSuccess(`Created ${opts.name}: ${table.object_type_id}`);
    }),
  );

function readSetup(file: string): Setup {
  const text = readFileSync(file === '-' ? 0 : file, 'utf8');
  let setup: Setup | null = null;
  try {
    setup = JSON.parse(text);
  } catch {
    // Said below, with the same advice.
  }
  if (setup?.format !== 'objectify.setup') {
    throw new Error(`${file} is not a set-up file. Make one with \`objectify schema pull ${file}\`.`);
  }
  return setup;
}

const LOOKS: Record<Change['action'], (text: string) => string> = {
  create: (text) => chalk.green(`+ add      ${text}`),
  update: (text) => chalk.yellow(`~ change   ${text}`),
  conflict: (text) => chalk.red(`! conflict ${text}`),
  extra: (text) => chalk.gray(`  not in the file: ${text}`),
  same: (text) => text,
};

/** Asks the API what the file would change, and shows it. */
async function compare(setup: Setup, json = false) {
  const spinner = ora('Comparing...').start();
  const preview = await post<Preview>('/v1/setup/preview', { setup }).finally(() => spinner.stop());
  const count = (action: Change['action']) => preview.changes.filter((change) => change.action === action).length;
  const [create, update, conflict, extra] = (['create', 'update', 'conflict', 'extra'] as const).map(count);
  if (json) {
    printJson(preview);
  } else {
    for (const change of preview.changes) {
      if (change.action === 'same') continue;
      console.log(LOOKS[change.action](`${change.section}: ${change.table ? `${change.table} / ` : ''}${change.name}`));
      for (const detail of change.details ?? []) console.log(`             ${detail}`);
    }
    console.log(
      create + update + conflict === 0
        ? 'The project already has everything in the file.'
        : `${create} to add, ${update} to change, ${conflict} in conflict.`,
    );
    if (extra) note('Nothing is ever deleted: what is not in the file stays in the project.');
  }
  return { ...preview, toApply: create + update, conflict };
}

schemaCmd
  .command('pull <file>')
  .description('Save the tables, columns and policies to a file ("-" for the standard output)')
  .option('--include <parts>', `What to save, or "all": ${SECTIONS}`, 'tables,policies')
  .action(
    run(async (file: string, opts: { include: string }) => {
      const include = opts.include === 'all' ? SECTIONS : opts.include.replace(/\s/g, '');
      const { data: setup } = await send<Setup>('GET', '/v1/setup', { query: { include } });
      if (file !== '-' && existsSync(file)) {
        // The time alone is not a change: the file stays as it is, so version control stays quiet.
        const saved = JSON.parse(readFileSync(file, 'utf8') || 'null') as Setup | null;
        if (isDeepStrictEqual({ ...saved, exported_at: setup.exported_at }, setup)) {
          printSuccess(`${file} is up to date`);
          return;
        }
      }
      if (writeOut(file, `${JSON.stringify(setup, null, 2)}\n`)) printSuccess(`Saved to ${file}`);
    }),
  );

schemaCmd
  .command('diff <file>')
  .description('Show what `schema push` would change. Exits with 0 for nothing, 2 for changes and 1 for an error')
  .option('--json', 'JSON output')
  .action(
    run(async (file: string, opts: { json?: boolean }) => {
      const { toApply, conflict } = await compare(readSetup(file), opts.json);
      if (toApply + conflict > 0) process.exitCode = 2;
    }),
  );

schemaCmd
  .command('push <file>')
  .description('Change the project to match a file: shows the differences and asks first')
  .option('--yes', 'Apply without asking, for scripts')
  .action(
    run(async (file: string, opts: { yes?: boolean }) => {
      const setup = readSetup(file);
      const { toApply, conflict, can_apply } = await compare(setup);
      if (conflict > 0 || !can_apply) {
        throw new Error('Nothing was changed: this file cannot be applied until the conflicts are solved.');
      }
      if (toApply === 0) return;
      if (!opts.yes && !(await confirm('Apply these changes?'))) throw new Error('Nothing was changed.');

      const spinner = ora('Applying...').start();
      const { applied, failed } = await post<{ applied: Change[]; failed: Array<Change & { error?: string }> }>(
        '/v1/setup/apply',
        { setup, confirm: true },
      ).finally(() => spinner.stop());
      if (failed.length === 0) {
        printSuccess(`Applied ${applied.length} change${applied.length === 1 ? '' : 's'}`);
        return;
      }
      for (const { section, name, error, details = [] } of failed) {
        printError(`${section}: ${name}: ${error ?? (details.join(', ') || 'did not work')}`);
      }
      printError(`Applied ${applied.length}, but ${failed.length} did not work. It is safe to run this again.`);
    }),
  );

schemaCmd.addCommand(moved('export', 'Use `objectify schema pull <file>`: it also saves the columns and policies.'), {
  hidden: true,
});
