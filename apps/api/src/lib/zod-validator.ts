import { zValidator } from '@hono/zod-validator';
import type { ZodType } from 'zod';
import { jsonError } from './errors';

export function validateJson<T extends ZodType>(schema: T) {
  return zValidator('json', schema, (result, c) => {
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      const message = firstIssue?.message ?? '请求参数不合法';
      return jsonError(c, 400, 'VALIDATION_ERROR', message);
    }
    return undefined;
  });
}
