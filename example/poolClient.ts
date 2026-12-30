import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Lease } from '../src/poolService';

export type AccountRequest = Record<string, number>;

export class LeaseLostError extends Error {}

export class PoolClient {
  constructor(
    private readonly baseUrl: string,
    private readonly requestTimeoutMs = 10_000,
  ) {}

  async acquire(request: AccountRequest, timeoutMs = 60_000, retryEveryMs = 1_000): Promise<Lease> {
    const accounts = Object.entries(request).map(([type, quantity]) => ({ type, quantity }));
    const body = JSON.stringify({ accounts, idempotencyKey: randomUUID() });
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const response = await this.send('POST', '/leases', body).catch(() => undefined);
      if (response?.ok) {
        const lease = await response.json().catch(() => undefined);
        if (lease) return lease as Lease;
      } else if (response && response.status !== 409) {
        throw await toError(response);
      }
      const timeLeft = deadline - Date.now();
      if (timeLeft <= 0) throw new Error(`No accounts were available within ${timeoutMs} ms`);
      await sleep(Math.min(retryEveryMs, timeLeft));
    }
  }

  async renew(leaseId: string): Promise<void> {
    const response = await this.send('POST', `/leases/${leaseId}/renew`);
    if (!response.ok) throw await toError(response);
  }

  async release(leaseId: string): Promise<void> {
    const response = await this.send('DELETE', `/leases/${leaseId}`);
    if (!response.ok) throw await toError(response);
  }

  private send(method: string, path: string, body?: string): Promise<Response> {
    return fetch(this.baseUrl + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });
  }
}

async function toError(response: Response): Promise<Error> {
  const message = `Account pool answered ${response.status}: ${await response.text()}`;
  return [404, 410].includes(response.status) ? new LeaseLostError(message) : new Error(message);
}
