import { z } from 'zod';
import type { AccountTypes } from './config';
import { PoolError } from './errors';

const MAX_ACCOUNTS_PER_REQUEST = 100;

const leaseRequestSchema = z.object({
  accounts: z.array(z.object({ type: z.string(), quantity: z.int().positive() })).min(1),
  idempotencyKey: z.string().min(1).optional(),
});

const inventorySchema = z.object({
  replacementId: z.string().min(1),
  accounts: z
    .array(
      z.object({
        id: z.string().min(1),
        type: z.string(),
        credentials: z.record(z.string(), z.string()),
      }),
    )
    .min(1),
});

export type LeaseRequest = z.infer<typeof leaseRequestSchema>;
export type Inventory = z.infer<typeof inventorySchema>;

export function parseLeaseRequest(body: unknown, accountTypes: AccountTypes): LeaseRequest {
  const request = parse(leaseRequestSchema, body);
  const types = request.accounts.map((item) => item.type);
  rejectUnknownTypes(types, accountTypes);
  rejectDuplicates(types, 'Account type');

  const total = request.accounts.reduce((sum, item) => sum + item.quantity, 0);
  if (total > MAX_ACCOUNTS_PER_REQUEST) {
    throw invalid(`Requested ${total} accounts, but the limit is ${MAX_ACCOUNTS_PER_REQUEST} per request`);
  }
  return request;
}

export function parseInventory(body: unknown, accountTypes: AccountTypes): Inventory {
  const inventory = parse(inventorySchema, body);
  rejectUnknownTypes(inventory.accounts.map((account) => account.type), accountTypes);
  rejectDuplicates(inventory.accounts.map((account) => account.id), 'Account ID');
  return inventory;
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw invalid(`${issue.path.join('.') || 'body'}: ${issue.message}`);
}

function rejectUnknownTypes(types: string[], accountTypes: AccountTypes): void {
  const unknown = types.find((type) => !accountTypes.has(type));
  if (unknown !== undefined) throw invalid(`Unknown account type "${unknown}"`);
}

function rejectDuplicates(values: string[], label: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) throw invalid(`${label} "${value}" appears more than once`);
    seen.add(value);
  }
}

function invalid(message: string): PoolError {
  return new PoolError(400, 'INVALID_REQUEST', message);
}
