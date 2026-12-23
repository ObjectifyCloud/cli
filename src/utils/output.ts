import { writeFileSync } from 'node:fs';
import chalk from 'chalk';

export function printJson(data: unknown): void {
  console.log(JSON.stringify(data, null, 2));
}

const cell = (value: unknown) =>
  typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');

export function printTable(rows: object[], columns: string[]): void {
  if (!rows.length) {
    console.log(chalk.gray('No results.'));
    return;
  }
  const cells = rows.map((row) => columns.map((column) => cell((row as Record<string, unknown>)[column])));
  const widths = columns.map((column, i) =>
    cells.reduce((width, row) => Math.max(width, row[i].length), column.length),
  );
  const line = (values: string[]) => values.map((value, i) => value.padEnd(widths[i])).join('  ');
  console.log(chalk.bold(line(columns)));
  console.log(chalk.gray(widths.map((width) => '─'.repeat(width)).join('──')));
  for (const row of cells) console.log(line(row));
}

export function printSuccess(msg: string): void {
  console.log(chalk.green('✓'), msg);
}

/** For the person, not for the program that reads the output. */
export function note(msg: string): void {
  console.error(chalk.gray(msg));
}

// Every failure ends here, so this is what makes a command exit with 1.
export function printError(msg: string): void {
  console.error(chalk.red('✗'), msg);
  process.exitCode = 1;
}

/** Writes to a file, or to the standard output when there is no file or it is "-". Returns true for a file. */
export function writeOut(file: string | undefined, content: string | Buffer): boolean {
  if (file && file !== '-') {
    writeFileSync(file, content);
    return true;
  }
  process.stdout.write(content);
  return false;
}
