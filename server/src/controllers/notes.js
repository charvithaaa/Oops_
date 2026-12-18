import { asyncHandler } from '../middleware/errors.js';
import {
  createNote,
  deleteNote,
  getNote,
  listNotes,
  restoreNote,
  updateNote,
} from '../services/notes.js';
import { listNoteVersions } from '../services/history.js';

export const notesController = {
  list: asyncHandler(async (request, response) => {
    response.status(200).json(await listNotes(request.auth.userId, request.validatedQuery));
  }),

  create: asyncHandler(async (request, response) => {
    response.status(201).json({ note: await createNote(request.auth.userId, request.body) });
  }),

  get: asyncHandler(async (request, response) => {
    response.status(200).json({
      note: await getNote(request.auth.userId, request.validatedParams.noteId),
    });
  }),

  update: asyncHandler(async (request, response) => {
    response.status(200).json({
      note: await updateNote(
        request.auth.userId,
        request.validatedParams.noteId,
        request.body,
      ),
    });
  }),

  delete: asyncHandler(async (request, response) => {
    response.status(200).json({
      note: await deleteNote(request.auth.userId, request.validatedParams.noteId),
    });
  }),

  restore: asyncHandler(async (request, response) => {
    response.status(200).json({
      note: await restoreNote(request.auth.userId, request.validatedParams.noteId),
    });
  }),

  versions: asyncHandler(async (request, response) => {
    response.status(200).json(
      await listNoteVersions(
        request.auth.userId,
        request.validatedParams.noteId,
        request.validatedQuery,
      ),
    );
  }),
};
