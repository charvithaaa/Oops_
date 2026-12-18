import { z } from 'zod';
import {
  historyCommandRequestSchemaV1,
  historyTransitionRequestSchemaV1,
} from '../contracts/history.js';

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'Invalid workspace ID');
const domain = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/);

export const workspaceParamsSchema = z.object({ workspaceId: objectId }).strict();
export const workspaceEventParamsSchema = z
  .object({ workspaceId: objectId, eventId: objectId })
  .strict();

export const createWorkspaceSchema = z
  .object({
    domain,
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export const workspaceCommandBodySchema = historyCommandRequestSchemaV1
  .omit({ workspaceId: true })
  .strict();

export const workspaceTransitionBodySchema = historyTransitionRequestSchemaV1
  .omit({ workspaceId: true })
  .strict();

export const workspaceHistoryQuerySchema = z
  .object({
    beforeSequence: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
