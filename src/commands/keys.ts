import { Command } from 'commander';
import { del, get, post } from '../api.js';
import { run } from '../run.js';
import { oldOption } from '../utils/moved.js';
import { note, printJson, printSuccess, printTable } from '../utils/output.js';

export const keysCmd = new Command('keys').description('API keys of the project. Changes need a full-access key');

const list = (value: string) => value.split(',').map((part) => part.trim());

/** Keys belong to the project this tool is signed in to, so there is no project to choose. */
function noTenant(opts: { tenant?: string }): void {
  if (opts.tenant) throw new Error('--tenant was taken out: keys belong to the project of your sign-in or API key.');
}

keysCmd
  .command('list')
  .description('List the keys')
  .option('--json', 'JSON output')
  .addOption(oldOption('--tenant <id>'))
  .action(
    run(async (opts: { json?: boolean; tenant?: string }) => {
      noTenant(opts);
      const keys = await get<object[]>('/v1/keys');
      if (opts.json) printJson(keys);
      else printTable(keys, ['key_id', 'label', 'scopes', 'status', 'expires_at', 'created_at']);
    }),
  );

/** Only the key goes to the standard output, so a script can keep it. */
function showNew(key: { key_id: string }, token: string): void {
  note(`Key ${key.key_id}. It is shown once, so store it now:`);
  console.log(token);
}

keysCmd
  .command('create')
  .description('Create a key and print it')
  .requiredOption(
    '--scopes <scopes>',
    'read, write, schema, files, auth, ai (separated by commas), or "*" for everything',
  )
  .option('--name <name>', 'What the key is for')
  .option('--expires <date>', 'When the key stops working, for example 2027-06-30')
  .option('--ips <addresses>', 'Only accept the key from these addresses, separated by commas')
  .addOption(oldOption('--tenant <id>'))
  .action(
    run(async (opts: { scopes: string; name?: string; expires?: string; ips?: string; tenant?: string }) => {
      noTenant(opts);
      const expires = opts.expires ? new Date(opts.expires) : undefined;
      if (expires && Number.isNaN(expires.getTime())) throw new Error(`"${opts.expires}" is not a date.`);
      const { key, token } = await post<{ key: { key_id: string }; token: string }>('/v1/keys', {
        label: opts.name,
        scopes: list(opts.scopes),
        expires_at: expires?.toISOString(),
        ip_allowlist: opts.ips ? list(opts.ips) : undefined,
      });
      showNew(key, token);
    }),
  );

keysCmd
  .command('rotate <keyId>')
  .description('Replace a key by a new one with the same access, and print it')
  .action(
    run(async (keyId: string) => {
      const answer = await post<{ new_key: { key_id: string }; token: string }>(
        `/v1/keys/${encodeURIComponent(keyId)}/rotate`,
      );
      showNew(answer.new_key, answer.token);
    }),
  );

keysCmd
  .command('revoke <keyId>')
  .description('Stop a key from working')
  .addOption(oldOption('--tenant <id>'))
  .action(
    run(async (keyId: string, opts: { tenant?: string }) => {
      noTenant(opts);
      await del(`/v1/keys/${encodeURIComponent(keyId)}`);
      printSuccess('Revoked.');
    }),
  );
