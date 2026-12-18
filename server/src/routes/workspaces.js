import { Router } from 'express';
import { createWorkspaceController } from '../controllers/workspaces.js';
import { createRequireAuth } from '../middleware/require-auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  createWorkspaceSchema,
  workspaceCommandBodySchema,
  workspaceEventParamsSchema,
  workspaceHistoryQuerySchema,
  workspaceParamsSchema,
  workspaceTransitionBodySchema,
} from '../validators/workspaces.js';

export function workspacesRouter({ jwtSecret, repository }) {
  if (!repository) throw new TypeError('Workspace routes require a history repository');
  const router = Router();
  const controller = createWorkspaceController(repository);
  router.use(createRequireAuth(jwtSecret));

  router.get('/', controller.list);
  router.post('/', validateBody(createWorkspaceSchema), controller.create);
  router.get(
    '/:workspaceId',
    validateParams(workspaceParamsSchema),
    controller.get,
  );
  router.get(
    '/:workspaceId/resources',
    validateParams(workspaceParamsSchema),
    controller.resources,
  );
  router.get(
    '/:workspaceId/history',
    validateParams(workspaceParamsSchema),
    validateQuery(workspaceHistoryQuerySchema),
    controller.history,
  );
  router.get(
    '/:workspaceId/history/state',
    validateParams(workspaceParamsSchema),
    controller.historyState,
  );
  router.get(
    '/:workspaceId/history/:eventId',
    validateParams(workspaceEventParamsSchema),
    controller.historyEvent,
  );
  router.post(
    '/:workspaceId/commands',
    validateParams(workspaceParamsSchema),
    validateBody(workspaceCommandBodySchema),
    controller.command,
  );
  router.post(
    '/:workspaceId/undo',
    validateParams(workspaceParamsSchema),
    validateBody(workspaceTransitionBodySchema),
    controller.undo,
  );
  router.post(
    '/:workspaceId/redo',
    validateParams(workspaceParamsSchema),
    validateBody(workspaceTransitionBodySchema),
    controller.redo,
  );
  return router;
}
