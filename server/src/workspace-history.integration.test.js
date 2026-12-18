import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from './app.js';
import { CommandRegistry } from './history-core/registry.js';
import { audience, issuer } from './middleware/require-auth.js';
import { HistoryEvent } from './models/history-event.js';
import { HistoryIdempotencyReceipt } from './models/history-idempotency-receipt.js';
import { HistoryStackEntry } from './models/history-stack-entry.js';
import { User } from './models/user.js';
import { Workspace } from './models/workspace.js';
import { WorkspaceResource } from './models/workspace-resource.js';
import { createWorkspaceHistoryRepository } from './services/workspace-history.js';

const origin = 'http://localhost:5173';
const jwtSecret = 'test-secret-with-more-than-thirty-two-characters';
const key = new TextEncoder().encode(jwtSecret);

let replicaSet;
let app;
let commandRegistry;
let historyRepository;
let owner;
let ownerCookie;
let otherOwner;
let otherCookie;

function registerTestCommand(registry) {
  registry.register({
    domain: 'test',
    type: 'item.create',
    version: 1,
    payloadSchema: z.object({
      id: z.string().min(1),
      name: z.string().min(1),
    }).strict(),
    plan({ payload }) {
      const target = { type: 'test.item', id: payload.id };
      return {
        command: { domain: 'test', type: 'item.create', version: 1 },
        targets: [target],
        summary: { label: 'Create item' },
        apply: {
          patches: [{
            scope: 'resource',
            target,
            before: { present: false },
            after: { present: true, value: { name: payload.name, archived: false } },
          }],
        },
        undo: {
          patches: [{
            scope: 'property',
            target,
            path: ['archived'],
            before: { present: true, value: false },
            after: { present: true, value: true },
          }],
        },
        redo: {
          patches: [{
            scope: 'property',
            target,
            path: ['archived'],
            before: { present: true, value: true },
            after: { present: true, value: false },
          }],
        },
      };
    },
  });
}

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

async function createWorkspace(cookie = ownerCookie) {
  const result = await api('post', '/api/workspaces', cookie)
    .send({ domain: 'test', name: 'Test workspace' });
  expect(result.status).toBe(201);
  return result.body.workspace;
}

function createRequest(_workspaceId, overrides = {}) {
  return {
    contractVersion: 1,
    command: { domain: 'test', type: 'item.create', version: 1 },
    expectedRevision: 0,
    idempotencyKey: 'create-item-request-001',
    payload: { id: 'item-1', name: 'First item' },
    ...overrides,
  };
}

function transitionRequest(expectedRevision, idempotencyKey) {
  return { contractVersion: 1, expectedRevision, idempotencyKey };
}

describe('transactional generic workspace history API', () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri());
    commandRegistry = new CommandRegistry();
    registerTestCommand(commandRegistry);
    historyRepository = createWorkspaceHistoryRepository({ registry: commandRegistry });
    app = createApp({
      clientOrigin: origin,
      jwtSecret,
      nodeEnv: 'test',
      workspaceCommandRegistry: commandRegistry,
      workspaceHistoryRepository: historyRepository,
    });
  }, 180000);

  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet?.stop();
  }, 60000);

  beforeEach(async () => {
    await mongoose.connection.dropDatabase();
    await Promise.all([
      User.init(),
      Workspace.init(),
      WorkspaceResource.init(),
      HistoryEvent.init(),
      HistoryStackEntry.init(),
      HistoryIdempotencyReceipt.init(),
    ]);
    owner = await User.create({
      email: 'workspace-owner@example.com',
      displayName: 'Workspace Owner',
      passwordHash: 'test-password-hash',
    });
    otherOwner = await User.create({
      email: 'workspace-other@example.com',
      displayName: 'Other Owner',
      passwordHash: 'test-password-hash',
    });
    ownerCookie = await cookieFor(owner._id);
    otherCookie = await cookieFor(otherOwner._id);
  });

  it('creates owner-scoped workspaces and rejects unauthorized workspace reads', async () => {
    expect(app.locals.workspaceCommandRegistry).toBe(commandRegistry);
    expect(app.locals.workspaceHistoryRepository).toBe(historyRepository);
    const workspace = await createWorkspace();
    const otherWorkspace = await createWorkspace(otherCookie);

    expect((await api('get', '/api/workspaces')).body.workspaces.map(({ id }) => id))
      .toEqual([workspace.id]);
    expect((await api('get', `/api/workspaces/${workspace.id}`)).body.workspace)
      .toMatchObject({ id: workspace.id, domain: 'test', revision: 0 });
    expect((await api('get', `/api/workspaces/${otherWorkspace.id}`)).status).toBe(404);
    expect((await api('get', `/api/workspaces/${workspace.id}/history`, otherCookie)).status)
      .toBe(404);
    expect((await request(app).get('/api/workspaces')).status).toBe(401);

    const forgedWorkspace = await api('post', `/api/workspaces/${workspace.id}/commands`).send({
      ...createRequest(workspace.id),
      workspaceId: otherWorkspace.id,
    });
    const forgedPatch = await api('post', `/api/workspaces/${workspace.id}/commands`).send({
      ...createRequest(workspace.id),
      payload: { ...createRequest(workspace.id).payload, apply: {} },
    });
    expect(forgedWorkspace.status).toBe(400);
    expect(forgedPatch.status).toBe(400);
  });

  it('commits command, event, resource, stack projection and receipt atomically', async () => {
    const workspace = await createWorkspace();
    const command = createRequest(workspace.id);
    const result = await api('post', `/api/workspaces/${workspace.id}/commands`).send(command);

    expect(result.status).toBe(200);
    expect(result.body.workspace).toMatchObject({ id: workspace.id, revision: 1, sequence: 1 });
    expect(await WorkspaceResource.findOne({ workspaceId: workspace.id }).lean())
      .toMatchObject({ resourceType: 'test.item', resourceId: 'item-1', data: { name: 'First item' } });
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(1);
    expect(await HistoryStackEntry.countDocuments({ workspaceId: workspace.id, stack: 'undo' }))
      .toBe(1);
    expect(await HistoryIdempotencyReceipt.countDocuments({ workspaceId: workspace.id })).toBe(1);
  });

  it('serves event before/after snapshots and current undo/redo state to the owner', async () => {
    const workspace = await createWorkspace();
    const command = await api('post', `/api/workspaces/${workspace.id}/commands`)
    .send(createRequest(workspace.id));
    const commandEventId = command.body.event.id;
    const createdEvent = await api(
    'get',
    `/api/workspaces/${workspace.id}/history/${commandEventId}`,
    );
    const currentAfterCreate = await api('get', `/api/workspaces/${workspace.id}/history/state`);

    expect(createdEvent.status).toBe(200);
    expect(createdEvent.body.before).toEqual([
    { target: { type: 'test.item', id: 'item-1' }, present: false },
    ]);
    expect(createdEvent.body.after).toEqual([
    {
      target: { type: 'test.item', id: 'item-1' },
      present: true,
      value: { name: 'First item', archived: false },
    },
    ]);
    expect(currentAfterCreate.body.history).toMatchObject({
    revision: 1,
    sequence: 1,
    canUndo: true,
    canRedo: false,
    nextUndoEventId: commandEventId,
    nextRedoEventId: null,
    });

    const undo = await api('post', `/api/workspaces/${workspace.id}/undo`)
    .send(transitionRequest(1, 'detail-undo-request-001'));
    const undoDetails = await api(
    'get',
    `/api/workspaces/${workspace.id}/history/${undo.body.event.id}`,
    );
    const currentAfterUndo = await api('get', `/api/workspaces/${workspace.id}/history/state`);

    expect(undoDetails.body.before[0].value).toMatchObject({ archived: false });
    expect(undoDetails.body.after[0].value).toMatchObject({ archived: true });
    expect(currentAfterUndo.body.history).toMatchObject({
    revision: 2,
    sequence: 2,
    canUndo: false,
    canRedo: true,
    nextUndoEventId: null,
    nextRedoEventId: commandEventId,
    });
    expect((await api(
    'get',
    `/api/workspaces/${workspace.id}/history/${commandEventId}`,
    otherCookie,
    )).status).toBe(404);
    expect((await api(
    'get',
    `/api/workspaces/${workspace.id}/history/state`,
    otherCookie,
    )).status).toBe(404);
  });

  it('rolls back workspace, resource, projection and event writes when event persistence fails', async () => {
    const workspace = await createWorkspace();
    const createEvent = vi.spyOn(HistoryEvent, 'create').mockRejectedValue(new Error('forced event failure'));

    const response = await api('post', `/api/workspaces/${workspace.id}/commands`)
      .send(createRequest(workspace.id, { idempotencyKey: 'forced-rollback-request-001' }));

    expect(response.status).toBe(500);
    expect(await Workspace.findById(workspace.id).select('revision sequence projectionVersion').lean())
      .toMatchObject({ revision: 0, sequence: 0, projectionVersion: 0 });
    expect(await WorkspaceResource.countDocuments({ workspaceId: workspace.id })).toBe(0);
    expect(await HistoryStackEntry.countDocuments({ workspaceId: workspace.id })).toBe(0);
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(0);
    expect(await HistoryIdempotencyReceipt.countDocuments({ workspaceId: workspace.id })).toBe(0);
    createEvent.mockRestore();
  });

  it('replays idempotent retries and rejects reusing the key for a different request', async () => {
    const workspace = await createWorkspace();
    const command = createRequest(workspace.id);
    const [first, concurrentRetry] = await Promise.all([
      api('post', `/api/workspaces/${workspace.id}/commands`).send(command),
      api('post', `/api/workspaces/${workspace.id}/commands`).send(command),
    ]);
    const retry = await api('post', `/api/workspaces/${workspace.id}/commands`).send(command);
    const changed = await api('post', `/api/workspaces/${workspace.id}/commands`).send({
      ...command,
      expectedRevision: 1,
      payload: { ...command.payload, name: 'Different item' },
    });

    expect(first.status).toBe(200);
    expect(concurrentRetry.status).toBe(200);
    expect(concurrentRetry.body).toEqual(first.body);
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual(first.body);
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(1);
    expect(await Workspace.findById(workspace.id).select('revision').lean()).toMatchObject({ revision: 1 });
  });

  it('serializes competing commands and repairs corrupted linked stacks from the event log', async () => {
    const workspace = await createWorkspace();
    const [first, second] = await Promise.all([
      api('post', `/api/workspaces/${workspace.id}/commands`).send(createRequest(workspace.id)),
      api('post', `/api/workspaces/${workspace.id}/commands`).send(createRequest(workspace.id, {
        idempotencyKey: 'competing-command-request-02',
        payload: { id: 'item-2', name: 'Second item' },
      })),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(1);

    await HistoryStackEntry.deleteMany({ workspaceId: workspace.id });
    await Workspace.updateOne(
      { _id: workspace.id },
      { $set: { undoHeadId: null, redoHeadId: null } },
    );
    const undoRequest = transitionRequest(1, 'concurrent-undo-request-001');
    const [undoA, undoB] = await Promise.all([
      api('post', `/api/workspaces/${workspace.id}/undo`).send(undoRequest),
      api('post', `/api/workspaces/${workspace.id}/undo`).send({
        ...undoRequest,
        idempotencyKey: 'concurrent-undo-request-002',
      }),
    ]);
    expect([undoA.status, undoB.status].sort()).toEqual([200, 409]);
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(2);
    expect(await HistoryStackEntry.countDocuments({ workspaceId: workspace.id, stack: 'undo' }))
      .toBe(0);
    expect(await HistoryStackEntry.countDocuments({ workspaceId: workspace.id, stack: 'redo' }))
      .toBe(1);

    const redo = await api('post', `/api/workspaces/${workspace.id}/redo`)
      .send(transitionRequest(2, 'repaired-redo-request-001'));
    expect(redo.status).toBe(200);
    expect((await WorkspaceResource.findOne({ workspaceId: workspace.id }).lean()).data.archived)
      .toBe(false);
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(3);
  });

  it('serializes concurrent undo and redo transitions without duplicate events', async () => {
    const workspace = await createWorkspace();
    await api('post', `/api/workspaces/${workspace.id}/commands`).send(createRequest(workspace.id));

    const [undoA, undoB] = await Promise.all([
      api('post', `/api/workspaces/${workspace.id}/undo`)
        .send(transitionRequest(1, 'same-revision-undo-request-01')),
      api('post', `/api/workspaces/${workspace.id}/undo`)
        .send(transitionRequest(1, 'same-revision-undo-request-02')),
    ]);
    expect([undoA.status, undoB.status].sort()).toEqual([200, 409]);

    const [redoA, redoB] = await Promise.all([
      api('post', `/api/workspaces/${workspace.id}/redo`)
        .send(transitionRequest(2, 'same-revision-redo-request-01')),
      api('post', `/api/workspaces/${workspace.id}/redo`)
        .send(transitionRequest(2, 'same-revision-redo-request-02')),
    ]);
    expect([redoA.status, redoB.status].sort()).toEqual([200, 409]);
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(3);
    expect(await Workspace.findById(workspace.id).select('revision sequence').lean())
      .toMatchObject({ revision: 3, sequence: 3 });
  });

  it('clears redo entries when a new command branches from undone history', async () => {
    const workspace = await createWorkspace();
    await api('post', `/api/workspaces/${workspace.id}/commands`).send(createRequest(workspace.id));
    const undone = await api('post', `/api/workspaces/${workspace.id}/undo`)
      .send(transitionRequest(1, 'branch-undo-request-001'));
    const branched = await api('post', `/api/workspaces/${workspace.id}/commands`)
      .send(createRequest(workspace.id, {
        expectedRevision: 2,
        idempotencyKey: 'branch-create-request-001',
        payload: { id: 'item-2', name: 'Branch item' },
      }));

    expect(undone.status).toBe(200);
    expect(branched.status).toBe(200);
    expect(await HistoryStackEntry.countDocuments({ workspaceId: workspace.id, stack: 'redo' }))
      .toBe(0);
    expect(await HistoryStackEntry.countDocuments({ workspaceId: workspace.id, stack: 'undo' }))
      .toBe(1);
    const redo = await api('post', `/api/workspaces/${workspace.id}/redo`)
      .send(transitionRequest(3, 'branch-redo-request-001'));
    expect(redo.status).toBe(409);
    expect(redo.body.error.code).toBe('NOTHING_TO_REDO');
    expect(await HistoryEvent.countDocuments({ workspaceId: workspace.id })).toBe(3);
  });

  it('returns history in reverse sequence with bounded cursor pagination', async () => {
    const workspace = await createWorkspace();
    const first = await api('post', `/api/workspaces/${workspace.id}/commands`)
      .send(createRequest(workspace.id));
    await api('post', `/api/workspaces/${workspace.id}/undo`)
      .send(transitionRequest(1, 'history-page-undo-001'));

    const page = await api('get', `/api/workspaces/${workspace.id}/history?limit=1`);
    const older = await api(
      'get',
      `/api/workspaces/${workspace.id}/history?limit=1&beforeSequence=${page.body.events[0].sequence}`,
    );

    expect(first.status).toBe(200);
    expect(page.body.events.map(({ sequence }) => sequence)).toEqual([2]);
    expect(older.body.events.map(({ sequence }) => sequence)).toEqual([1]);
    expect((await api('get', `/api/workspaces/${workspace.id}/resources`)).body.resources[0])
      .toMatchObject({ type: 'test.item', id: 'item-1', data: { archived: true } });
  });
});
