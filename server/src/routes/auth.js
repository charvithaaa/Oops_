import { Router } from 'express';
import { createAuthController } from '../controllers/auth.js';
import { createRequireAuth } from '../middleware/require-auth.js';
import { validateBody } from '../middleware/validate.js';
import { loginSchema, registerSchema } from '../validators/auth.js';

export function authRouter(options) {
  const router = Router();
  const controller = createAuthController(options);

  router.post('/register', validateBody(registerSchema), controller.register);
  router.post('/login', validateBody(loginSchema), controller.login);
  router.post('/logout', controller.logout);
  router.get('/me', createRequireAuth(options.jwtSecret), controller.me);

  return router;
}
