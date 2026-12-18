import { asyncHandler } from '../middleware/errors.js';

export function createWorkspaceController(repository) {
  return {
    list: asyncHandler(async (request, response) => {
      response.status(200).json({ workspaces: await repository.listWorkspaces(request.auth.userId) });
    }),

    create: asyncHandler(async (request, response) => {
      const workspace = await repository.createWorkspace(request.auth.userId, request.body);
      response.status(201).json({ workspace });
    }),

    get: asyncHandler(async (request, response) => {
      const workspace = await repository.getWorkspace(
        request.auth.userId,
        request.validatedParams.workspaceId,
      );
      response.status(200).json({ workspace });
    }),

    resources: asyncHandler(async (request, response) => {
      const resources = await repository.readWorkspaceResources(
        request.auth.userId,
        request.validatedParams.workspaceId,
      );
      response.status(200).json({ resources });
    }),

    history: asyncHandler(async (request, response) => {
      const events = await repository.readWorkspaceHistory(
        request.auth.userId,
        request.validatedParams.workspaceId,
        request.validatedQuery,
      );
      response.status(200).json({ events });
    }),

    historyState: asyncHandler(async (request, response) => {
      const state = await repository.readWorkspaceHistoryState(
        request.auth.userId,
        request.validatedParams.workspaceId,
      );
      response.status(200).json({ history: state });
    }),

    historyEvent: asyncHandler(async (request, response) => {
      const event = await repository.readWorkspaceHistoryEvent(
        request.auth.userId,
        request.validatedParams.workspaceId,
        request.validatedParams.eventId,
      );
      response.status(200).json(event);
    }),

    command: asyncHandler(async (request, response) => {
      const result = await repository.executeCommand(request.auth.userId, {
        ...request.body,
        workspaceId: request.validatedParams.workspaceId,
      });
      response.status(result.status).json(result.body);
    }),

    undo: asyncHandler(async (request, response) => {
      const result = await repository.undo(request.auth.userId, {
        ...request.body,
        workspaceId: request.validatedParams.workspaceId,
      });
      response.status(result.status).json(result.body);
    }),

    redo: asyncHandler(async (request, response) => {
      const result = await repository.redo(request.auth.userId, {
        ...request.body,
        workspaceId: request.validatedParams.workspaceId,
      });
      response.status(result.status).json(result.body);
    }),
  };
}
