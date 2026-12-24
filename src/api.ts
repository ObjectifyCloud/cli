import { getBaseUrl, getGivenKey } from './config.js';
import { savedToken } from './oauth.js';
import { createSender, errorFrom, sendWithRetry, type SendInit } from './sdk/http.js';
import { note } from './utils/output.js';

type Query = Record<string, string | number | undefined>;

async function token(): Promise<string> {
  const found = getGivenKey()?.token ?? (await savedToken());
  if (!found) throw new Error('You are not signed in. Run `objectify login`, or set OBJECTIFY_API_KEY to an API key.');
  return found;
}

const onRetry = (attempt: number) => note(`The API did not answer. Trying again (${attempt})...`);

/** Every call to the project API: signed in, sent again when that is safe, and its answer without the envelope. */
export const send = <T = unknown>(method: string, path: string, init?: SendInit) =>
  createSender({ baseUrl: getBaseUrl(), getToken: token, onRetry })<T>(method, path, init);

export const get = async <T = unknown>(path: string, query?: Query) => (await send<T>('GET', path, { query })).data;
export const post = async <T = unknown>(path: string, body?: unknown) => (await send<T>('POST', path, { body })).data;
export const patch = async <T = unknown>(path: string, body?: unknown) => (await send<T>('PATCH', path, { body })).data;
export const del = async (path: string): Promise<void> => void (await send('DELETE', path));

/** An answer that is a file, not JSON in the API's envelope. */
export async function getFile(path: string): Promise<Response> {
  const request = new Request(getBaseUrl() + path, { headers: { Authorization: `Bearer ${await token()}` } });
  const response = await sendWithRetry(request, { onRetry, timeout: 10 * 60_000 });
  if (!response.ok) throw await errorFrom(response);
  return response;
}

/** Every row of a list that answers in pages of at most 500. */
export async function getAll<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, pagination } = await send<T[]>('GET', path, { query: { limit: 500, offset: rows.length } });
    rows.push(...data);
    if (!pagination?.has_more || data.length === 0) return rows;
  }
}

export interface Table {
  object_type_id: string;
  name: string;
  created_at: string;
}

export const getTables = () => getAll<Table>('/v1/object-types');

/** A table by its name or its id. */
export async function getTable(nameOrId: string): Promise<Table> {
  const tables = await getTables();
  const table = tables.find((t) => t.name === nameOrId) ?? tables.find((t) => t.object_type_id === nameOrId);
  if (table) return table;
  throw new Error(
    `There is no table "${nameOrId}". Tables here: ${tables.map((t) => t.name).join(', ') || 'none yet'}`,
  );
}
