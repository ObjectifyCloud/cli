import { openAsBlob } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { Command } from 'commander';
import ora from 'ora';
import { del, get, getTable, post, send } from '../api.js';
import { run } from '../run.js';
import { uploadFile } from '../sdk/upload.js';
import { note, printJson, printSuccess, printTable } from '../utils/output.js';

export const filesCmd = new Command('files').description('Files of the project');

filesCmd
  .command('list')
  .description('List files')
  .option('--folder <folder>', 'Only files in this folder')
  .option('--json', 'JSON output')
  .action(
    run(async (opts: { folder?: string; json?: boolean }) => {
      const data = await post<{ results: object[] }>('/v1/files/search', { folder: opts.folder });
      if (opts.json) printJson(data);
      else printTable(data.results ?? [], ['file_id', 'filename', 'mime_type', 'size_bytes', 'folder']);
    }),
  );

filesCmd
  .command('get <fileId>')
  .description('Show the details of a file as JSON')
  .action(run(async (fileId: string) => printJson(await get(`/v1/files/${encodeURIComponent(fileId)}`))));

/**
 * The API recognises images, PDFs and archives by their first bytes. These are the common types it cannot tell from
 * the content, so the name decides.
 */
const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.csv': 'text/csv',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xml': 'application/xml',
};

interface UploadFlags {
  name?: string;
  folder?: string;
  type?: string;
  public?: boolean;
  table?: string;
  record?: string;
  json?: boolean;
}

filesCmd
  .command('upload <path>')
  .description('Upload a file of any size your plan allows')
  .option('--name <name>', 'Store it under this name')
  .option('--folder <folder>', 'Put it in this folder')
  .option('--type <type>', 'Its content type, for example application/pdf')
  .option('--public', 'Let anyone with the link open it')
  .option('--table <table>', 'With --record: the table of the record it belongs to')
  .option('--record <id>', 'With --table: attach it to this record')
  .option('--json', 'JSON output')
  .action(
    run(async (path: string, opts: UploadFlags) => {
      if (Boolean(opts.table) !== Boolean(opts.record)) throw new Error('--table and --record go together.');
      const object_type_id = opts.table && (await getTable(opts.table)).object_type_id;
      // Reads from the disk as it goes: a large file does not have to fit in the memory.
      const file = await openAsBlob(path);
      const spinner = ora('Uploading...').start();
      const stored = await uploadFile(send, file, {
        filename: opts.name ?? basename(path),
        content_type: opts.type ?? TYPES[extname(path).toLowerCase()],
        access: opts.public ? 'public' : 'private',
        folder: opts.folder,
        object_type_id,
        object_id: opts.record,
        onProgress: ({ loaded, total }) => (spinner.text = `Uploading... ${Math.floor((loaded / total) * 100)}%`),
      }).finally(() => spinner.stop());
      if (opts.json) {
        printJson(stored);
        return;
      }
      printSuccess(`Uploaded: ${stored.file_id}`);
      if (stored.public_url) console.log(stored.public_url);
    }),
  );

filesCmd
  .command('download <fileId>')
  .description('Print a link to a file that works for a short time, or save the file')
  .option('--output <path>', 'Save it here')
  .action(
    run(async (fileId: string, opts: { output?: string }) => {
      const { url } = await post<{ url: string }>(`/v1/files/${encodeURIComponent(fileId)}/signed-url`, {});
      if (!opts.output) {
        console.log(url);
        return;
      }
      const response = await fetch(url);
      if (!response.ok || !response.body)
        throw new Error(`The file could not be downloaded (HTTP ${response.status}).`);
      await writeFile(opts.output, response.body);
      note(`Saved to ${opts.output}`);
    }),
  );

filesCmd
  .command('delete <fileId>')
  .description('Delete a file')
  .action(
    run(async (fileId: string) => {
      await del(`/v1/files/${encodeURIComponent(fileId)}`);
      printSuccess('Deleted.');
    }),
  );
