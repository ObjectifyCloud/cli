import { Command } from 'commander';
import { getBaseUrl } from '../config.js';
import { run } from '../run.js';
import { createSender } from '../sdk/http.js';
import { printSuccess } from '../utils/output.js';

export const healthCmd = new Command('health').description('Check that the API answers').action(
  run(async () => {
    const start = Date.now();
    // Needs no sign-in, and says at once when something is wrong.
    const { data } = await createSender({ baseUrl: getBaseUrl(), maxRetries: 0 })<{ status: string }>('GET', '/health');
    printSuccess(`${getBaseUrl()} — ${data.status} (${Date.now() - start}ms)`);
  }),
);
