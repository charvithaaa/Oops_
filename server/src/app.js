import cors from 'cors';
import express from 'express';
import { authRouter } from './routes/auth.js';
import { activityRouter } from './routes/activity.js';
import { historyRouter } from './routes/history.js';
import { notesRouter } from './routes/notes.js';
import { workspacesRouter } from './routes/workspaces.js';
import { CommandRegistry } from './history-core/registry.js';
import { createWorkspaceHistoryRepository } from './services/workspace-history.js';
import { HttpError } from './middleware/errors.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';

export function createApp({
  clientOrigin = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  jwtSecret = process.env.JWT_SECRET,
  nodeEnv = process.env.NODE_ENV ?? 'development',
  workspaceCommandRegistry,
  workspaceHistoryRepository,
} = {}) {
  if (Boolean(workspaceCommandRegistry) !== Boolean(workspaceHistoryRepository)) {
    throw new TypeError('Inject both the workspace command registry and history repository');
  }
  const app = express();
  const commandRegistry = workspaceCommandRegistry ?? new CommandRegistry();
  const historyRepository =
    workspaceHistoryRepository ?? createWorkspaceHistoryRepository({ registry: commandRegistry });
  app.locals.workspaceCommandRegistry = commandRegistry;
  app.locals.workspaceHistoryRepository = historyRepository;

  app.disable('x-powered-by');
  app.use(cors({ origin: clientOrigin, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', (request, _response, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && request.get('Origin') !== clientOrigin) {
      return next(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed'));
    }
    next();
  });

  app.get('/api/health', (_request, response) => {
    response.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter({ jwtSecret, nodeEnv }));
  app.use('/api/notes', notesRouter({ jwtSecret }));
  app.use('/api/activity', activityRouter({ jwtSecret }));
  app.use('/api/history', historyRouter({ jwtSecret }));
  app.use('/api/workspaces', workspacesRouter({ jwtSecret, repository: historyRepository }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export default createApp();

