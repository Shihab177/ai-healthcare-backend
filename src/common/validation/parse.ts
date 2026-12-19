import type { z } from 'zod';

/**
 * Validate untrusted input at the API boundary. A ZodError thrown here is
 * turned into a 400 response by the global error handler.
 */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  return schema.parse(input);
}
