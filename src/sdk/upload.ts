/**
 * Uploads one file: in one request while it is small enough for that, otherwise in parts. The command line tool
 * keeps a copy of this file (cli/src/sdk/upload.ts; a test there keeps them the same).
 */
import type { Send } from './http.js';

export interface StoredFile {
  file_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  access: 'public' | 'private';
  status: string;
  folder: string;
  version: number;
  object_type_id: string | null;
  object_id: string | null;
  /** Only for public files. */
  public_url?: string;
  created_at: string;
  updated_at: string;
  [field: string]: unknown;
}

export interface UploadOptions {
  /** Needed when the file has no name of its own (anything but a File). */
  filename?: string;
  content_type?: string;
  /** 'private' if left out. */
  access?: 'public' | 'private';
  folder?: string;
  meta?: Record<string, unknown>;
  /** The record the file belongs to. */
  object_type_id?: string;
  object_id?: string;
  onProgress?: (progress: { loaded: number; total: number }) => void;
  signal?: AbortSignal;
}

/** The most the API takes in one request. */
export const DIRECT_UPLOAD_BYTES = 25 * 1024 * 1024;
const PARTS_AT_ONCE = 3;
/** One request may carry a whole file or part over a slow connection. */
const REQUEST_TIMEOUT_MS = 10 * 60_000;

export async function uploadFile(send: Send, file: Blob, options: UploadOptions = {}): Promise<StoredFile> {
  const { access, folder, meta, object_type_id, object_id, signal, onProgress } = options;
  const filename = options.filename ?? (file as { name?: string }).name;
  if (!filename) throw new Error('Give the file a name: upload(file, { filename: "photo.jpg" })');
  const content_type = options.content_type || file.type || 'application/octet-stream';
  const total = file.size;
  const request = { signal, timeout: REQUEST_TIMEOUT_MS };

  if (total <= DIRECT_UPLOAD_BYTES) {
    const form = new FormData();
    form.set('file', file.slice(0, total, content_type), filename);
    const fields = { access, folder, object_type_id, object_id, meta: meta && JSON.stringify(meta) };
    for (const [name, value] of Object.entries(fields)) if (value !== undefined) form.set(name, value);
    const { data } = await send<StoredFile>('POST', '/v1/files/upload', { ...request, body: form });
    onProgress?.({ loaded: total, total });
    return data;
  }

  const { data: upload } = await send<{ upload_id: string; part_size: number; part_count: number }>(
    'POST',
    '/v1/files/uploads',
    { signal, body: { filename, size_bytes: total, content_type, access, object_type_id, object_id } },
  );
  const path = `/v1/files/uploads/${encodeURIComponent(upload.upload_id)}`;
  let stored: StoredFile;
  // A part that fails for good stops the others.
  const stop = new AbortController();
  const partSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  try {
    let next = 1;
    let loaded = 0;
    const worker = async () => {
      while (next <= upload.part_count) {
        const number = next++;
        const start = (number - 1) * upload.part_size;
        const part = file.slice(start, Math.min(start + upload.part_size, total), 'application/octet-stream');
        await send('PUT', `${path}/parts/${number}`, { ...request, signal: partSignal, body: part });
        loaded += part.size;
        onProgress?.({ loaded, total });
      }
    };
    await Promise.all(Array.from({ length: PARTS_AT_ONCE }, worker));
    ({ data: stored } = await send<StoredFile>('POST', `${path}/complete`, request));
  } catch (err) {
    stop.abort();
    // Otherwise the parts would be kept for a day.
    await send('DELETE', path).catch(() => {});
    throw err;
  }
  if (folder === undefined && meta === undefined) return stored;
  const { data } = await send<StoredFile>('PATCH', `/v1/files/${encodeURIComponent(stored.file_id)}`, {
    signal,
    body: { folder, meta },
  });
  return data;
}
