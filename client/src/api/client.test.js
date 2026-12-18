import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest } from './client.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('apiRequest', () => {
  it('sends JSON bodies with cookie credentials and returns JSON', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ user: { id: 'user-1' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      apiRequest('/auth/login', { method: 'POST', body: { email: 'note@example.com' } }),
    ).resolves.toEqual({ user: { id: 'user-1' } });

    expect(fetch).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'note@example.com' }),
    });
  });

  it('returns null for bodyless responses and keeps structured API errors', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'STALE_NOTE_VERSION', message: 'Reload this note' } }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    await expect(apiRequest('/auth/logout', { method: 'POST' })).resolves.toBeNull();
    await expect(apiRequest('/notes/note-1')).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'STALE_NOTE_VERSION',
      message: 'Reload this note',
    });
  });
});
