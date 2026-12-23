/** Signing in through the browser: OAuth 2.1 with PKCE, and a page on this computer that receives the answer. */
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, openSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { clearCredentials, configPath, getCredentials, saveCredentials, type Credentials } from './config.js';

const CLIENT_ID = 'objectify-cli';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
/** Get a new token this long before the old one ends. */
const EARLY_MS = 60_000;
/** A lock this old was left behind by a command that was stopped. */
const LOCK_LEFT_MS = 90_000;

interface Server {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
}

class SignInError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function discover(baseUrl: string): Promise<Server> {
  const response = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      `${baseUrl} does not offer signing in through the browser. Use an API key: objectify login --api-key`,
    );
  }
  const server = (await response.json()) as Server;
  // The code and the tokens may only go to the API that was asked for.
  const { origin } = new URL(baseUrl);
  const own = [server.issuer, server.token_endpoint, server.revocation_endpoint];
  if (!own.every((url) => URL.canParse(url) && new URL(url).origin === origin)) {
    throw new Error(`${baseUrl} sends sign-ins to another address (${server.issuer}), so nothing was sent.`);
  }
  if (!/^https?:\/\//.test(server.authorization_endpoint)) throw new Error('The sign-in page is not a web address.');
  return server;
}

async function post<T>(url: string, fields: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }),
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new SignInError(code, typeof body.error_description === 'string' ? body.error_description : code);
  }
  return body as T;
}

interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

const toCredentials = (baseUrl: string, tokens: Tokens): Credentials => ({
  token: tokens.access_token,
  tokenType: 'oauth',
  baseUrl,
  refreshToken: tokens.refresh_token,
  expiresAt: tokens.expires_in === undefined ? undefined : Date.now() + tokens.expires_in * 1000,
  scope: tokens.scope,
});

const page = (text: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Objectify</title><p>${text}</p></html>`;

/** Opens a page on this computer, sends the browser to `visit(redirect)`, and waits for it to come back with a code. */
async function receiveCode(issuer: string, state: string, visit: (redirectUri: string) => void) {
  const server = createServer();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      let redirectUri = '';
      timer = setTimeout(
        () => reject(new Error('Nobody finished the sign-in within 5 minutes. Run `objectify login` again.')),
        SIGN_IN_TIMEOUT_MS,
      );
      server.on('error', reject);
      server.on('request', (request, response) => {
        const { pathname, searchParams } = new URL(request.url ?? '/', 'http://127.0.0.1');
        const answer = (status: number, text: string, then?: () => void) =>
          response
            .writeHead(status, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy': "default-src 'none'",
              Connection: 'close',
            })
            .end(page(text), then);
        const code = searchParams.get('code');
        const from = searchParams.get('iss') ?? issuer;
        // Any page in the browser can call this address: only the answer to our own question counts.
        if (
          request.method !== 'GET' ||
          pathname !== '/callback' ||
          searchParams.get('state') !== state ||
          from !== issuer
        ) {
          answer(400, 'This is not the sign-in that the command line tool is waiting for.');
        } else if (code) {
          answer(200, 'You are signed in. You can close this page and go back to the terminal.', () =>
            resolve({ code, redirectUri }),
          );
        } else {
          const refused = searchParams.get('error') === 'access_denied';
          answer(200, 'You are not signed in. You can close this page and go back to the terminal.', () =>
            reject(
              new Error(
                refused
                  ? 'The sign-in was refused in the browser.'
                  : searchParams.get('error_description') || 'The sign-in did not work. Run `objectify login` again.',
              ),
            ),
          );
        }
      });
      server.listen(0, '127.0.0.1', () => {
        redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
        visit(redirectUri);
      });
    });
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

export async function signIn(baseUrl: string, scope: string, open: (url: string) => void): Promise<Credentials> {
  const server = await discover(baseUrl);
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const { code, redirectUri } = await receiveCode(server.issuer, state, (redirect_uri) => {
    const url = new URL(server.authorization_endpoint);
    const question = {
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri,
      scope,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    };
    for (const [name, value] of Object.entries(question)) url.searchParams.set(name, value);
    open(url.href);
  });
  const tokens = await post<Tokens>(server.token_endpoint, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
  return toCredentials(baseUrl, tokens);
}

/** Ends the access that was given in the browser. */
export async function revoke(credentials: Credentials): Promise<void> {
  const server = await discover(credentials.baseUrl);
  await post(
    server.revocation_endpoint,
    credentials.refreshToken
      ? { token: credentials.refreshToken, token_type_hint: 'refresh_token' }
      : { token: credentials.token, token_type_hint: 'access_token' },
  );
}

/** One command at a time: a refresh token that is used twice ends the sign-in. */
async function alone<T>(work: () => Promise<T>): Promise<T> {
  const lock = `${configPath()}.lock`;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx', 0o600));
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const since = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
      if (since !== undefined && Date.now() - since > LOCK_LEFT_MS) rmSync(lock, { force: true });
      else await sleep(100);
    }
  }
  try {
    return await work();
  } finally {
    rmSync(lock, { force: true });
  }
}

const isFresh = ({ expiresAt }: Credentials) => expiresAt === undefined || expiresAt - EARLY_MS > Date.now();

/** The saved token, replaced first when it is about to end. */
export async function savedToken(): Promise<string | undefined> {
  const saved = getCredentials();
  if (!saved || isFresh(saved) || !saved.refreshToken) return saved?.token;
  return alone(async () => {
    // Another command may have been here first.
    const current = getCredentials();
    if (!current || isFresh(current) || !current.refreshToken) return current?.token;
    try {
      const server = await discover(current.baseUrl);
      const tokens = await post<Tokens>(server.token_endpoint, {
        grant_type: 'refresh_token',
        refresh_token: current.refreshToken,
      });
      saveCredentials({ scope: current.scope, ...toCredentials(current.baseUrl, tokens) });
      return tokens.access_token;
    } catch (err) {
      if (!(err instanceof SignInError) || err.code !== 'invalid_grant') throw err;
      clearCredentials();
      throw new Error('Your sign-in has ended. Run `objectify login` again.');
    }
  });
}
