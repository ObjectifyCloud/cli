import { Command } from 'commander';
import { getBaseUrl } from '../config.js';
import { run } from '../run.js';
import { createSender } from '../sdk/http.js';
import { printSuccess } from '../utils/output.js';

export const healthCmd = new Command('health').description('Check that the API answers').action(
  run(async () => {
    const start = Date.now();
    // Needs no sign-in, and says at once when something is wrong.
    const answer = await createSender({ baseUrl: getBaseUrl(), maxRetries: 0 })('GET', '/health');
    // Unlike every other answer, this one is not wrapped in `data`.
    const { status } = answer as unknown as { status?: string };
    if (!status) throw new Error(`${getBaseUrl()} answers, but it is not the Objectify API.`);
    printSuccess(`${getBaseUrl()} — ${status} (${Date.now() - start}ms)`);
  }),
);
