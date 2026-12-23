import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { Command } from 'commander';
import ora from 'ora';
import { getFile, getTable, post, send } from '../api.js';
import { run } from '../run.js';
import { note, printError, printSuccess, writeOut } from '../utils/output.js';

/** The most rows the API takes in one request. */
const ROWS_PER_REQUEST = 800;

/** The records of a CSV text, as they are written. A line break between quotes belongs to the value. */
export function csvRecords(text: string): string[] {
  const records: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '"') quoted = !quoted;
    else if (i === text.length || (text[i] === '\n' && !quoted)) {
      const record = text.slice(start, i).replace(/\r$/, '');
      if (record) records.push(record);
      start = i + 1;
    }
  }
  return records;
}

const lines = (record: string) => record.split('\n').length;

/** Rows in parts that the API takes. It counts the lines of a CSV, so a value with line breaks counts for more. */
export function inParts<T>(rows: T[], size: (row: T) => number): T[][] {
  const parts: T[][] = [];
  let used = Infinity;
  for (const row of rows) {
    if (used + size(row) > ROWS_PER_REQUEST) {
      parts.push([]);
      used = 0;
    }
    parts[parts.length - 1].push(row);
    used += size(row);
  }
  return parts;
}

interface Imported {
  imported: number;
  errors: Array<{ row: number; error: string }>;
}

export const importCmd = new Command('import')
  .description('Add the rows of a .csv or .json file to a table')
  .argument('<table>', 'Name or id of the table')
  .argument('<file>', 'A .csv file with the column names in the first line, or a .json file with a list of objects')
  .option('--from-row <n>', 'Start at this row, to go on after an import that stopped', '1')
  .action(
    run(async (name: string, file: string, opts: { fromRow: string }) => {
      const first = Number(opts.fromRow);
      if (!Number.isInteger(first) || first < 1) throw new Error('--from-row is a number from 1.');
      const kind = extname(file).toLowerCase();
      if (kind !== '.csv' && kind !== '.json') throw new Error('Give a .csv or a .json file.');
      const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');

      let sendPart: (typeId: string, rows: unknown[]) => Promise<Imported>;
      let rows: unknown[];
      let size: (row: unknown) => number = () => 1;
      if (kind === '.csv') {
        const [header, ...records] = csvRecords(text);
        rows = records;
        size = (record) => lines(record as string);
        sendPart = async (typeId, part) => {
          const body = new Blob([[header, ...part].join('\n')], { type: 'text/csv' });
          return (await send<Imported>('POST', '/v1/data/import', { body, headers: { 'X-Object-Type-Id': typeId } }))
            .data;
        };
      } else {
        const parsed: unknown = JSON.parse(text);
        if (!Array.isArray(parsed)) throw new Error('The .json file must hold a list of objects.');
        rows = parsed;
        sendPart = (object_type_id, data) => post('/v1/data/import', { object_type_id, format: 'json', data });
      }
      const waiting = rows.slice(first - 1);
      if (waiting.length === 0) throw new Error(`There is nothing to import: ${file} has ${rows.length} rows.`);

      const { object_type_id: typeId } = await getTable(name);
      let done = first - 1;
      let imported = 0;
      let refused = 0;
      const spinner = ora().start();
      try {
        for (const part of inParts(waiting, size)) {
          spinner.text = `Importing ${done} of ${rows.length}...`;
          const answer = await sendPart(typeId, part);
          for (const { row, error } of answer.errors) printError(`Row ${done + row}: ${error}`);
          imported += answer.imported;
          refused += answer.errors.length;
          done += part.length;
        }
      } catch (err) {
        spinner.stop();
        note(
          `Imported ${imported} rows, then stopped in the rows after ${done}. To go on: --from-row ${done + 1}. ` +
            `Row numbers in the message below count from there.`,
        );
        throw err;
      }
      spinner.stop();
      if (refused) printError(`Imported ${imported} rows. ${refused} were refused, for the reasons above.`);
      else printSuccess(`Imported ${imported} rows into ${name}`);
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
