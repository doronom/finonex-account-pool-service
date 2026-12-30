import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Lease } from '../src/poolService';

const REQUEST_TIMEOUT_MS = 10_000;

export type AccountRequest = Record<string, number>;

export class LeaseLostError extends Error {}

export class PoolClient {
  constructor(private readonly baseUrl: string) {}

  async acquire(request: AccountRequest, timeoutMs = 60_000, retryEveryMs = 1_000): Promise<Lease> {
    const accounts = Object.entries(request).map(([type, quantity]) => ({ type, quantity }));
    const body = JSON.stringify({ accounts, idempotencyKey: randomUUID() });
    const deadline = Date.now() + timeoutMs;

    for (let timeLeft = timeoutMs; timeLeft > 0; timeLeft = deadline - Date.now()) {
      const requestTimeout = Math.min(timeLeft, REQUEST_TIMEOUT_MS);
      const response = await this.send('POST', '/leases', body, requestTimeout).catch(() => undefined);
      if (response?.ok) return (await response.json()) as Lease;
      if (response && response.status !== 409) throw await toError(response);
      await sleep(Math.max(0, Math.min(retryEveryMs, deadline - Date.now())));
    }
    throw new Error(`No accounts were available within ${timeoutMs} ms`);
  }

  async renew(leaseId: string): Promise<void> {
    const response = await this.send('POST', `/leases/${leaseId}/renew`);
    if (!response.ok) throw await toError(response);
  }

  async release(leaseId: string): Promise<void> {
    const response = await this.send('DELETE', `/leases/${leaseId}`);
    if (!response.ok) throw await toError(response);
  }

  private send(
    method: string,
    path: string,
    body?: string,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    return fetch(this.baseUrl + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
}

async function toError(response: Response): Promise<Error> {
  const message = `Account pool answered ${response.status}: ${await response.text()}`;
  return [404, 410].includes(response.status) ? new LeaseLostError(message) : new Error(message);
}
