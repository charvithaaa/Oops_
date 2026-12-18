import mongoose from 'mongoose';
import { Action } from '../models/action.js';
import { Note } from '../models/note.js';
import { HttpError } from '../middleware/errors.js';
import { snapshotNote, toActionView, withUserActionTransaction } from './action-transactions.js';
import { noteViewForHistory } from './notes.js';

const commandKinds = new Set(['create', 'update', 'delete', 'restore']);

function idOf(value) {
  return value?.toString();
}

function invalidHistory() {
  return new HttpError(409, 'INVALID_HISTORY', 'The action history cannot be applied');
}

export function foldHistory(actions) {
  const applied = [];
  const redo = [];
  const stateByNote = new Map();

  for (const action of actions) {
    const noteId = idOf(action.targetNoteId);
    if (commandKinds.has(action.kind)) {
      applied.push(action);
      redo.length = 0;
      stateByNote.set(noteId, action.after);
      continue;
    }

    if (action.kind === 'undo') {
      const command = applied.at(-1);
      if (!command || idOf(command._id) !== idOf(action.targetActionId)) throw invalidHistory();
      applied.pop();
      redo.push(command);
      stateByNote.set(noteId, action.after);
      continue;
    }

    if (action.kind === 'redo') {
      const command = redo.at(-1);
      if (!command || idOf(command._id) !== idOf(action.targetActionId)) throw invalidHistory();
      redo.pop();
      applied.push(command);
      stateByNote.set(noteId, action.after);
      continue;
    }

    throw invalidHistory();
  }

  return { applied, redo, stateByNote };
}

function dateValue(value) {
  return value == null ? null : new Date(value).getTime();
}

function stateMatches(note, expected) {
  if (!note || !expected) return false;
  const actual = snapshotNote(note);
  return (
    actual.title === expected.title &&
    actual.content === expected.content &&
    dateValue(actual.deletedAt) === dateValue(expected.deletedAt) &&
    dateValue(actual.createdAt) === dateValue(expected.createdAt) &&
    dateValue(actual.updatedAt) === dateValue(expected.updatedAt) &&
    actual.version === expected.version
  );
}

function commandSummary(action) {
  if (!action) return null;
  return {
    actionId: idOf(action._id),
    kind: action.kind,
    noteId: idOf(action.targetNoteId),
    title: action.after?.title ?? action.before?.title ?? null,
  };
}

function historyView(applied, redo) {
  return {
    canUndo: Boolean(applied.length),
    canRedo: Boolean(redo.length),
    nextUndo: commandSummary(applied.at(-1)),
    nextRedo: commandSummary(redo.at(-1)),
  };
}

export async function getHistory(userId) {
  const actions = await Action.find({ userId }).sort({ sequence: 1 }).lean();
  const { applied, redo } = foldHistory(actions);
  return historyView(applied, redo);
}

export async function applyHistoryTransition(userId, kind) {
  return withUserActionTransaction(userId, async (session) => {
    const actions = await Action.find({ userId }).session(session).sort({ sequence: 1 }).lean();
    const { applied, redo, stateByNote } = foldHistory(actions);
    const stack = kind === 'undo' ? applied : redo;
    const command = stack.at(-1);
    if (!command) {
      throw new HttpError(
        409,
        kind === 'undo' ? 'NOTHING_TO_UNDO' : 'NOTHING_TO_REDO',
        kind === 'undo' ? 'There is no action to undo' : 'There is no action to redo',
      );
    }

    const targetNoteId = command.targetNoteId;
    const expectedState = stateByNote.get(idOf(targetNoteId));
    const note = await Note.findOne({ _id: targetNoteId, userId }).session(session);
    if (!stateMatches(note, expectedState)) {
      throw new HttpError(409, 'STALE_HISTORY', 'The note changed outside the current history state');
    }

    const before = snapshotNote(note);
    const targetState = kind === 'undo' ? command.before : command.after;
    if (kind === 'undo' && command.kind === 'create') {
      note.deletedAt = new Date();
    } else {
      if (!targetState) throw invalidHistory();
      note.title = targetState.title;
      note.content = targetState.content;
      note.deletedAt = targetState.deletedAt;
    }

    try {
      await note.save({ session });
    } catch (error) {
      if (error instanceof mongoose.Error.VersionError) {
        throw new HttpError(409, 'STALE_HISTORY', 'The note changed outside the current history state');
      }
      throw error;
    }

    const after = snapshotNote(note);
    const nextApplied =
      kind === 'undo' ? applied.slice(0, -1) : [...applied, command];
    const nextRedo = kind === 'undo' ? [...redo, command] : redo.slice(0, -1);
    return {
      kind,
      targetNoteId,
      targetActionId: command._id,
      before,
      after,
      result: {
        history: historyView(nextApplied, nextRedo),
        note: noteViewForHistory(note),
        action: {
          kind,
          targetActionId: idOf(command._id),
        },
      },
    };
  });
}

function actionSummary(action) {
  return {
    id: idOf(action._id),
    sequence: action.sequence,
    kind: action.kind,
    targetNoteId: idOf(action.targetNoteId),
    targetActionId: idOf(action.targetActionId),
    title: action.after?.title ?? action.before?.title ?? null,
    createdAt: action.createdAt,
  };
}

export async function listActivity(userId, options) {
  const { cursor, limit, noteId, kind } = options;
  const filter = { userId };
  if (cursor) filter.sequence = { $lt: cursor };
  if (noteId) filter.targetNoteId = noteId;
  if (kind) filter.kind = kind;

  const actions = await Action.find(filter)
    .select('_id sequence kind targetNoteId targetActionId createdAt before.title after.title')
    .sort({ sequence: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = actions.length > limit;
  const page = actions.slice(0, limit);
  return {
    actions: page.map(actionSummary),
    nextCursor: hasMore ? String(page.at(-1).sequence) : null,
  };
}

export async function getActivity(userId, actionId) {
  const action = await Action.findOne({ _id: actionId, userId }).lean();
  if (!action) throw new HttpError(404, 'NOT_FOUND', 'Activity item not found');
  return toActionView(action);
}

export async function listNoteVersions(userId, noteId, options) {
  const note = await Note.findOne({ _id: noteId, userId }).select('_id').lean();
  if (!note) throw new HttpError(404, 'NOT_FOUND', 'Note not found');

  const filter = { userId, targetNoteId: noteId };
  if (options.cursor) filter.sequence = { $gt: options.cursor };
  const actions = await Action.find(filter)
    .sort({ sequence: 1 })
    .limit(options.limit + 1)
    .lean();
  const hasMore = actions.length > options.limit;
  const page = actions.slice(0, options.limit);
  return {
    versions: page.map(toActionView),
    nextCursor: hasMore ? String(page.at(-1).sequence) : null,
  };
}
