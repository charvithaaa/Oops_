import { describe, expect, it } from 'vitest';
import { historyStateView, rebuildHistoryState, reduceHistoryEvent } from './state.js';

const target = { type: 'card', id: 'card_1' };
const apply = {
  patches: [
    {
      scope: 'property',
      target,
      path: ['title'],
      before: { present: true, value: 'Plan' },
      after: { present: true, value: 'Ship' },
    },
  ],
};
const undo = {
  patches: [
    {
      ...apply.patches[0],
      before: apply.patches[0].after,
      after: apply.patches[0].before,
    },
  ],
};
const command = {
  eventVersion: 1,
  id: 'event_1',
  workspaceId: 'workspace_1',
  sequence: 1,
  actorId: 'user_1',
  createdAt: '2026-12-18T12:00:00.000Z',
  revisionBefore: 0,
  revisionAfter: 1,
  kind: 'command',
  command: { domain: 'board', type: 'card.rename', version: 1 },
  targets: [target],
  summary: { label: 'Renamed to Ship' },
  idempotencyKey: 'command-key-0001',
  apply,
  undo,
  redo: apply,
};

function transition(kind, targetEventId, sequence, revisionBefore, applied, id) {
  return {
    eventVersion: 1,
    id,
    workspaceId: 'workspace_1',
    sequence,
    actorId: 'user_1',
    createdAt: `2026-12-18T12:0${sequence}:00.000Z`,
    revisionBefore,
    revisionAfter: revisionBefore + 1,
    kind,
    targetEventId,
    idempotencyKey: `transition-key-${String(sequence).padStart(4, '0')}`,
    applied,
  };
}

describe('generic append-only history state', () => {
  it('reduces commands and undo/redo transitions into workspace stacks', () => {
    const events = [
      command,
      transition('undo', 'event_1', 2, 1, undo, 'event_2'),
      transition('redo', 'event_1', 3, 2, apply, 'event_3'),
    ];
    const state = rebuildHistoryState('workspace_1', events);

    expect(historyStateView(state)).toEqual({
      workspaceId: 'workspace_1',
      revision: 3,
      sequence: 3,
      canUndo: true,
      canRedo: false,
      nextUndoEventId: 'event_1',
      nextRedoEventId: null,
    });
  });

  it('clears only the redo branch when a new command follows undo', () => {
    const secondCommand = {
      ...command,
      id: 'event_3',
      sequence: 3,
      revisionBefore: 2,
      revisionAfter: 3,
      summary: { label: 'Another change' },
      idempotencyKey: 'command-key-0002',
    };
    const state = rebuildHistoryState('workspace_1', [
      command,
      transition('undo', 'event_1', 2, 1, undo, 'event_2'),
      secondCommand,
    ]);

    expect(state.applied).toEqual(['event_3']);
    expect(state.redo).toEqual([]);
    expect(historyStateView(state).canRedo).toBe(false);
  });

  it('rebuilds deterministic history state from the append-only event log', () => {
    const events = [
      command,
      transition('undo', 'event_1', 2, 1, undo, 'event_2'),
    ];
    const first = rebuildHistoryState('workspace_1', events);
    const second = rebuildHistoryState('workspace_1', events);

    expect(historyStateView(first)).toEqual(historyStateView(second));
    expect(first.applied).toEqual(second.applied);
    expect(first.redo).toEqual(second.redo);
  });

  it('rejects non-contiguous sequence, revision mismatch, duplicate IDs, and wrong workspace', () => {
    expect(() =>
      rebuildHistoryState('workspace_1', [{ ...command, sequence: 2 }]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
    expect(() =>
      rebuildHistoryState('workspace_1', [{ ...command, revisionBefore: 1, revisionAfter: 2 }]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
    expect(() =>
      rebuildHistoryState('workspace_1', [command, { ...command, sequence: 2, revisionBefore: 1, revisionAfter: 2 }]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
    expect(() =>
      rebuildHistoryState('workspace_2', [command]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
  });

  it('rejects wrong undo/redo stack targets and transition recipes', () => {
    expect(() =>
      rebuildHistoryState('workspace_1', [
        command,
        transition('undo', 'unknown_event', 2, 1, undo, 'event_2'),
      ]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
    expect(() =>
      rebuildHistoryState('workspace_1', [
        command,
        transition('undo', 'event_1', 2, 1, apply, 'event_2'),
      ]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
    expect(() =>
      rebuildHistoryState('workspace_1', [
        command,
        transition('undo', 'event_1', 2, 1, undo, 'event_2'),
        transition('redo', 'event_1', 3, 2, undo, 'event_3'),
      ]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
  });

  it('does not mutate the source state when reduction fails', () => {
    const initial = rebuildHistoryState('workspace_1', [command]);
    expect(() =>
      reduceHistoryEvent(
        initial,
        transition('undo', 'wrong_target', 2, 1, undo, 'event_2'),
      ),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_HISTORY_LOG' }));
    expect(initial.applied).toEqual(['event_1']);
    expect(initial.redo).toEqual([]);
    expect(initial.sequence).toBe(1);
  });
});
