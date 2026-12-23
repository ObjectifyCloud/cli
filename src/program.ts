import { Command } from 'commander';
import { configCmd } from './commands/config.js';
import { exportCmd, importCmd } from './commands/data.js';
import { filesCmd } from './commands/files.js';
import { healthCmd } from './commands/health.js';
import { keysCmd } from './commands/keys.js';
import { loginCmd, logoutCmd, whoamiCmd } from './commands/login.js';
import { logsCmd } from './commands/logs.js';
import { recordsCmd } from './commands/records.js';
import { schemaCmd } from './commands/schema.js';
import { typesCmd } from './commands/types.js';
import { setKeyOption } from './config.js';
import { moved } from './utils/moved.js';

export const program = new Command()
  .name('objectify')
  .description('Command line tool for Objectify projects')
  .version('0.1.0')
  .option(
    '--api-key <key>',
    'Use this API key for this command. OBJECTIFY_API_KEY does the same and stays out of lists',
  )
  .hook('preAction', (whole) => setKeyOption(whole.opts<{ apiKey?: string }>().apiKey));

for (const command of [
  loginCmd,
  logoutCmd,
  whoamiCmd,
  schemaCmd,
  typesCmd,
  recordsCmd,
  importCmd,
  exportCmd,
  filesCmd,
  keysCmd,
  logsCmd,
  healthCmd,
  configCmd,
]) {
  program.addCommand(command);
}
program.addCommand(
  moved(
    'tenants',
    'This was taken out: a sign-in or an API key belongs to one project. Make projects in the dashboard, and run `objectify login` to change to another one.',
  ),
  { hidden: true },
);
