import { readFileSync } from 'node:fs';
import { z } from 'zod';

const configSchema = z.object({
  accountTypes: z
    .record(z.string().min(1), z.object({ mode: z.enum(['exclusive', 'shared']) }))
    .refine((types) => Object.keys(types).length > 0, 'at least one account type is required'),
});

export type Mode = 'exclusive' | 'shared';

export type AccountTypes = Map<string, Mode>;

export function parseConfig(input: unknown): AccountTypes {
  const result = configSchema.safeParse(input);
  if (!result.success) {
    throw new Error(`Invalid pool configuration:\n${z.prettifyError(result.error)}`);
  }
  return new Map(Object.entries(result.data.accountTypes).map(([name, { mode }]) => [name, mode]));
}

export function loadConfig(path: string): AccountTypes {
  return parseConfig(JSON.parse(readFileSync(path, 'utf8')));
}
