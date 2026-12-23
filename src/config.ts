import { chmodSync } from 'node:fs';
import Conf from 'conf';

export interface Credentials {
  token: string;
  tokenType: 'api_key' | 'oauth';
  /** The API this belongs to. It is never sent to another one. */
  baseUrl: string;
  /** Only after signing in through the browser. */
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
}

interface Config {
  baseUrl: string;
  credentials?: Credentials;
  /** How version 0.1.0 kept a key. */
  token?: string;
  tokenType?: string;
  activeTenant?: string;
}

const config = new Conf<Config>({
  projectName: 'objectify',
  // Another folder is another sign-in: one per project, or one for a script.
  cwd: process.env.OBJECTIFY_CONFIG_DIR || undefined,
  defaults: { baseUrl: 'https://api.objectify.cloud' },
  // Only the person who signed in may read the file.
  configFileMode: 0o600,
});

/** The file that keeps the settings and the sign-in. */
export function configPath(): string {
  return config.path;
}

export function getBaseUrl(): string {
  return (process.env.OBJECTIFY_API_URL || config.get('baseUrl')).replace(/\/+$/, '');
}

export function setBaseUrl(url: string): void {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new Error(`"${url}" is not a web address.`);
  config.set('baseUrl', url);
}

let keyOption: string | undefined;

/** The key given with --api-key, for this command only. */
export function setKeyOption(key: string | undefined): void {
  keyOption = key;
}

/** A key for this command that is not saved: the option wins over the environment variable. */
export function getGivenKey(): { token: string; from: string } | undefined {
  if (keyOption) return { token: keyOption, from: '--api-key' };
  if (process.env.OBJECTIFY_API_KEY) return { token: process.env.OBJECTIFY_API_KEY, from: 'OBJECTIFY_API_KEY' };
  return undefined;
}

export function getCredentials(): Credentials | undefined {
  const saved = config.get('credentials');
  if (saved) return saved.baseUrl === getBaseUrl() ? saved : undefined;
  // Version 0.1.0 also saved owner and admin sign-ins, which never worked with a project.
  const token = config.get('token');
  return token && config.get('tokenType') === 'api_key'
    ? { token, tokenType: 'api_key', baseUrl: getBaseUrl() }
    : undefined;
}

export function saveCredentials(credentials: Credentials): void {
  clearCredentials();
  config.set('credentials', credentials);
  // Files made by version 0.1.0 could be read by others.
  if (config.path) chmodSync(config.path, 0o600);
}

export function clearCredentials(): void {
  for (const key of ['credentials', 'token', 'tokenType', 'activeTenant'] as const) config.delete(key);
}
