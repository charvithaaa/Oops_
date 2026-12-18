import { describe, expect, it } from 'vitest';
import { getEnvironment } from './env.js';

describe('environment configuration', () => {
  it('applies defaults when required settings are provided', () => {
    expect(
      getEnvironment({
        MONGODB_URI: 'mongodb://localhost/oops',
        JWT_SECRET: 'a-valid-secret-that-is-at-least-32-chars',
        CLIENT_ORIGIN: 'http://localhost:5173',
      }),
    ).toMatchObject({ NODE_ENV: 'development', PORT: 4000 });
  });

  it('rejects invalid required settings', () => {
    expect(() => getEnvironment({ MONGODB_URI: '', JWT_SECRET: 'short' })).toThrow();
  });
});
