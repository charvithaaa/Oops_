import { isDeepStrictEqual } from 'node:util';
import { historyEventSchemaV1 } from '../contracts/history.js';
import { HistoryCoreError } from './errors.js';

export function createHistoryState(workspaceId) {
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
    throw new HistoryCoreError('INVALID_WORKSPACE', 'History state requires a workspace ID');
  }
  return {
    workspaceId,
    revision: 0,
    sequence: 0,
    applied: [],
    redo: [],
    commands: new Map(),
    eventIds: new Set(),
  };
}

function invalidLog(message, details) {
  return new HistoryCoreError('INVALID_HISTORY_LOG', message, details);
}

function requireRecipeMatches(actual, expected, event) {
  if (!isDeepStrictEqual(actual, expected)) {
    throw invalidLog('Transition recipe does not match the target command recipe', {
      eventId: event.id,
      targetEventId: event.targetEventId,
    });
  }
}

export function reduceHistoryEvent(currentState, inputEvent) {
  const event = historyEventSchemaV1.parse(inputEvent);
  if (!currentState || !(currentState.commands instanceof Map) || !(currentState.eventIds instanceof Set)) {
    throw new HistoryCoreError('INVALID_STATE', 'History state was not created by createHistoryState');
  }
  if (event.workspaceId !== currentState.workspaceId) {
    throw invalidLog('Event belongs to a different workspace', { eventId: event.id });
  }
  if (currentState.eventIds.has(event.id)) {
    throw invalidLog('Event ID has already been applied', { eventId: event.id });
  }
  if (event.sequence !== currentState.sequence + 1) {
    throw invalidLog('Event sequence is not contiguous', {
      expected: currentState.sequence + 1,
      actual: event.sequence,
    });
  }
  if (
    event.revisionBefore !== currentState.revision ||
    event.revisionAfter !== currentState.revision + 1
  ) {
    throw invalidLog('Event revision does not continue the workspace history', {
      expectedBefore: currentState.revision,
      actualBefore: event.revisionBefore,
      actualAfter: event.revisionAfter,
    });
  }

  const next = {
    ...currentState,
    revision: event.revisionAfter,
    sequence: event.sequence,
    applied: [...currentState.applied],
    redo: [...currentState.redo],
    commands: new Map(currentState.commands),
    eventIds: new Set(currentState.eventIds),
  };

  if (event.kind === 'command') {
    next.commands.set(event.id, event);
    next.applied.push(event.id);
    next.redo = [];
  } else {
    const target = next.commands.get(event.targetEventId);
    if (!target) {
      throw invalidLog('Transition target is not a known command event', {
        eventId: event.id,
        targetEventId: event.targetEventId,
      });
    }

    if (event.kind === 'undo') {
      if (next.applied.at(-1) !== event.targetEventId) {
        throw invalidLog('Undo target is not the latest applied command', {
          eventId: event.id,
          targetEventId: event.targetEventId,
        });
      }
      requireRecipeMatches(event.applied, target.undo, event);
      next.applied.pop();
      next.redo.push(event.targetEventId);
    } else {
      if (next.redo.at(-1) !== event.targetEventId) {
        throw invalidLog('Redo target is not the latest undone command', {
          eventId: event.id,
          targetEventId: event.targetEventId,
        });
      }
      requireRecipeMatches(event.applied, target.redo, event);
      next.redo.pop();
      next.applied.push(event.targetEventId);
    }
  }

  next.eventIds.add(event.id);
  return next;
}

export function rebuildHistoryState(workspaceId, events) {
  if (!Array.isArray(events)) {
    throw new HistoryCoreError('INVALID_EVENTS', 'History replay requires an ordered event array');
  }
  return events.reduce(reduceHistoryEvent, createHistoryState(workspaceId));
}

export function historyStateView(state) {
  return {
    workspaceId: state.workspaceId,
    revision: state.revision,
    sequence: state.sequence,
    canUndo: state.applied.length > 0,
    canRedo: state.redo.length > 0,
    nextUndoEventId: state.applied.at(-1) ?? null,
    nextRedoEventId: state.redo.at(-1) ?? null,
  };
}
