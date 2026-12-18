import { Router } from 'express';
import { activityController } from '../controllers/history.js';
import { createRequireAuth } from '../middleware/require-auth.js';
import { validateParams, validateQuery } from '../middleware/validate.js';
import { activityParamsSchema, activityQuerySchema } from '../validators/history.js';

export function activityRouter({ jwtSecret }) {
  const router = Router();
  router.use(createRequireAuth(jwtSecret));
  router.get('/', validateQuery(activityQuerySchema), activityController.list);
  router.get('/:actionId', validateParams(activityParamsSchema), activityController.get);
  return router;
}
