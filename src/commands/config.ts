import { Command } from 'commander';
import { getBaseUrl, setBaseUrl } from '../config.js';
import { run } from '../run.js';
import { printSuccess } from '../utils/output.js';

export const configCmd = new Command('config').description('Settings of this tool');

const checkKey = (key: string) => {
  if (key !== 'base-url') throw new Error(`There is no setting "${key}". There is one: base-url`);
};

configCmd
  .command('set <key> <value>')
  .description('Change a setting (base-url)')
  .action(
    run((key: string, value: string) => {
      checkKey(key);
      setBaseUrl(value);
      printSuccess(`Base URL set to ${value}`);
    }),
  );

configCmd
  .command('get <key>')
  .description('Show a setting (base-url)')
  .action(
    run((key: string) => {
      checkKey(key);
      console.log(getBaseUrl());
    }),
  );
