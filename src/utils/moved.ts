import { Command, Option } from 'commander';
import { printError } from './output.js';

/** A command that was taken out. It says what to use, and is not in the help. */
export function moved(name: string, instead: string): Command {
  return new Command(name)
    .allowUnknownOption()
    .allowExcessArguments()
    .argument('[args...]')
    .helpOption(false)
    .action(() => printError(instead));
}

/** An option that was taken out: it is still read, so that the command can say what to use. */
export const oldOption = (flags: string) => new Option(flags).hideHelp();
