import { Router } from 'express';
import { historyController } from '../controllers/history.js';
import { createRequireAuth } from '../middleware/require-auth.js';

export function historyRouter({ jwtSecret }) {
  const router = Router();
  router.use(createRequireAuth(jwtSecret));
  router.get('/', historyController.get);
  router.post('/undo', historyController.undo);
  router.post('/redo', historyController.redo);
  return router;
}
