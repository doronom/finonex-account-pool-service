export type ErrorCode =
  | 'INVALID_REQUEST'
  | 'INSUFFICIENT_ACCOUNTS'
  | 'EXCEEDS_INVENTORY'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'LEASE_NOT_FOUND'
  | 'LEASE_RELEASED'
  | 'LEASE_EXPIRED'
  | 'INVENTORY_REPLACED';

export class PoolError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}
