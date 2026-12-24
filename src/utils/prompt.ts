import { createInterface } from 'node:readline/promises';

/** Asks a yes or no question. Without a terminal nobody can answer, so that is an error. */
export async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error('Nobody can answer here. Add --yes to go on without asking.');
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return /^y(es)?$/i.test((await prompt.question(`${question} (y/N) `)).trim());
  } finally {
    prompt.close();
  }
}
