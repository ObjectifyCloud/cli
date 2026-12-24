import { Command } from 'commander';
import { getAll, getTables } from '../api.js';
import { run } from '../run.js';
import { tableTypes, type ColumnInfo, type TableInfo } from '../sdk/table-types.js';
import { printSuccess, writeOut } from '../utils/output.js';

/** How many tables are read at the same time. */
const AT_ONCE = 5;

export const typesCmd = new Command('types')
  .description('Write the TypeScript types of the tables: objectify types > objectify.d.ts')
  .option('--output <file>', 'Write to this file instead of the standard output')
  .action(
    run(async (opts: { output?: string }) => {
      const all = await getTables();
      const tables: TableInfo[] = [];
      for (let i = 0; i < all.length; i += AT_ONCE) {
        const read = all.slice(i, i + AT_ONCE).map(async ({ name, object_type_id }) => ({
          name,
          columns: await getAll<ColumnInfo>(`/v1/object-types/${object_type_id}/properties`),
        }));
        tables.push(...(await Promise.all(read)));
      }
      if (writeOut(opts.output, tableTypes(tables))) printSuccess(`Saved to ${opts.output}`);
    }),
  );
