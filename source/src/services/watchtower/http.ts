import { AdapterError } from './types';

const DEFAULT_TIMEOUT = 15000;

/** fetch with a hard timeout and typed errors, so one slow source cannot hang a run. */
export async function fetchJson<T>(
  url: string,
  options: { signal?: AbortSignal; timeoutMs?: number; init?: RequestInit } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort);
  try {
    const response = await fetch(url, {
      ...options.init,
      signal: controller.signal,
      headers: { accept: 'application/json', ...(options.init?.headers ?? {}) },
    });
    if (response.status === 429) throw new AdapterError('rate limited by the source', 'rate-limited', true);
    if (response.status === 401 || response.status === 403) throw new AdapterError('source refused the request', 'forbidden', false);
    if (!response.ok) throw new AdapterError(`source answered ${response.status}`, 'unavailable', response.status >= 500);
    // Some sources answer with an HTML bot-check page instead of JSON. That is a
    // refusal, not a crash: read the body once and report it as a typed error.
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new AdapterError('source answered with a non-JSON page (bot check or maintenance)', 'shape', true);
    }
  } catch (err) {
    if (err instanceof AdapterError) throw err;
    if ((err as Error)?.name === 'AbortError') throw new AdapterError('source timed out', 'timeout', true);
    throw new AdapterError(String((err as Error)?.message ?? err), 'unavailable', true);
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

export function backoffDelay(attempt: number, baseMs = 1000): number {
  const raw = baseMs * Math.pow(2, Math.max(0, attempt - 1));
  return Math.min(raw, 30000) + Math.floor(Math.random() * 250);
}
