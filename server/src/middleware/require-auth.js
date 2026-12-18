import { jwtVerify } from 'jose';
import { HttpError } from './errors.js';

const cookieName = 'oops_access';
const issuer = 'oops-api';
const audience = 'oops-app';

function readAccessCookie(request) {
  const prefix = `${cookieName}=`;
  const cookie = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return cookie?.slice(prefix.length);
}

export function createRequireAuth(jwtSecret) {
  const key = new TextEncoder().encode(jwtSecret ?? '');

  return async function requireAuth(request, _response, next) {
    const token = readAccessCookie(request);
    if (!token) return next(new HttpError(401, 'UNAUTHENTICATED', 'Authentication is required'));

    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: ['HS256'],
        issuer,
        audience,
      });
      if (typeof payload.sub !== 'string') {
        throw new Error('Token subject is missing');
      }
      request.auth = { userId: payload.sub };
      next();
    } catch {
      next(new HttpError(401, 'UNAUTHENTICATED', 'Authentication is required'));
    }
  };
}

export { audience, cookieName, issuer };
