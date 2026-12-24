import { createHash } from 'node:crypto';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { API, answers, configFile, fail, objectify, readConfig, realFetch, seen, writeConfig } from './helpers.js';

/** What the person does in the browser: gets the address of the sign-in page. */
let browser: (url: URL) => Promise<void>;
vi.mock('../src/utils/browser.js', () => ({ openBrowser: (url: string) => void browser(new URL(url)) }));

const DISCOVERY = 'GET /.well-known/oauth-authorization-server';
const json = (body: unknown, status = 200) => Response.json(body, { status });
const server = (more: object = {}) =>
  json({
    issuer: API,
    authorization_endpoint: `${API}/oauth/authorize`,
    token_endpoint: `${API}/oauth/token`,
    revocation_endpoint: `${API}/oauth/revoke`,
    ...more,
  });

const form = (text: string) => Object.fromEntries(new URLSearchParams(text));
const back = (url: URL, params: Record<string, string>) =>
  realFetch(`${url.searchParams.get('redirect_uri')}?${new URLSearchParams(params)}`);

/** A saved sign-in whose access token is over. */
const signedIn = (more: object = {}) =>
  writeConfig({
    baseUrl: API,
    credentials: {
      token: 'old-access',
      tokenType: 'oauth',
      baseUrl: API,
      refreshToken: 'refresh-1',
      expiresAt: Date.now() - 1000,
      scope: 'read write',
      ...more,
    },
  });

describe('objectify login', () => {
  it('signs in through the browser and keeps the sign-in where only this person can read it', async () => {
    vi.stubEnv('OBJECTIFY_API_KEY', '');
    let asked: Record<string, string> = {};
    let shown = '';
    browser = async (url) => {
      asked = Object.fromEntries(url.searchParams);
      expect(url.origin + url.pathname).toBe(`${API}/oauth/authorize`);
      // Another page that guesses the address does not get in the way.
      expect((await back(url, { code: 'evil', state: 'wrong' })).status).toBe(400);
      shown = await (await back(url, { code: 'code-1', state: asked.state, iss: API })).text();
    };
    answers({
      [DISCOVERY]: server(),
      'POST /oauth/token': json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'read write',
      }),
    });

    const { out, code } = await objectify('login');

    expect(out).toContain('Signed in with this access: read write');
    expect(code).toBe(0);
    await vi.waitFor(() => expect(shown).toContain('You can close this page'));
    expect(asked).toMatchObject({
      response_type: 'code',
      client_id: 'objectify-cli',
      scope: 'read write schema files',
      code_challenge_method: 'S256',
    });
    expect(asked.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    const sent = form(seen.find((s) => s.path === '/oauth/token')!.text);
    expect(sent).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      client_id: 'objectify-cli',
      redirect_uri: asked.redirect_uri,
    });
    expect(createHash('sha256').update(sent.code_verifier).digest('base64url')).toBe(asked.code_challenge);
    expect(readConfig().credentials).toMatchObject({ token: 'access-1', refreshToken: 'refresh-1', baseUrl: API });
    if (process.platform !== 'win32') expect(statSync(configFile()).mode & 0o777).toBe(0o600);

    await objectify('schema', 'list');
    expect(seen.at(-1)!.headers.get('Authorization')).toBe('Bearer access-1');
  });

  it('can ask for access that only reads', async () => {
    let scope: string | null = '';
    browser = async (url) => {
      scope = url.searchParams.get('scope');
      await back(url, { error: 'access_denied', state: url.searchParams.get('state')! });
    };
    answers({ [DISCOVERY]: server() });
    const { err, code } = await objectify('login', '--read-only');
    expect(scope).toBe('read');
    expect(err).toContain('The sign-in was refused in the browser.');
    expect(code).toBe(1);
    expect(existsSync(configFile()) && readConfig().credentials).toBeFalsy();
  });

  it('sends nothing to another address that the API names', async () => {
    browser = async () => expect.unreachable();
    answers({ [DISCOVERY]: server({ token_endpoint: 'https://evil.example/token' }) });
    const { err, code } = await objectify('login');
    expect(err).toContain('sends sign-ins to another address');
    expect(code).toBe(1);
  });

  it('saves an API key, and tightens a file that others could read', async () => {
    vi.stubEnv('OBJECTIFY_API_KEY', '');
    writeFileSync(configFile(), JSON.stringify({ baseUrl: API, token: 'obj_old', tokenType: 'api_key' }), { mode: 0o644 });
    await objectify('schema', 'list');
    expect(seen.at(-1)!.headers.get('Authorization')).toBe('Bearer obj_old');

    expect((await objectify('login', '--api-key', 'obj_new')).out).toContain('API key saved');
    expect(readConfig()).toEqual({ baseUrl: API, credentials: { token: 'obj_new', tokenType: 'api_key', baseUrl: API } });
    if (process.platform !== 'win32') expect(statSync(configFile()).mode & 0o777).toBe(0o600);
    await objectify('schema', 'list');
    expect(seen.at(-1)!.headers.get('Authorization')).toBe('Bearer obj_new');
  });

  it.each([['--email', 'a@b.co'], ['--admin-key', 'x']])('explains that %s was taken out', async (...args) => {
    const { err, code } = await objectify('login', ...args);
    expect(err).toContain('sign in through the browser');
    expect(code).toBe(1);
  });
});

describe('a saved sign-in', () => {
  const tokens = (n: number) =>
    json({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600, scope: 'read write' });

  it('is renewed once, also when two commands run at the same time', async () => {
    vi.stubEnv('OBJECTIFY_API_KEY', '');
    signedIn();
    const used: string[] = [];
    answers({
      [DISCOVERY]: server(),
      'POST /oauth/token': async ({ text }: { text: string }) => {
        used.push(form(text).refresh_token);
        await new Promise((resolve) => setTimeout(resolve, 150));
        return tokens(2);
      },
    });
    vi.resetModules();
    const one = await import('../src/oauth.js');
    vi.resetModules();
    const two = await import('../src/oauth.js');
    expect(await Promise.all([one.savedToken(), two.savedToken(), one.savedToken()])).toEqual(Array(3).fill('access-2'));
    expect(used).toEqual(['refresh-1']);
    expect(readConfig().credentials).toMatchObject({ token: 'access-2', refreshToken: 'refresh-2' });
    expect(existsSync(`${configFile()}.lock`)).toBe(false);
  });

  it('is forgotten when the API has ended it, and kept when the API cannot be reached', async () => {
    vi.stubEnv('OBJECTIFY_API_KEY', '');
    signedIn();
    answers({ [DISCOVERY]: server(), 'POST /oauth/token': json({ error: 'server_error' }, 500) });
    expect((await objectify('schema', 'list')).code).toBe(1);
    expect(readConfig().credentials.refreshToken).toBe('refresh-1');

    answers({ 'POST /oauth/token': json({ error: 'invalid_grant' }, 400) });
    const { err, code } = await objectify('schema', 'list');
    expect(err).toContain('Your sign-in has ended. Run `objectify login` again.');
    expect(code).toBe(1);
    expect(readConfig().credentials).toBeUndefined();
  });

  it('is never sent to another API', async () => {
    vi.stubEnv('OBJECTIFY_API_KEY', '');
    signedIn({ baseUrl: 'https://other.example', expiresAt: Date.now() + 3_600_000 });
    const { err } = await objectify('schema', 'list');
    expect(err).toContain('You are not signed in');
    expect(seen).toEqual([]);
  });

  it('gives way to a key from the option, then from the environment', async () => {
    signedIn({ expiresAt: Date.now() + 3_600_000 });
    await objectify('--api-key', 'obj_option', 'schema', 'list');
    expect(seen.at(-1)!.headers.get('Authorization')).toBe('Bearer obj_option');
    await objectify('schema', 'list', '--api-key', 'obj_option');
    expect(seen.at(-1)!.headers.get('Authorization')).toBe('Bearer obj_option');
    await objectify('schema', 'list');
    expect(seen.at(-1)!.headers.get('Authorization')).toBe('Bearer obj_key');
  });

  it('is ended at the API by logout', async () => {
    signedIn();
    answers({ [DISCOVERY]: server(), 'POST /oauth/revoke': json({}) });
    const { out, code } = await objectify('logout');
    expect(out).toContain('Signed out.');
    expect(code).toBe(0);
    expect(form(seen.at(-1)!.text)).toEqual({
      client_id: 'objectify-cli',
      token: 'refresh-1',
      token_type_hint: 'refresh_token',
    });
    expect(readConfig().credentials).toBeUndefined();
  });

  it('is removed here even when logout cannot reach the API, and says so', async () => {
    signedIn();
    answers({ [DISCOVERY]: fail(503, 'UNAVAILABLE', 'down') });
    const { err, code } = await objectify('logout');
    expect(err).toContain('End the access of this tool in the dashboard too');
    expect(code).toBe(1);
    expect(readConfig().credentials).toBeUndefined();
  });

  it('explains a 403 that a full-access key would not have', async () => {
    vi.stubEnv('OBJECTIFY_API_KEY', '');
    signedIn({ expiresAt: Date.now() + 3_600_000 });
    answers({ 'GET /v1/request-logs': fail(403, 'FORBIDDEN', 'Owners only') });
    const { err, code } = await objectify('logs');
    expect(err).toContain('Owners only (FORBIDDEN, request req-1)');
    expect(err).toContain('Make a full-access key');
    expect(code).toBe(1);
  });
});
