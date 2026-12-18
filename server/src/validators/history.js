import { z } from 'zod';

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid ID');
const sequenceCursor = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .refine(Number.isSafeInteger, 'Cursor is out of range')
  .optional();
const pageLimit = z.coerce.number().int().min(1).max(100).default(20);

export const activityParamsSchema = z.object({ actionId: objectId }).strict();
export const activityQuerySchema = z
  .object({
    cursor: sequenceCursor,
    limit: pageLimit,
    noteId: objectId.optional(),
    kind: z.enum(['create', 'update', 'delete', 'restore', 'undo', 'redo']).optional(),
  })
  .strict();

export const versionsParamsSchema = z.object({ noteId: objectId }).strict();
export const versionsQuerySchema = z
  .object({
    cursor: sequenceCursor,
    limit: pageLimit,
  })
  .strict();
