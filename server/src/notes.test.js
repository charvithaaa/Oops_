import mongoose from 'mongoose';
import request from 'supertest';
import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { audience, issuer } from './middleware/require-auth.js';
import { Action } from './models/action.js';
import { Note } from './models/note.js';
import { User } from './models/user.js';

const origin = 'http://localhost:5173';
const jwtSecret = 'test-secret-with-more-than-thirty-two-characters';
const userId = '507f1f77bcf86cd799439011';
const noteId = '507f1f77bcf86cd799439012';
const noteId2 = '507f1f77bcf86cd799439013';
const key = new TextEncoder().encode(jwtSecret);

async function authCookie() {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(key);
  return `oops_access=${token}`;
}

function fakeNote(id = noteId, version = 0, overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId(id),
    userId: new mongoose.Types.ObjectId(userId),
    title: 'A note',
    content: 'Note content',
    deletedAt: null,
    createdAt: new Date('2026-01-01T10:00:00.000Z'),
    updatedAt: new Date('2026-01-02T10:00:00.000Z'),
    __v: version,
    ...overrides,
  };
}

function findQuery(records) {
  return {
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(records),
  };
}

function noteQuery(note) {
  const query = {
    session: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(note),
    then(resolve, reject) {
      return Promise.resolve(note).then(resolve, reject);
    },
  };
  return query;
}

describe('notes API', () => {
  let app;
  let cookie;

  beforeEach(async () => {
    app = createApp({ clientOrigin: origin, jwtSecret, nodeEnv: 'test' });
    cookie = await authCookie();
    const session = {
      withTransaction: vi.fn(async (callback) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    };
    vi.spyOn(mongoose, 'startSession').mockResolvedValue(session);
    vi.spyOn(User, 'findOneAndUpdate').mockResolvedValue({ historySequence: 1 });
    vi.spyOn(Action, 'create').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requires authentication and validates note IDs before querying', async () => {
    const unauthenticated = await request(app).get(`/api/notes/${noteId}`);
    expect(unauthenticated.status).toBe(401);

    const findOne = vi.spyOn(Note, 'findOne');
    const invalidId = await request(app).get('/api/notes/not-an-object-id').set('Cookie', cookie);
    expect(invalidId.status).toBe(400);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('lists only the owner’s active notes and provides a stable cursor', async () => {
    const first = fakeNote();
    const second = fakeNote(noteId2, 0, {
      updatedAt: new Date('2026-01-01T10:00:00.000Z'),
    });
    const find = vi.spyOn(Note, 'find');
    find.mockReturnValueOnce(findQuery([first, second]));

    const pageOne = await request(app).get('/api/notes?limit=1').set('Cookie', cookie);

    expect(pageOne.status).toBe(200);
    expect(pageOne.body.notes).toHaveLength(1);
    expect(pageOne.body.notes[0]).toMatchObject({ id: noteId, version: 0 });
    expect(pageOne.body.nextCursor).toBeTruthy();
    expect(find).toHaveBeenNthCalledWith(1, { userId, deletedAt: null });

    find.mockReturnValueOnce(findQuery([second]));
    const pageTwo = await request(app)
      .get(`/api/notes?limit=1&cursor=${encodeURIComponent(pageOne.body.nextCursor)}`)
      .set('Cookie', cookie);

    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.notes[0].id).toBe(noteId2);
    const nextFilter = find.mock.calls[1][0];
    expect(nextFilter.userId).toBe(userId);
    expect(nextFilter.$or).toHaveLength(2);
    expect(nextFilter.$or[0].updatedAt.$lt).toEqual(first.updatedAt);
    expect(nextFilter.$or[1]._id.$lt).toEqual(first._id);
  });

  it('allows deleted-note listing only when explicitly requested and rejects unknown query fields', async () => {
    const find = vi.spyOn(Note, 'find').mockReturnValue(findQuery([]));
    const included = await request(app)
      .get('/api/notes?includeDeleted=true')
      .set('Cookie', cookie);
    expect(included.status).toBe(200);
    expect(find).toHaveBeenCalledWith({ userId });

    const invalid = await request(app).get('/api/notes?unexpected=true').set('Cookie', cookie);
    expect(invalid.status).toBe(400);
  });

  it('creates notes for the authenticated owner and rejects attempts to set ownership', async () => {
    const note = fakeNote();
    const savedNotes = [];
    const save = vi.spyOn(Note.prototype, 'save').mockImplementation(function () {
      savedNotes.push(this);
      this._id = note._id;
      this.__v = note.__v;
      this.createdAt = note.createdAt;
      this.updatedAt = note.updatedAt;
      return Promise.resolve(this);
    });
    const created = await request(app)
      .post('/api/notes')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ title: 'A note', content: 'Note content' });

    expect(created.status).toBe(201);
    expect(created.body.note.id).toBe(noteId);
    expect(save).toHaveBeenCalledOnce();
    expect(savedNotes[0].userId.toString()).toBe(userId);
    expect(savedNotes[0].title).toBe('A note');
    expect(savedNotes[0].content).toBe('Note content');

    const forged = await request(app)
      .post('/api/notes')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ title: 'A note', userId: '507f1f77bcf86cd799439099' });
    expect(forged.status).toBe(400);
    expect(save).toHaveBeenCalledOnce();
  });

  it('returns 404 for notes that are absent or not owned by the authenticated user', async () => {
    const findOne = vi.spyOn(Note, 'findOne').mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    });
    const response = await request(app).get(`/api/notes/${noteId}`).set('Cookie', cookie);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(findOne).toHaveBeenCalledWith({
      _id: noteId,
      userId,
      deletedAt: null,
    });
  });

  it('updates note fields with optimistic version checks', async () => {
    const note = fakeNote();
    note.save = vi.fn().mockImplementation(async () => {
      note.__v += 1;
    });
    vi.spyOn(Note, 'findOne').mockReturnValue(noteQuery(note));

    const response = await request(app)
      .patch(`/api/notes/${noteId}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ version: 0, title: 'Updated title' });

    expect(response.status).toBe(200);
    expect(response.body.note).toMatchObject({ title: 'Updated title', version: 1 });
    expect(note.save).toHaveBeenCalledOnce();
  });

  it('rejects stale versions and concurrent version conflicts', async () => {
    const stale = fakeNote(noteId, 2);
    const save = vi.fn();
    stale.save = save;
    vi.spyOn(Note, 'findOne').mockReturnValue(noteQuery(stale));

    const response = await request(app)
      .patch(`/api/notes/${noteId}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ version: 1, content: 'Changed' });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('STALE_NOTE_VERSION');
    expect(save).not.toHaveBeenCalled();
  });

  it('soft-deletes and restores notes using owner-scoped atomic updates', async () => {
    const note = fakeNote();
    note.save = vi.fn().mockImplementation(async function () {
      this.__v += 1;
      this.updatedAt = new Date('2026-01-03T10:00:00.000Z');
      return this;
    });
    const findOne = vi
      .spyOn(Note, 'findOne')
      .mockReturnValueOnce(noteQuery(note))
      .mockReturnValueOnce(noteQuery(note));

    const removed = await request(app)
      .delete(`/api/notes/${noteId}`)
      .set('Cookie', cookie)
      .set('Origin', origin);
    expect(removed.status).toBe(200);
    expect(Number.isNaN(Date.parse(removed.body.note.deletedAt))).toBe(false);
    expect(findOne).toHaveBeenNthCalledWith(
      1,
      { _id: noteId, userId, deletedAt: null },
    );

    const restoredResponse = await request(app)
      .post(`/api/notes/${noteId}/restore`)
      .set('Cookie', cookie)
      .set('Origin', origin);
    expect(restoredResponse.status).toBe(200);
    expect(restoredResponse.body.note.deletedAt).toBeNull();
    expect(findOne).toHaveBeenNthCalledWith(
      2,
      { _id: noteId, userId, deletedAt: { $ne: null } },
    );
    expect(note.save).toHaveBeenCalledTimes(2);
    expect(Action.create).toHaveBeenCalledTimes(2);
  });
});
