import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';

export const API = 'http://api.test';
/** The real fetch, for tests that play the browser. */
export const realFetch = globalThis.fetch;

export interface Seen {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Headers;
  text: string;
  body: any;
}

type Answer = unknown | Response | ((request: Seen) => unknown | Response | Promise<Response>);

/** Every test has its own configuration folder and a stand-in for the API, and never touches the real ones. */
export let dir = '';
export let seen: Seen[] = [];
let routes: Record<string, Answer> = {};

export const fail = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ success: false, error: { code, message }, request_id: 'req-1' }), { status, headers });

/** Sets what the API answers: `{ 'GET /v1/usage': data }`. A value is wrapped in the API's envelope. */
export function answers(more: Record<string, Answer>): void {
  routes = { ...routes, ...more };
}

export const configFile = () => join(dir, 'config.json');
export const readConfig = () => JSON.parse(readFileSync(configFile(), 'utf8'));
export const writeConfig = (config: unknown) => writeFileSync(configFile(), JSON.stringify(config));
export const file = (name: string, content: string | Buffer) => {
  writeFileSync(join(dir, name), content);
  return join(dir, name);
};

let out = '';
let err = '';

/** Runs the tool as `objectify ...args` does, and returns what it printed and its exit code. */
export async function objectify(...args: string[]): Promise<{ out: string; err: string; code: number }> {
  out = '';
  err = '';
  process.exitCode = 0;
  vi.resetModules();
  const { program } = await import('../src/program.js');
  await program.parseAsync(args, { from: 'user' });
  const code = Number(process.exitCode ?? 0);
  process.exitCode = 0;
  return { out, err, code };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'objectify-cli-'));
  vi.stubEnv('OBJECTIFY_CONFIG_DIR', dir);
  vi.stubEnv('OBJECTIFY_API_URL', API);
  vi.stubEnv('OBJECTIFY_API_KEY', 'obj_key');
  seen = [];
  routes = {
    'GET /v1/object-types': [
      { object_type_id: 't1', name: 'customers', created_at: '2026-01-01' },
      { object_type_id: 't2', name: 'orders', created_at: '2026-01-02' },
    ],
  };
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    const one: Seen = {
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: request.headers,
      text,
      body,
    };
    if (url.origin !== API) throw new Error(`A test called ${url.origin}`);
    seen.push(one);
    const route = `${one.method} ${one.path}`;
    if (!(route in routes)) return fail(404, 'NOT_FOUND', `The test has no answer for ${route}`);
    const answer = routes[route];
    const data = typeof answer === 'function' ? await answer(one) : answer;
    return data instanceof Response ? data.clone() : Response.json({ success: true, data, request_id: 'req-1' });
  });
  vi.spyOn(console, 'log').mockImplementation((...parts) => void (out += `${parts.join(' ')}\n`));
  vi.spyOn(console, 'error').mockImplementation((...parts) => void (err += `${parts.join(' ')}\n`));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => ((out += String(text)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => ((err += String(text)), true));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});
