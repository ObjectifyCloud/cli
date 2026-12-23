import { Command } from 'commander';
import chalk from 'chalk';
import { getTables } from '../api.js';
import { clearCredentials, configPath, getBaseUrl, getCredentials, getGivenKey, saveCredentials } from '../config.js';
import { revoke, signIn } from '../oauth.js';
import { run } from '../run.js';
import { openBrowser } from '../utils/browser.js';
import { oldOption } from '../utils/moved.js';
import { note, printError, printSuccess } from '../utils/output.js';

/** What the commands of this tool use. The person can give less on the page in the browser. */
const FULL_SCOPE = 'read write schema files';

export const loginCmd = new Command('login')
  .description('Sign in through the browser, or save an API key')
  .option('--api-key <key>', 'Save this API key instead')
  .option('--read-only', 'Ask for access that can read but not change anything')
  .option('--no-browser', 'Print the address of the sign-in page and do not open it')
  .addOption(oldOption('--email <email>'))
  .addOption(oldOption('--admin-key <key>'))
  .action(
    run(async (_opts: unknown, command: Command) => {
      // --api-key is also an option of the whole tool, which takes it first.
      const opts = command.optsWithGlobals<{
        apiKey?: string;
        readOnly?: boolean;
        browser: boolean;
        email?: string;
        adminKey?: string;
      }>();
      const baseUrl = getBaseUrl();
      if (opts.email || opts.adminKey) {
        printError('This way to sign in was taken out. Run `objectify login` to sign in through the browser.');
        return;
      }
      if (opts.apiKey) {
        saveCredentials({ token: opts.apiKey, tokenType: 'api_key', baseUrl });
        printSuccess(`API key saved in ${configPath()}`);
        return;
      }

      const before = getCredentials();
      const credentials = await signIn(baseUrl, opts.readOnly ? 'read' : FULL_SCOPE, (url) => {
        note(`Choose the project and what this tool may do on this page:\n${url}`);
        if (opts.browser) openBrowser(url);
      });
      saveCredentials(credentials);
      // The sign-in this one replaces must not stay open. If that fails, it is still in the list in the dashboard.
      if (before?.tokenType === 'oauth') await revoke(before).catch(() => {});
      printSuccess(`Signed in${credentials.scope ? ` with this access: ${credentials.scope}` : ''}`);
      if (getGivenKey()) note('OBJECTIFY_API_KEY is set and is used instead of this sign-in.');
    }),
  );

export const logoutCmd = new Command('logout').description('Sign out and end the access of this tool').action(
  run(async () => {
    const saved = getCredentials();
    clearCredentials();
    if (saved?.tokenType === 'oauth') {
      await revoke(saved).catch(() => {
        throw new Error(
          'Signed out on this computer, but the API could not be told. End the access of this tool in the dashboard too.',
        );
      });
    }
    printSuccess(saved?.tokenType === 'api_key' ? 'Signed out. The API key itself still works.' : 'Signed out.');
  }),
);

export const whoamiCmd = new Command('whoami')
  .description('Show how this tool is signed in, and check that it works')
  .action(
    run(async () => {
      const given = getGivenKey();
      const saved = getCredentials();
      console.log(chalk.bold('API:'), getBaseUrl());
      if (given) console.log(chalk.bold('Signed in with:'), `an API key from ${given.from}`);
      else if (saved?.tokenType === 'api_key') console.log(chalk.bold('Signed in with:'), 'a saved API key');
      else if (saved) console.log(chalk.bold('Signed in with:'), `the browser (${saved.scope ?? 'access not known'})`);
      const tables = await getTables();
      console.log(chalk.bold('Tables:'), tables.map((table) => table.name).join(', ') || 'none yet');
    }),
  );
