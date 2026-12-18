import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { audience, issuer } from './middleware/require-auth.js';
import { Action } from './models/action.js';
import { Note } from './models/note.js';
import { User } from './models/user.js';

const origin = 'http://localhost:5173';
const jwtSecret = 'test-secret-with-more-than-thirty-two-characters';
const key = new TextEncoder().encode(jwtSecret);
const ownerEmail = 'history-owner@example.com';
const passwordHash = 'test-password-hash';

let replicaSet;
let app;
let owner;
let ownerCookie;
let otherOwner;
let otherCookie;

async function cookieFor(userId) {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId.toString())
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(key);
  return `oops_access=${token}`;
}

function api(method, path, cookie = ownerCookie) {
  let call = request(app)[method](path).set('Cookie', cookie);
  if (['post', 'patch', 'delete'].includes(method)) call = call.set('Origin', origin);
  return call;
}

async function createNote(title, cookie = ownerCookie) {
  const response = await api('post', '/api/notes', cookie).send({ title, content: `${title} content` });
  expect(response.status).toBe(201);
  return response.body.note;
}

describe('transactional action history API', () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri());
    app = createApp({ clientOrigin: origin, jwtSecret, nodeEnv: 'test' });
  }, 180000);

  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet?.stop();
  }, 60000);

  beforeEach(async () => {
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), Note.init(), Action.init()]);
    owner = await User.create({
      email: ownerEmail,
      displayName: 'History Owner',
      passwordHash,
    });
    otherOwner = await User.create({
      email: 'other-owner@example.com',
      displayName: 'Other Owner',
      passwordHash,
    });
    ownerCookie = await cookieFor(owner._id);
    otherCookie = await cookieFor(otherOwner._id);
  });

  it('records note changes atomically and serves cursor-paginated activity and versions', async () => {
    const created = await createNote('First title');
    const updated = await api('patch', `/api/notes/${created.id}`).send({
      version: created.version,
      title: 'Updated title',
    });
    expect(updated.status).toBe(200);

    const deleted = await api('delete', `/api/notes/${created.id}`);
    expect(deleted.status).toBe(200);
    const restored = await api('post', `/api/notes/${created.id}/restore`);
    expect(restored.status).toBe(200);

    const actions = await Action.find({ userId: owner._id }).sort({ sequence: 1 }).lean();
    expect(actions.map(({ sequence, kind }) => [sequence, kind])).toEqual([
      [1, 'create'],
      [2, 'update'],
      [3, 'delete'],
      [4, 'restore'],
    ]);
    expect(actions[0].before).toBeNull();
    expect(actions[0].after.title).toBe('First title');
    expect(actions[1].before.title).toBe('First title');
    expect(actions[1].after.title).toBe('Updated title');
    expect(await User.findById(owner._id).select('historySequence').lean()).toMatchObject({
      historySequence: 4,
    });

    const firstActivityPage = await api('get', '/api/activity?limit=2');
    expect(firstActivityPage.status).toBe(200);
    expect(firstActivityPage.body.actions.map(({ sequence }) => sequence)).toEqual([4, 3]);
    expect(firstActivityPage.body.nextCursor).toBe('3');

    const activityDetails = await api('get', `/api/activity/${actions[1]._id}`);
    expect(activityDetails.status).toBe(200);
    expect(activityDetails.body.action.before.title).toBe('First title');
    expect(activityDetails.body.action.after.title).toBe('Updated title');

    const versions = await api('get', `/api/notes/${created.id}/versions?limit=2`);
    expect(versions.status).toBe(200);
    expect(versions.body.versions.map(({ sequence }) => sequence)).toEqual([1, 2]);
    expect(versions.body.nextCursor).toBe('2');
    const remainingVersions = await api(
      'get',
      `/api/notes/${created.id}/versions?limit=2&cursor=${versions.body.nextCursor}`,
    );
    expect(remainingVersions.body.versions.map(({ sequence }) => sequence)).toEqual([3, 4]);
  });

  it('creates a note when content is the empty string', async () => {
    const response = await api('post', '/api/notes').send({ title: 'Blank page', content: '' });

    expect(response.status).toBe(201);
    expect(response.body.note).toMatchObject({ title: 'Blank page', content: '' });
    const action = await Action.findOne({ userId: owner._id, kind: 'create' }).lean();
    expect(action.after.content).toBe('');
  });

  it('maintains one global undo/redo stack across notes and replays snapshots', async () => {
    const first = await createNote('First');
    const second = await createNote('Second');
    const changed = await api('patch', `/api/notes/${first.id}`).send({
      version: first.version,
      title: 'First updated',
    });
    expect(changed.status).toBe(200);

    const beforeUndo = await api('get', '/api/history');
    expect(beforeUndo.body).toMatchObject({
      canUndo: true,
      canRedo: false,
      nextUndo: { kind: 'update', noteId: first.id },
    });

    const undoUpdate = await api('post', '/api/history/undo');
    expect(undoUpdate.status).toBe(200);
    expect((await Note.findById(first.id)).title).toBe('First');
    expect(undoUpdate.body.history.nextUndo.kind).toBe('create');

    const undoSecondCreate = await api('post', '/api/history/undo');
    expect(undoSecondCreate.status).toBe(200);
    expect((await Note.findById(second.id)).deletedAt).toBeInstanceOf(Date);
    const undoFirstCreate = await api('post', '/api/history/undo');
    expect(undoFirstCreate.status).toBe(200);
    expect((await Note.findById(first.id)).deletedAt).toBeInstanceOf(Date);

    const exhausted = await api('get', '/api/history');
    expect(exhausted.body).toMatchObject({ canUndo: false, canRedo: true });

    const redoFirstCreate = await api('post', '/api/history/redo');
    expect(redoFirstCreate.status).toBe(200);
    expect((await Note.findById(first.id)).deletedAt).toBeNull();
    await api('post', '/api/history/redo');
    await api('post', '/api/history/redo');
    expect((await Note.findById(first.id)).title).toBe('First updated');

    const kinds = await Action.find({ userId: owner._id }).sort({ sequence: 1 }).distinct('kind');
    expect(kinds).toEqual(expect.arrayContaining(['create', 'update', 'undo', 'redo']));
  });

  it('clears the redo branch after a new command and rejects exhausted transitions', async () => {
    const first = await createNote('First');
    const undo = await api('post', '/api/history/undo');
    expect(undo.status).toBe(200);

    await createNote('Second');
    const history = await api('get', '/api/history');
    expect(history.body).toMatchObject({ canUndo: true, canRedo: false });

    const countBefore = await Action.countDocuments({ userId: owner._id });
    const redo = await api('post', '/api/history/redo');
    expect(redo.status).toBe(409);
    expect(redo.body.error.code).toBe('NOTHING_TO_REDO');
    expect(await Action.countDocuments({ userId: owner._id })).toBe(countBefore);
    expect(await User.findById(owner._id).select('historySequence').lean()).toMatchObject({
      historySequence: countBefore,
    });
    expect((await Note.findById(first.id)).deletedAt).toBeInstanceOf(Date);
  });

  it('aborts stale undo without changing notes, actions, or sequence', async () => {
    const created = await createNote('Original');
    await Note.updateOne(
      { _id: created.id, userId: owner._id },
      { $set: { title: 'Changed outside history' }, $inc: { __v: 1 } },
    );

    const undo = await api('post', '/api/history/undo');
    expect(undo.status).toBe(409);
    expect(undo.body.error.code).toBe('STALE_HISTORY');
    expect(await Action.countDocuments({ userId: owner._id })).toBe(1);
    expect(await User.findById(owner._id).select('historySequence').lean()).toMatchObject({
      historySequence: 1,
    });
    expect((await Note.findById(created.id)).title).toBe('Changed outside history');
  });

  it('does not expose another user’s activity, history, or note versions', async () => {
    const created = await createNote('Private');
    const action = await Action.findOne({ userId: owner._id, kind: 'create' });

    expect((await api('get', `/api/activity/${action._id}`, otherCookie)).status).toBe(404);
    expect((await api('get', `/api/notes/${created.id}/versions`, otherCookie)).status).toBe(404);
    expect((await api('get', '/api/activity', otherCookie)).body.actions).toEqual([]);
    expect((await api('get', '/api/history', otherCookie)).body.canUndo).toBe(false);
  });

  it('serializes concurrent note commands into unique per-user sequences', async () => {
    const [first, second] = await Promise.all([
      createNote('Concurrent first'),
      createNote('Concurrent second'),
    ]);
    const actions = await Action.find({ userId: owner._id }).sort({ sequence: 1 }).lean();

    expect(first.id).not.toBe(second.id);
    expect(actions.map(({ sequence }) => sequence)).toEqual([1, 2]);
    expect(await User.findById(owner._id).select('historySequence').lean()).toMatchObject({
      historySequence: 2,
    });
  });
});
