import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { User } from './models/user.js';

const origin = 'http://localhost:5173';
const jwtSecret = 'test-secret-with-more-than-thirty-two-characters';
const password = 'correct horse battery staple';
const user = {
  id: '507f1f77bcf86cd799439011',
  email: 'person@example.com',
  displayName: 'Person',
};

function originRequest(testRequest) {
  return testRequest.set('Origin', origin);
}

describe('authentication API', () => {
  let app;

  beforeEach(() => {
    app = createApp({ clientOrigin: origin, jwtSecret, nodeEnv: 'test' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers normalized accounts, stores only a password hash, and sets a protected cookie', async () => {
    const create = vi.spyOn(User, 'create').mockResolvedValue(user);
    const response = await originRequest(request(app).post('/api/auth/register')).send({
      email: '  PERSON@EXAMPLE.COM ',
      displayName: ' Person ',
      password,
    });

    expect(response.status).toBe(201);
    expect(response.body.user).toEqual(user);
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0]).toMatchObject({
      email: 'person@example.com',
      displayName: 'Person',
      passwordHash: expect.any(String),
    });
    expect(create.mock.calls[0][0].passwordHash).not.toBe(password);
    await expect(bcrypt.compare(password, create.mock.calls[0][0].passwordHash)).resolves.toBe(true);
    expect(response.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(response.headers['set-cookie'][0]).toContain('SameSite=Lax');
    expect(response.headers['set-cookie'][0]).toContain('Path=/api');
  });

  it('rejects duplicate email accounts without exposing database errors', async () => {
    vi.spyOn(User, 'create').mockRejectedValue({ code: 11000, keyPattern: { email: 1 } });
    const response = await originRequest(request(app).post('/api/auth/register')).send({
      email: 'person@example.com',
      displayName: 'Person',
      password,
    });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('rejects invalid and unknown registration fields', async () => {
    const create = vi.spyOn(User, 'create');
    const response = await originRequest(request(app).post('/api/auth/register')).send({
      email: 'person@example.com',
      displayName: 'Person',
      password,
      admin: true,
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(create).not.toHaveBeenCalled();
  });

  it('authenticates with normalized email and returns a short-lived access cookie', async () => {
    const passwordHash = await bcrypt.hash(password, 4);
    const select = vi.fn().mockResolvedValue({ ...user, passwordHash });
    vi.spyOn(User, 'findOne').mockReturnValue({ select });

    const response = await originRequest(request(app).post('/api/auth/login')).send({
      email: ' PERSON@EXAMPLE.COM ',
      password,
    });

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual(user);
    expect(response.headers['set-cookie'][0]).toContain('Max-Age=900');
    expect(User.findOne).toHaveBeenCalledWith({ email: user.email });
    expect(select).toHaveBeenCalledWith('+passwordHash');
  });

  it('does not disclose whether an account exists on failed login', async () => {
    const compare = vi.spyOn(bcrypt, 'compare').mockResolvedValue(false);
    vi.spyOn(User, 'findOne').mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });
    const response = await originRequest(request(app).post('/api/auth/login')).send({
      email: 'person@example.com',
      password,
    });

    expect(response.status).toBe(401);
    expect(response.body.error).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
    expect(compare).toHaveBeenCalledWith(password, expect.stringMatching(/^\$2[ab]\$12\$/));
  });

  it('requires a valid session for the current-user endpoint and omits credentials', async () => {
    const noSession = await request(app).get('/api/auth/me');
    expect(noSession.status).toBe(401);

    vi.spyOn(User, 'create').mockResolvedValue(user);
    const registered = await originRequest(request(app).post('/api/auth/register')).send({
      email: 'person@example.com',
      displayName: 'Person',
      password,
    });
    const cookie = registered.headers['set-cookie'][0].split(';')[0];
    vi.spyOn(User, 'findById').mockReturnValue({
      select: vi.fn().mockResolvedValue(user),
    });

    const response = await request(app).get('/api/auth/me').set('Cookie', cookie);

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual(user);
    expect(response.body.user.passwordHash).toBeUndefined();
  });

  it('requires the configured origin for mutations and clears the session cookie on logout', async () => {
    const blocked = await request(app).post('/api/auth/logout');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const response = await originRequest(request(app).post('/api/auth/logout'));
    expect(response.status).toBe(204);
    expect(response.headers['set-cookie'][0]).toContain('Expires=Thu, 01 Jan 1970');
    expect(response.headers['set-cookie'][0]).toContain('Path=/api');
    expect(response.headers['set-cookie'][0]).toContain('HttpOnly');
  });
});
