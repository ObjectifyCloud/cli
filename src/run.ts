import { getBaseUrl, getCredentials, getGivenKey } from './config.js';
import { ApiError } from './sdk/http.js';
import { printError } from './utils/output.js';

/** What went wrong and, where it is known, what to do about it. */
export function explain(err: unknown): string {
  if (!(err instanceof ApiError)) {
    if (err instanceof TypeError && err.message === 'fetch failed') return `Could not reach ${getBaseUrl()}.`;
    if (err instanceof Error && err.name === 'TimeoutError') return `${getBaseUrl()} took too long to answer.`;
    return err instanceof Error ? err.message : String(err);
  }
  const lines = [`${err.message} (${err.code}${err.requestId ? `, request ${err.requestId}` : ''})`];
  const given = getGivenKey();
  const signedIn = !given && getCredentials()?.tokenType === 'oauth';
  if (err.status === 401) {
    if (signedIn) lines.push('Your sign-in may have been ended in the dashboard. Run `objectify login` again.');
    else lines.push(`Check the API key${given ? ` in ${given.from}` : ''}.`);
  } else if (err.status === 403) {
    lines.push(
      signedIn
        ? 'A sign-in through the browser cannot do everything. Make a full-access key on the Keys page of the dashboard and give it with OBJECTIFY_API_KEY.'
        : 'The API key may not have the access this needs. Its scopes are on the Keys page of the dashboard.',
    );
  }
  return lines.join('\n  ');
}

/** Wraps the work of a command: a failure is explained and the command exits with 1. */
export function run<A extends unknown[]>(work: (...args: A) => unknown) {
  return async (...args: A): Promise<void> => {
    try {
      await work(...args);
    } catch (err) {
      printError(explain(err));
    }
  };
}
