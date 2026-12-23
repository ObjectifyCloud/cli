import { Command } from 'commander';
import { get } from '../api.js';
import { run } from '../run.js';
import { note, printJson, printTable } from '../utils/output.js';

interface LogPage {
  logs: object[];
  next_cursor: string | null;
  keep_days: number;
}

export const logsCmd = new Command('logs')
  .description('Requests to the project API that failed. Needs a full-access key')
  .option('--status <status>', 'Only this status: 4xx, 5xx or a code such as 404')
  .option('--method <method>', 'Only this method, for example POST')
  .option('--request-id <id>', 'Find one request by the id in its answer')
  .option('--limit <n>', 'How many, at most 100', '50')
  .option('--cursor <cursor>', 'Go on from an earlier list')
  .option('--json', 'JSON output')
  .action(
    run(
      async (opts: {
        status?: string;
        method?: string;
        requestId?: string;
        limit: string;
        cursor?: string;
        json?: boolean;
      }) => {
        const page = await get<LogPage>('/v1/request-logs', {
          status: opts.status,
          method: opts.method?.toUpperCase(),
          request_id: opts.requestId,
          limit: opts.limit,
          cursor: opts.cursor,
        });
        if (opts.json) {
          printJson(page);
          return;
        }
        printTable(page.logs, ['created_at', 'status', 'method', 'path', 'code', 'message', 'request_id']);
        note(`Failed requests are kept for ${page.keep_days} days.`);
        if (page.next_cursor) note(`More: --cursor ${page.next_cursor}`);
      },
    ),
  );
