import { Router } from 'express';
import { notesController } from '../controllers/notes.js';
import { createRequireAuth } from '../middleware/require-auth.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { createNoteSchema, noteParamsSchema, notesQuerySchema, updateNoteSchema } from '../validators/notes.js';
import { versionsQuerySchema } from '../validators/history.js';

export function notesRouter({ jwtSecret }) {
  const router = Router();
  router.use(createRequireAuth(jwtSecret));
  router.get('/', validateQuery(notesQuerySchema), notesController.list);
  router.post('/', validateBody(createNoteSchema), notesController.create);
  router.get(
    '/:noteId/versions',
    validateParams(noteParamsSchema),
    validateQuery(versionsQuerySchema),
    notesController.versions,
  );
  router.get('/:noteId', validateParams(noteParamsSchema), notesController.get);
  router.patch(
    '/:noteId',
    validateParams(noteParamsSchema),
    validateBody(updateNoteSchema),
    notesController.update,
  );
  router.delete('/:noteId', validateParams(noteParamsSchema), notesController.delete);
  router.post('/:noteId/restore', validateParams(noteParamsSchema), notesController.restore);
  return router;
}
