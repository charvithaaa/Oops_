import { z } from 'zod';

const noteId = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid note ID');

export const noteParamsSchema = z.object({ noteId }).strict();

export const createNoteSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    content: z.string().max(50000).default(''),
  })
  .strict();

export const updateNoteSchema = z
  .object({
    version: z.number().int().min(0),
    title: z.string().trim().min(1).max(160).optional(),
    content: z.string().max(50000).optional(),
  })
  .strict()
  .refine((value) => value.title !== undefined || value.content !== undefined, {
    message: 'At least one note field must be provided',
  });

export const notesQuerySchema = z
  .object({
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    includeDeleted: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .strict();
