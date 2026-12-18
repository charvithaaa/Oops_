import { asyncHandler } from '../middleware/errors.js';
import {
  applyHistoryTransition,
  getActivity,
  getHistory,
  listActivity,
} from '../services/history.js';

export const activityController = {
  list: asyncHandler(async (request, response) => {
    response.status(200).json(await listActivity(request.auth.userId, request.validatedQuery));
  }),

  get: asyncHandler(async (request, response) => {
    response.status(200).json({
      action: await getActivity(request.auth.userId, request.validatedParams.actionId),
    });
  }),
};

export const historyController = {
  get: asyncHandler(async (request, response) => {
    response.status(200).json(await getHistory(request.auth.userId));
  }),

  undo: asyncHandler(async (request, response) => {
    response.status(200).json(await applyHistoryTransition(request.auth.userId, 'undo'));
  }),

  redo: asyncHandler(async (request, response) => {
    response.status(200).json(await applyHistoryTransition(request.auth.userId, 'redo'));
  }),
};
