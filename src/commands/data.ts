import { openAsBlob, writeFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { Command } from 'commander';
import ora from 'ora';
import { get, getFile, getTable, post, send } from '../api.js';
import { run } from '../run.js';
import { uploadFile } from '../sdk/upload.js';
import { note, printError, printSuccess, writeOut } from '../utils/output.js';

const POLL_MS = 1000;

interface DataImport {
  import_id: string;
  status: 'pending' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';
  total_rows: number | null;
  processed_rows: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  ignored_columns: string[];
  error: string | null;
}

/** The failed rows of an import start with their place in the file and the reason. */
const FAILED_ROW = /^(\d+),(?:"((?:[^"]|"")*)"|([^,]*))/;
const REASONS_SHOWN = 10;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`;

function counts(done: DataImport): string {
  const parts = [
    [done.created, 'added'],
    [done.updated, 'updated'],
    [done.unchanged, 'already the same'],
    [done.skipped, 'skipped'],
  ] as const;
  const some = parts.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
  return some.length ? some.join(', ') : 'nothing to add';
}

/** The failed rows, in the file that was asked for or as the first reasons. */
async function showFailed(done: DataImport, saveTo: string | undefined): Promise<void> {
  const text = await (await getFile(`/v1/data/imports/${encodeURIComponent(done.import_id)}/errors`)).text();
  if (saveTo) {
    writeFileSync(saveTo, text);
    note(`Saved the rows that failed, with the reasons, to ${saveTo}. Put them right and import that file.`);
    return;
  }
  const reasons = text.split('\n').flatMap((line) => {
    const [, row, quoted, plain] = FAILED_ROW.exec(line) ?? [];
    return row ? [`Row ${row}: ${quoted?.replace(/""/g, '"') ?? plain}`] : [];
  });
  reasons.slice(0, REASONS_SHOWN).forEach((reason) => note(reason));
  if (done.failed > REASONS_SHOWN) note('Add --failed <file> to save every row that fails.');
}

export const importCmd = new Command('import')
  .description('Add the rows of a CSV, JSON or JSON-lines file to a table')
  .argument('<table>', 'Name or id of the table')
  .argument('<file>', 'A CSV file with the column names in the first line, or a JSON file with a list of objects')
  .option('--match <column>', 'Rows with the same value in this unique column update the record that has it')
  .option('--skip-existing', 'With --match: leave records that exist as they are')
  .option('--failed <file>', 'Save the rows that fail in this CSV file')
  .action(
    run(async (name: string, path: string, opts: { match?: string; skipExisting?: boolean; failed?: string }) => {
      if (opts.skipExisting && !opts.match) throw new Error('--skip-existing goes with --match.');
      const { object_type_id } = await getTable(name);
      const file = await openAsBlob(path);
      const spinner = ora('Uploading...').start();
      let done: DataImport;
      try {
        const { file_id } = await uploadFile(send, file, { filename: basename(path), content_type: 'text/plain' });
        done = await post<DataImport>('/v1/data/imports', {
          object_type_id,
          file_id,
          match_on: opts.match,
          if_exists: opts.skipExisting ? 'skip' : undefined,
          delete_file: true,
        });
        while (done.status === 'pending' || done.status === 'running') {
          spinner.text =
            done.total_rows === null
              ? 'Reading the file...'
              : `Importing ${done.processed_rows} of ${rows(done.total_rows)}...`;
          await wait(POLL_MS);
          done = await get<DataImport>(`/v1/data/imports/${encodeURIComponent(done.import_id)}`);
        }
      } finally {
        spinner.stop();
      }
      if (done.ignored_columns.length)
        note(`Left out, the table has no such column: ${done.ignored_columns.join(', ')}`);
      if (done.failed > 0) await showFailed(done, opts.failed);
      if (done.status === 'completed') printSuccess(`Imported ${path} into ${name}: ${counts(done)}`);
      else if (done.status === 'partial') printError(`${rows(done.failed)} failed. The others: ${counts(done)}.`);
      else printError(`${done.error ?? 'The import was stopped.'} (${counts(done)})`);
    }),
  );

export const exportCmd = new Command('export')
  .description('Save the records of a table as CSV or JSON')
  .argument('<table>', 'Name or id of the table')
  .option('--format <format>', 'csv or json. Follows the name of the file when left out')
  .option('--output <file>', 'Write to this file instead of the standard output')
  .option('--since <date>', 'Only records changed since then, for example 2026-12-01')
  .action(
    run(async (name: string, opts: { format?: string; output?: string; since?: string }) => {
      const format = opts.format ?? (extname(opts.output ?? '').toLowerCase() === '.csv' ? 'csv' : 'json');
      if (format !== 'csv' && format !== 'json') throw new Error('--format is csv or json.');
      const spinner = ora('Exporting...').start();
      try {
        const { object_type_id } = await getTable(name);
        const result = await post<{ record_count: number; truncated: boolean; download_path: string }>(
          '/v1/data/export',
          { object_type_id, format, since: opts.since },
        );
        const content = Buffer.from(await (await getFile(result.download_path)).arrayBuffer());
        spinner.stop();
        if (writeOut(opts.output, content)) printSuccess(`Saved ${result.record_count} records to ${opts.output}`);
        if (result.truncated) {
          printError(`Only the first ${result.record_count} records were exported: that is the most your plan allows.`);
        }
      } finally {
        spinner.stop();
      }
    }),
  );
