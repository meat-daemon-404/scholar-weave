import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from './schema';
import { generateUlid } from '../lib/ulid';

export type AppDatabase = DrizzleD1Database<typeof schema>;

export function createDb(d1: D1Database): AppDatabase {
  return drizzle(d1, { schema });
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function scopedActiveWhere<
  T extends { userId: Parameters<typeof eq>[0]; deletedAt: Parameters<typeof isNull>[0] },
>(table: T, userId: string, ...extra: Array<SQL | undefined>): SQL {
  const filters = extra.filter((x): x is SQL => x !== undefined);
  return and(eq(table.userId, userId), isNull(table.deletedAt), ...filters)!;
}

export interface AuditEntryInput {
  userId: string;
  entity: string;
  entityId: string;
  op: 'create' | 'update' | 'delete' | 'restore';
  before?: unknown;
  after?: unknown;
  actor: 'user' | 'system' | 'agent';
}

export async function recordAuditLog(db: AppDatabase, input: AuditEntryInput): Promise<void> {
  const timestamp = nowIso();
  await db.insert(schema.auditLog).values({
    id: generateUlid(),
    userId: input.userId,
    entity: input.entity,
    entityId: input.entityId,
    op: input.op,
    beforeJson: input.before !== undefined ? JSON.stringify(input.before) : null,
    afterJson: input.after !== undefined ? JSON.stringify(input.after) : null,
    actor: input.actor,
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
  });
}
