import { asyncHandler } from '../middleware/errors.js';
import { cookieName } from '../middleware/require-auth.js';
import { findPublicUser, loginUser, registerUser } from '../services/auth.js';

const cookieLifetimeMs = 15 * 60 * 1000;

function setAccessCookie(response, token, nodeEnv) {
  response.cookie(cookieName, token, {
    httpOnly: true,
    secure: nodeEnv === 'production',
    sameSite: 'lax',
    path: '/api',
    maxAge: cookieLifetimeMs,
  });
}

function clearAccessCookie(response, nodeEnv) {
  response.clearCookie(cookieName, {
    httpOnly: true,
    secure: nodeEnv === 'production',
    sameSite: 'lax',
    path: '/api',
  });
}

export function createAuthController({ jwtSecret, nodeEnv }) {
  return {
    register: asyncHandler(async (request, response) => {
      const result = await registerUser(request.body, jwtSecret);
      setAccessCookie(response, result.token, nodeEnv);
      response.status(201).json({ user: result.user });
    }),

    login: asyncHandler(async (request, response) => {
      const result = await loginUser(request.body, jwtSecret);
      setAccessCookie(response, result.token, nodeEnv);
      response.status(200).json({ user: result.user });
    }),

    logout: (_request, response) => {
      clearAccessCookie(response, nodeEnv);
      response.status(204).end();
    },

    me: asyncHandler(async (request, response) => {
      response.status(200).json({ user: await findPublicUser(request.auth.userId) });
    }),
  };
}
