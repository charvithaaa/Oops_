import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { applyPatchRecipe } from '../history-core/patches.js';
import { HistoryCoreError } from '../history-core/errors.js';
import {
  rebuildHistoryState,
  historyStateView,
  reduceHistoryEvent,
} from '../history-core/state.js';
import { Workspace } from '../models/workspace.js';
import { WorkspaceResource } from '../models/workspace-resource.js';
import { HistoryEvent } from '../models/history-event.js';
import { HistoryStackEntry } from '../models/history-stack-entry.js';
import { HistoryIdempotencyReceipt } from '../models/history-idempotency-receipt.js';
import { HttpError } from '../middleware/errors.js';
import {
  historyCommandRequestSchemaV1,
  historyIdempotencyReceiptSchemaV1,
  historyTransitionRequestSchemaV1,
} from '../contracts/history.js';

const RECEIPT_VERSION = 1;
const EVENT_VERSION = 1;

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function requestHash(kind, request) {
  const { idempotencyKey: _key, ...content } = request;
  return createHash('sha256').update(stableJson({ kind, ...content })).digest('hex');
}

function resourceKey(type, id) {
  return JSON.stringify([type, id]);
}

function splitResourceKey(key) {
  return JSON.parse(key);
}

function asPlainEvent(document) {
  return {
    eventVersion: document.eventVersion,
    id: document.eventId,
    workspaceId: document.workspaceId.toString(),
    sequence: document.sequence,
    actorId: document.actorId.toString(),
    createdAt: document.createdAt.toISOString(),
    revisionBefore: document.revisionBefore,
    revisionAfter: document.revisionAfter,
    kind: document.kind,
    ...(document.command ? { command: document.command } : {}),
    ...(document.targets ? { targets: document.targets } : {}),
    ...(document.summary ? { summary: document.summary } : {}),
    idempotencyKey: document.idempotencyKey,
    ...(document.apply ? { apply: document.apply } : {}),
    ...(document.undo ? { undo: document.undo } : {}),
    ...(document.redo ? { redo: document.redo } : {}),
    ...(document.targetEventId ? { targetEventId: document.targetEventId } : {}),
    ...(document.applied ? { applied: document.applied } : {}),
  };
}

function toResourceMap(documents) {
  return new Map(
    documents.map((resource) => [
      resourceKey(resource.resourceType, resource.resourceId),
      resource.data,
    ]),
  );
}

function stackMatches(stack, headId, entries, stackKind) {
  const topToBottom = [];
  const visited = new Set();
  let currentId = headId?.toString() ?? null;

  while (currentId) {
    if (visited.has(currentId)) return null;
    visited.add(currentId);
    const entry = entries.get(currentId);
    if (!entry || entry.stack !== stackKind) return null;
    topToBottom.push(entry.eventId);
    currentId = entry.previousEntryId?.toString() ?? null;
  }

  const bottomToTop = topToBottom.reverse();
  return bottomToTop.length === stack.length &&
    bottomToTop.every((eventId, index) => eventId === stack[index])
    ? visited
    : null;
}

function projectionIsValid(workspace, state, entries) {
  if (workspace.revision !== state.revision || workspace.sequence !== state.sequence) return false;
  const byId = new Map(entries.map((entry) => [entry._id.toString(), entry]));
  const undoVisited = stackMatches(state.applied, workspace.undoHeadId, byId, 'undo');
  if (!undoVisited) return false;
  const redoVisited = stackMatches(state.redo, workspace.redoHeadId, byId, 'redo');
  if (!redoVisited) return false;
  return undoVisited.size + redoVisited.size === entries.length;
}

function makeStackEntry(workspaceId, stack, eventId, previousEntryId, projectionVersion) {
  return new HistoryStackEntry({
    workspaceId,
    stack,
    eventId,
    previousEntryId,
    projectionVersion,
  });
}

function prepareRebuiltProjection(workspaceId, state, projectionVersion) {
  let undoHeadId = null;
  let redoHeadId = null;
  const entries = [];

  for (const [stack, eventIds] of [
    ['undo', state.applied],
    ['redo', state.redo],
  ]) {
    let previousEntryId = null;
    for (const eventId of eventIds) {
      const entry = makeStackEntry(workspaceId, stack, eventId, previousEntryId, projectionVersion);
      entries.push(entry);
      previousEntryId = entry._id;
    }
    if (stack === 'undo') undoHeadId = previousEntryId;
    else redoHeadId = previousEntryId;
  }

  return {
    undoHeadId,
    redoHeadId,
    rebuild: true,
    entries,
    removeEntryIds: [],
    clearRedo: false,
  };
}

function prepareIncrementalProjection(workspace, event, projectionVersion, entries) {
  const byId = new Map(entries.map((entry) => [entry._id.toString(), entry]));
  let undoHeadId = workspace.undoHeadId;
  let redoHeadId = workspace.redoHeadId;
  const additions = [];
  const removeEntryIds = [];
  let clearRedo = false;

  if (event.kind === 'command') {
    clearRedo = true;
    const entry = makeStackEntry(
      workspace._id,
      'undo',
      event.id,
      undoHeadId,
      projectionVersion,
    );
    additions.push(entry);
    undoHeadId = entry._id;
    redoHeadId = null;
  } else {
    const sourceStack = event.kind === 'undo' ? 'undo' : 'redo';
    const destinationStack = event.kind === 'undo' ? 'redo' : 'undo';
    const sourceHeadId = sourceStack === 'undo' ? undoHeadId : redoHeadId;
    const sourceHead = sourceHeadId ? byId.get(sourceHeadId.toString()) : null;
    if (!sourceHead || sourceHead.eventId !== event.targetEventId) {
      return null;
    }

    removeEntryIds.push(sourceHead._id);
    const destinationHeadId = destinationStack === 'undo' ? undoHeadId : redoHeadId;
    const entry = makeStackEntry(
      workspace._id,
      destinationStack,
      event.targetEventId,
      destinationHeadId,
      projectionVersion,
    );
    additions.push(entry);
    if (sourceStack === 'undo') undoHeadId = sourceHead.previousEntryId;
    else redoHeadId = sourceHead.previousEntryId;
    if (destinationStack === 'undo') undoHeadId = entry._id;
    else redoHeadId = entry._id;
  }

  return {
    undoHeadId,
    redoHeadId,
    rebuild: false,
    entries: additions,
    removeEntryIds,
    clearRedo,
  };
}

async function persistProjectionPlan(workspaceId, plan, session) {
  if (plan.rebuild) {
    await HistoryStackEntry.deleteMany({ workspaceId }).session(session);
  } else if (plan.clearRedo) {
    await HistoryStackEntry.deleteMany({ workspaceId, stack: 'redo' }).session(session);
  }
  if (plan.removeEntryIds.length) {
    await HistoryStackEntry.deleteMany({
      workspaceId,
      _id: { $in: plan.removeEntryIds },
    }).session(session);
  }
  if (plan.entries.length) {
    await HistoryStackEntry.insertMany(plan.entries, { session, ordered: true });
  }
}

async function readHistory(workspace, session) {
  let eventQuery = HistoryEvent.find({ workspaceId: workspace._id }).sort({ sequence: 1 });
  if (session) eventQuery = eventQuery.session(session);
  const storedEvents = await eventQuery.lean();
  const events = storedEvents.map(asPlainEvent);
  let state;
  try {
    state = rebuildHistoryState(workspace._id.toString(), events);
  } catch (error) {
    if (error instanceof ZodError) {
      throw new HistoryCoreError('INVALID_HISTORY_LOG', 'Persisted history contains a malformed event');
    }
    throw error;
  }
  return { events, state };
}

function resourceSnapshots(resources, targets) {
  return targets.map((target) => {
    const key = resourceKey(target.type, target.id);
    return resources.has(key)
      ? { target, present: true, value: structuredClone(resources.get(key)) }
      : { target, present: false };
  });
}

async function readResources(workspaceId, session) {
  const documents = await WorkspaceResource.find({ workspaceId }).session(session).lean();
  return toResourceMap(documents);
}

function workspaceSummary(workspace) {
  return {
    id: workspace._id.toString(),
    domain: workspace.domain,
    name: workspace.name,
    revision: workspace.revision,
    sequence: workspace.sequence,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

async function persistResources(workspaceId, previous, next, session) {
  const keys = new Set([...previous.keys(), ...next.keys()]);
  for (const key of keys) {
    const [resourceType, resourceId] = splitResourceKey(key);
    if (!next.has(key)) {
      if (previous.has(key)) {
        await WorkspaceResource.deleteOne({ workspaceId, resourceType, resourceId }).session(session);
      }
      continue;
    }
    if (previous.has(key) && stableJson(previous.get(key)) === stableJson(next.get(key))) continue;
    await WorkspaceResource.updateOne(
      { workspaceId, resourceType, resourceId },
      { $set: { data: next.get(key) } },
      { upsert: true, session, runValidators: true },
    );
  }
}

function historyError(error) {
  if (error instanceof ZodError) {
    return new HttpError(422, 'INVALID_COMMAND_PLAN', 'Registered command produced invalid history data', error.issues);
  }
  if (!(error instanceof HistoryCoreError)) return error;
  const status = ['PATCH_CONFLICT', 'INVALID_HISTORY_LOG', 'WORKSPACE_HISTORY_MISMATCH'].includes(error.code)
    ? 409
    : error.code === 'UNKNOWN_COMMAND'
      ? 422
      : 400;
  return new HttpError(status, error.code, error.message, error.details);
}

function assertObjectId(value, label) {
  if (!mongoose.isValidObjectId(value)) {
    throw new HttpError(404, 'NOT_FOUND', `${label} not found`);
  }
}

function receiptResponse(receipt, hash) {
  if (receipt.requestHash !== hash) {
    throw new HttpError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency key was already used for another request');
  }
  return receipt.response;
}

export function createWorkspaceHistoryRepository({ registry }) {
  if (!registry || typeof registry.plan !== 'function') {
    throw new TypeError('Workspace history repository requires a command registry');
  }

  async function perform(ownerId, requestInput, operation) {
    const request = operation === 'command'
      ? historyCommandRequestSchemaV1.parse(requestInput)
      : historyTransitionRequestSchemaV1.parse(requestInput);
    assertObjectId(ownerId, 'Owner');
    assertObjectId(request.workspaceId, 'Workspace');
    const hash = requestHash(operation, request);
    const session = await mongoose.startSession();
    let response;

    try {
      await session.withTransaction(async () => {
        const workspace = await Workspace.findOne({ _id: request.workspaceId, ownerId }).session(session);
        if (!workspace) throw new HttpError(404, 'NOT_FOUND', 'Workspace not found');

        const existingReceipt = await HistoryIdempotencyReceipt.findOne({
          workspaceId: workspace._id,
          actorId: ownerId,
          idempotencyKey: request.idempotencyKey,
        }).session(session).lean();
        if (existingReceipt) {
          response = receiptResponse(existingReceipt, hash);
          return;
        }

        let history;
        try {
          history = await readHistory(workspace, session);
        } catch (error) {
          throw historyError(error);
        }
        const { state } = history;
        if (request.expectedRevision !== state.revision) {
          throw new HttpError(409, 'REVISION_CONFLICT', 'Workspace revision is stale', {
            expectedRevision: request.expectedRevision,
            actualRevision: state.revision,
          });
        }

        const storedProjection = await HistoryStackEntry.find({ workspaceId: workspace._id })
          .session(session)
          .lean();
        const projectionValid = projectionIsValid(workspace, state, storedProjection);
        const resourcesBefore = await readResources(workspace._id, session);
        let resourcesAfter = resourcesBefore;
        let event;
        const sequence = state.sequence + 1;
        const now = new Date();
        const eventId = new mongoose.Types.ObjectId().toString();

        if (operation === 'command') {
          if (request.command.domain !== workspace.domain) {
            throw new HttpError(422, 'DOMAIN_MISMATCH', 'Command domain does not match workspace domain');
          }
          let plan;
          try {
            plan = await registry.plan(request, {
              actorId: ownerId.toString(),
              resources: resourcesBefore,
            });
            resourcesAfter = applyPatchRecipe(resourcesBefore, plan.apply);
          } catch (error) {
            throw historyError(error);
          }
          event = {
            eventVersion: EVENT_VERSION,
            id: eventId,
            workspaceId: workspace._id.toString(),
            sequence,
            actorId: ownerId.toString(),
            createdAt: now.toISOString(),
            revisionBefore: state.revision,
            revisionAfter: state.revision + 1,
            kind: 'command',
            command: plan.command,
            targets: plan.targets,
            summary: plan.summary,
            idempotencyKey: request.idempotencyKey,
            apply: plan.apply,
            undo: plan.undo,
            redo: plan.redo,
          };
        } else {
          const targetEventId = operation === 'undo'
            ? state.applied.at(-1)
            : state.redo.at(-1);
          if (!targetEventId) {
            throw new HttpError(
              409,
              operation === 'undo' ? 'NOTHING_TO_UNDO' : 'NOTHING_TO_REDO',
              `There is nothing to ${operation}`,
            );
          }
          const target = state.commands.get(targetEventId);
          const applied = operation === 'undo' ? target.undo : target.redo;
          try {
            resourcesAfter = applyPatchRecipe(resourcesBefore, applied);
          } catch (error) {
            throw historyError(error);
          }
          event = {
            eventVersion: EVENT_VERSION,
            id: eventId,
            workspaceId: workspace._id.toString(),
            sequence,
            actorId: ownerId.toString(),
            createdAt: now.toISOString(),
            revisionBefore: state.revision,
            revisionAfter: state.revision + 1,
            kind: operation,
            targetEventId,
            idempotencyKey: request.idempotencyKey,
            applied,
          };
        }

        let nextState;
        try {
          nextState = reduceHistoryEvent(state, event);
        } catch (error) {
          throw historyError(error);
        }

        const nextProjectionVersion = workspace.projectionVersion + 1;
        const projection = projectionValid
          ? prepareIncrementalProjection(
              workspace,
              event,
              nextProjectionVersion,
              storedProjection,
            ) ?? prepareRebuiltProjection(workspace._id, nextState, nextProjectionVersion)
          : prepareRebuiltProjection(workspace._id, nextState, nextProjectionVersion);
        const workspaceUpdate = await Workspace.updateOne(
          {
            _id: workspace._id,
            ownerId,
            revision: workspace.revision,
            sequence: workspace.sequence,
            projectionVersion: workspace.projectionVersion,
          },
          {
            $set: {
              revision: nextState.revision,
              sequence: nextState.sequence,
              projectionVersion: nextProjectionVersion,
              undoHeadId: projection.undoHeadId,
              redoHeadId: projection.redoHeadId,
            },
          },
          { session, runValidators: true },
        );
        if (workspaceUpdate.matchedCount !== 1) {
          throw new HttpError(409, 'REVISION_CONFLICT', 'Workspace changed during this operation');
        }

        await persistProjectionPlan(workspace._id, projection, session);
        await persistResources(workspace._id, resourcesBefore, resourcesAfter, session);
        await HistoryEvent.create(
          [{
            eventId: event.id,
            workspaceId: workspace._id,
            sequence: event.sequence,
            revisionBefore: event.revisionBefore,
            revisionAfter: event.revisionAfter,
            actorId: ownerId,
            createdAt: now,
            eventVersion: event.eventVersion,
            kind: event.kind,
            ...(event.command ? { command: event.command } : {}),
            ...(event.targets ? { targets: event.targets } : {}),
            ...(event.summary ? { summary: event.summary } : {}),
            idempotencyKey: event.idempotencyKey,
            ...(event.apply ? { apply: event.apply } : {}),
            ...(event.undo ? { undo: event.undo } : {}),
            ...(event.redo ? { redo: event.redo } : {}),
            ...(event.targetEventId ? { targetEventId: event.targetEventId } : {}),
            ...(event.applied ? { applied: event.applied } : {}),
          }],
          { session },
        );

        const body = {
          event,
          workspace: {
            id: workspace._id.toString(),
            revision: nextState.revision,
            sequence: nextState.sequence,
            history: historyStateView(nextState),
          },
        };
        response = { status: 200, body };
        const receipt = historyIdempotencyReceiptSchemaV1.safeParse({
          receiptVersion: RECEIPT_VERSION,
          workspaceId: workspace._id.toString(),
          actorId: ownerId.toString(),
          idempotencyKey: request.idempotencyKey,
          requestHash: hash,
          createdAt: now.toISOString(),
          response,
        });
        if (!receipt.success) {
          throw new HttpError(
            422,
            'COMMAND_RESULT_TOO_LARGE',
            'Command result exceeds the supported history response limits',
          );
        }
        await HistoryIdempotencyReceipt.create(
          [{
            receiptVersion: RECEIPT_VERSION,
            workspaceId: workspace._id,
            actorId: ownerId,
            idempotencyKey: request.idempotencyKey,
            requestHash: hash,
            createdAt: now,
            response,
          }],
          { session },
        );
      });
      return response;
    } catch (error) {
      if (error?.code === 11000 || error?.code === '11000') {
        const workspace = await Workspace.findOne({ _id: request.workspaceId, ownerId }).select('_id').lean();
        if (workspace) {
          const receipt = await HistoryIdempotencyReceipt.findOne({
            workspaceId: workspace._id,
            actorId: ownerId,
            idempotencyKey: request.idempotencyKey,
          }).lean();
          if (receipt) return receiptResponse(receipt, hash);
        }
      }
      throw historyError(error);
    } finally {
      await session.endSession();
    }
  }

  return Object.freeze({
    async createWorkspace(ownerId, { domain, name }) {
      assertObjectId(ownerId, 'Owner');
      const [workspace] = await Workspace.create([{ ownerId, domain, name }]);
      return workspaceSummary(workspace);
    },
    async listWorkspaces(ownerId) {
      assertObjectId(ownerId, 'Owner');
      const workspaces = await Workspace.find({ ownerId }).sort({ updatedAt: -1, _id: -1 }).lean();
      return workspaces.map(workspaceSummary);
    },
    async getWorkspace(ownerId, workspaceId) {
      assertObjectId(ownerId, 'Owner');
      assertObjectId(workspaceId, 'Workspace');
      const workspace = await Workspace.findOne({ _id: workspaceId, ownerId }).lean();
      if (!workspace) throw new HttpError(404, 'NOT_FOUND', 'Workspace not found');
      return workspaceSummary(workspace);
    },
    executeCommand(ownerId, request) {
      return perform(ownerId, request, 'command');
    },
    undo(ownerId, request) {
      return perform(ownerId, request, 'undo');
    },
    redo(ownerId, request) {
      return perform(ownerId, request, 'redo');
    },
    async readWorkspaceResources(ownerId, workspaceId) {
      assertObjectId(ownerId, 'Owner');
      assertObjectId(workspaceId, 'Workspace');
      const workspace = await Workspace.findOne({ _id: workspaceId, ownerId }).select('_id').lean();
      if (!workspace) throw new HttpError(404, 'NOT_FOUND', 'Workspace not found');
      const resources = await WorkspaceResource.find({ workspaceId: workspace._id }).lean();
      return resources.map(({ resourceType, resourceId, data }) => ({
        type: resourceType,
        id: resourceId,
        data,
      }));
    },
    async readWorkspaceHistory(ownerId, workspaceId, { beforeSequence, limit = 50 } = {}) {
      assertObjectId(ownerId, 'Owner');
      assertObjectId(workspaceId, 'Workspace');
      const workspace = await Workspace.findOne({ _id: workspaceId, ownerId }).select('_id').lean();
      if (!workspace) throw new HttpError(404, 'NOT_FOUND', 'Workspace not found');
      const query = { workspaceId: workspace._id };
      if (beforeSequence !== undefined) query.sequence = { $lt: beforeSequence };
      const events = await HistoryEvent.find(query)
        .sort({ sequence: -1 })
        .limit(Math.min(Math.max(limit, 1), 100))
        .lean();
      return events.map(asPlainEvent);
    },
    async readWorkspaceHistoryState(ownerId, workspaceId) {
      assertObjectId(ownerId, 'Owner');
      assertObjectId(workspaceId, 'Workspace');
      const workspace = await Workspace.findOne({ _id: workspaceId, ownerId }).select('_id').lean();
      if (!workspace) throw new HttpError(404, 'NOT_FOUND', 'Workspace not found');
      try {
        const { state } = await readHistory(workspace, null);
        return historyStateView(state);
      } catch (error) {
        throw historyError(error);
      }
    },
    async readWorkspaceHistoryEvent(ownerId, workspaceId, eventId) {
      assertObjectId(ownerId, 'Owner');
      assertObjectId(workspaceId, 'Workspace');
      assertObjectId(eventId, 'History event');
      const workspace = await Workspace.findOne({ _id: workspaceId, ownerId }).select('_id').lean();
      if (!workspace) throw new HttpError(404, 'NOT_FOUND', 'Workspace not found');

      try {
        const { events } = await readHistory(workspace, null);
        let resources = new Map();
        for (const event of events) {
          const recipe = event.kind === 'command' ? event.apply : event.applied;
          const targets = [
            ...new Map(
              recipe.patches.map((patch) => [
                resourceKey(patch.target.type, patch.target.id),
                patch.target,
              ]),
            ).values(),
          ];
          const before = resourceSnapshots(resources, targets);
          resources = applyPatchRecipe(resources, recipe);
          if (event.id === eventId) {
            return {
              event,
              before,
              after: resourceSnapshots(resources, targets),
            };
          }
        }
      } catch (error) {
        throw historyError(error);
      }

      throw new HttpError(404, 'NOT_FOUND', 'History event not found');
    },
  });
}
