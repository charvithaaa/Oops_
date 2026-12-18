import { describe, expect, it } from 'vitest';
import {
  commandHistoryEventSchemaV1,
  historyCommandRequestSchemaV1,
  historyContractVersions,
  historyEventSchemaV1,
  historyIdempotencyReceiptSchemaV1,
  historyPatchSchemaV1,
  historyTransitionRequestSchemaV1,
  jsonValueSchemaV1,
  patchRecipeSchemaV1,
  registeredCommandPlanSchemaV1,
  transitionHistoryEventSchemaV1,
} from './history.js';

const patch = {
  scope: 'property',
  target: { type: 'board-card', id: 'card_1' },
  path: ['title'],
  before: { present: true, value: 'Plan' },
  after: { present: true, value: 'Ship' },
};

const recipe = { patches: [patch] };

const commandIdentity = { domain: 'board', type: 'card.rename', version: 1 };

const baseEvent = {
  eventVersion: 1,
  id: 'event_1',
  workspaceId: 'workspace_1',
  sequence: 3,
  actorId: 'user_1',
  createdAt: '2026-12-18T12:00:00.000Z',
  revisionBefore: 2,
  revisionAfter: 3,
};

describe('generic history contract schemas', () => {
  it('pins the contract and event schema versions', () => {
    expect(historyContractVersions).toEqual({ contract: 1, event: 1, patch: 1 });
  });

  it('accepts a versioned client command with intent payload and idempotency key', () => {
    expect(
      historyCommandRequestSchemaV1.safeParse({
        contractVersion: 1,
        workspaceId: 'workspace_1',
        command: commandIdentity,
        expectedRevision: 0,
        idempotencyKey: 'request-key-0001',
        payload: { cardId: 'card_1', title: 'Ship' },
      }).success,
    ).toBe(true);
  });

  it('rejects unsupported command contracts, client patches, and unknown fields', () => {
    const base = {
      contractVersion: 1,
      workspaceId: 'workspace_1',
      command: commandIdentity,
      expectedRevision: 0,
      idempotencyKey: 'request-key-0001',
      payload: {},
    };

    expect(historyCommandRequestSchemaV1.safeParse({ ...base, contractVersion: 2 }).success).toBe(false);
    expect(
      historyCommandRequestSchemaV1.safeParse({
        ...base,
        payload: { $set: { title: 'unsafe' } },
      }).success,
    ).toBe(false);
    expect(
      historyCommandRequestSchemaV1.safeParse({
        ...base,
        payload: { patches: [] },
      }).success,
    ).toBe(false);
    expect(historyCommandRequestSchemaV1.safeParse({ ...base, arbitrary: true }).success).toBe(false);
  });

  it('limits total command payload size and top-level key count', () => {
    const base = {
      contractVersion: 1,
      workspaceId: 'workspace_1',
      command: commandIdentity,
      expectedRevision: 0,
      idempotencyKey: 'request-key-0001',
    };
    const tooManyKeys = Object.fromEntries(
      Array.from({ length: 65 }, (_, index) => [`key${index}`, index]),
    );
    expect(
      historyCommandRequestSchemaV1.safeParse({ ...base, payload: tooManyKeys }).success,
    ).toBe(false);
    expect(
      historyCommandRequestSchemaV1.safeParse({
        ...base,
        payload: { content: 'x'.repeat(65000) },
      }).success,
    ).toBe(false);
  });

  it('distinguishes an absent property from an explicitly null property', () => {
    expect(
      historyPatchSchemaV1.safeParse({
        scope: 'property',
        target: patch.target,
        path: ['description'],
        before: { present: false },
        after: { present: true, value: null },
      }).success,
    ).toBe(true);
    expect(
      historyPatchSchemaV1.safeParse({
        scope: 'property',
        target: patch.target,
        path: ['description'],
        before: { present: false, value: null },
        after: { present: true, value: null },
      }).success,
    ).toBe(false);
  });

  it('rejects unsafe paths, no-op patches, and unchanged duplicate targets in a recipe', () => {
    expect(
      historyPatchSchemaV1.safeParse({ ...patch, path: ['__proto__', 'polluted'] }).success,
    ).toBe(false);
    expect(
      historyPatchSchemaV1.safeParse({ ...patch, path: ['$set'] }).success,
    ).toBe(false);
    expect(
      historyPatchSchemaV1.safeParse({
        ...patch,
        after: { present: true, value: 'Plan' },
      }).success,
    ).toBe(false);
    expect(patchRecipeSchemaV1.safeParse({ patches: [patch, patch] }).success).toBe(false);
  });

  it('accepts bounded JSON values and rejects non-JSON and prototype-sensitive values', () => {
    expect(jsonValueSchemaV1.safeParse({ list: [null, true, 4, 'text'] }).success).toBe(true);
    expect(jsonValueSchemaV1.safeParse(Number.NaN).success).toBe(false);
    expect(jsonValueSchemaV1.safeParse({ $where: 'bad' }).success).toBe(false);
    expect(jsonValueSchemaV1.safeParse('x'.repeat(10001)).success).toBe(false);
    expect(jsonValueSchemaV1.safeParse(Array.from({ length: 1001 }, () => null)).success).toBe(false);
    let deeplyNested = null;
    for (let depth = 0; depth < 14; depth += 1) deeplyNested = { child: deeplyNested };
    expect(jsonValueSchemaV1.safeParse(deeplyNested).success).toBe(false);
  });

  it('accepts a registered command plan with declarative apply/undo/redo recipes', () => {
    expect(
      registeredCommandPlanSchemaV1.safeParse({
        command: commandIdentity,
        targets: [patch.target],
        summary: { label: 'Renamed card', detail: 'Plan → Ship' },
        apply: recipe,
        undo: { patches: [{ ...patch, before: patch.after, after: patch.before }] },
        redo: recipe,
      }).success,
    ).toBe(true);
  });

  it('rejects duplicate command targets and conflicting writes to the same target path', () => {
    const plan = {
      command: commandIdentity,
      targets: [patch.target, patch.target],
      summary: { label: 'Renamed card' },
      apply: recipe,
      undo: { patches: [{ ...patch, before: patch.after, after: patch.before }] },
      redo: recipe,
    };
    expect(registeredCommandPlanSchemaV1.safeParse(plan).success).toBe(false);
    expect(
      patchRecipeSchemaV1.safeParse({
        patches: [
          patch,
          { ...patch, before: { present: true, value: 'Ship' }, after: { present: true, value: 'Plan' } },
        ],
      }).success,
    ).toBe(false);
  });

  it('represents create -> Trash -> restore with generic resource and property recipes', () => {
    const noteTarget = { type: 'note', id: 'note_1' };
    const activeNote = {
      title: 'Interview notes',
      content: '',
      deletedAt: null,
    };
    const trashedAt = '2026-12-18T12:01:00.000Z';
    const notePlan = {
      command: { domain: 'notes', type: 'note.create', version: 1 },
      targets: [noteTarget],
      summary: { label: 'Created Interview notes' },
      apply: {
        patches: [
          {
            scope: 'resource',
            target: noteTarget,
            before: { present: false },
            after: { present: true, value: activeNote },
          },
        ],
      },
      undo: {
        patches: [
          {
            scope: 'property',
            target: noteTarget,
            path: ['deletedAt'],
            before: { present: true, value: null },
            after: { present: true, value: trashedAt },
          },
        ],
      },
      redo: {
        patches: [
          {
            scope: 'property',
            target: noteTarget,
            path: ['deletedAt'],
            before: { present: true, value: trashedAt },
            after: { present: true, value: null },
          },
        ],
      },
    };
    expect(registeredCommandPlanSchemaV1.safeParse(notePlan).success).toBe(true);
    expect(notePlan.apply.patches[0].before).toEqual({ present: false });
    expect(notePlan.undo.patches[0].after.value).toBe(trashedAt);
    expect(notePlan.redo.patches[0].after.value).toBeNull();
  });

  it('accepts a command event with advancing workspace revision', () => {
    expect(
      commandHistoryEventSchemaV1.safeParse({
        ...baseEvent,
        kind: 'command',
        command: commandIdentity,
        targets: [patch.target],
        summary: { label: 'Renamed card' },
        idempotencyKey: 'request-key-0001',
        apply: recipe,
        undo: { patches: [{ ...patch, before: patch.after, after: patch.before }] },
        redo: recipe,
      }).success,
    ).toBe(true);
  });

  it('rejects command events whose revision does not advance exactly once', () => {
    const result = commandHistoryEventSchemaV1.safeParse({
      ...baseEvent,
      revisionAfter: 9,
      kind: 'command',
      command: commandIdentity,
      targets: [patch.target],
      summary: { label: 'Renamed card' },
      idempotencyKey: 'request-key-0001',
      apply: recipe,
      undo: recipe,
      redo: recipe,
    });
    expect(result.success).toBe(false);
  });

  it('accepts append-only undo/redo transition events and references their command event', () => {
    expect(
      transitionHistoryEventSchemaV1.safeParse({
        ...baseEvent,
        kind: 'undo',
        targetEventId: 'event_2',
        idempotencyKey: 'transition-key-0001',
        applied: recipe,
      }).success,
    ).toBe(true);
    expect(
      historyEventSchemaV1.safeParse({
        ...baseEvent,
        kind: 'redo',
        targetEventId: 'event_2',
        idempotencyKey: 'transition-key-0002',
        applied: recipe,
      }).success,
    ).toBe(true);
    expect(
      historyTransitionRequestSchemaV1.safeParse({
        contractVersion: 1,
        workspaceId: 'workspace_1',
        expectedRevision: 2,
        idempotencyKey: 'transition-key-0001',
      }).success,
    ).toBe(true);
  });

  it('requires idempotency keys on transition events and validates stored receipts', () => {
    const validUndo = {
      ...baseEvent,
      kind: 'undo',
      targetEventId: 'event_2',
      idempotencyKey: 'transition-key-0001',
      applied: recipe,
    };
    expect(transitionHistoryEventSchemaV1.safeParse({ ...validUndo, idempotencyKey: undefined }).success)
      .toBe(false);
    expect(
      historyEventSchemaV1.safeParse({
        ...validUndo,
        idempotencyKey: 'transition-key-0001',
        requestHash: 'a'.repeat(64),
      }).success,
    ).toBe(false);

    const receipt = {
      receiptVersion: 1,
      workspaceId: 'workspace_1',
      actorId: 'user_1',
      idempotencyKey: 'transition-key-0001',
      requestHash: 'a'.repeat(64),
      createdAt: '2026-12-18T12:00:00.000Z',
      response: { status: 200, body: { revision: 3 } },
    };
    expect(historyIdempotencyReceiptSchemaV1.safeParse(receipt).success).toBe(true);
    expect(
      historyIdempotencyReceiptSchemaV1.safeParse({
        ...receipt,
        requestHash: 'not-a-hash',
      }).success,
    ).toBe(false);
    expect(
      historyIdempotencyReceiptSchemaV1.safeParse({
        ...receipt,
        response: { status: 500, body: {} },
      }).success,
    ).toBe(false);
  });

  it('rejects malformed revisions, identifiers, idempotency keys, and unknown event versions', () => {
    expect(
      historyTransitionRequestSchemaV1.safeParse({
        contractVersion: 1,
        workspaceId: 'workspace_1',
        expectedRevision: -1,
        idempotencyKey: 'short',
      }).success,
    ).toBe(false);
    expect(
      historyTransitionRequestSchemaV1.safeParse({
        contractVersion: 1,
        workspaceId: 'workspace_1',
        expectedRevision: 1,
        idempotencyKey: 'bad key with spaces',
      }).success,
    ).toBe(false);
    expect(
      historyEventSchemaV1.safeParse({
        ...baseEvent,
        eventVersion: 2,
        kind: 'undo',
        targetEventId: 'event_2',
        idempotencyKey: 'transition-key-0001',
        applied: recipe,
      }).success,
    ).toBe(false);
    expect(
      transitionHistoryEventSchemaV1.safeParse({
        ...baseEvent,
        revisionAfter: 5,
        kind: 'undo',
        targetEventId: 'event_2',
        idempotencyKey: 'transition-key-0001',
        applied: recipe,
      }).success,
    ).toBe(false);
  });
});
