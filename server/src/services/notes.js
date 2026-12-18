import mongoose from 'mongoose';
import { Note } from '../models/note.js';
import { HttpError } from '../middleware/errors.js';
import { snapshotNote, withUserActionTransaction } from './action-transactions.js';

const defaultLimit = 20;

export function noteViewForHistory(note) {
  return {
    id: note._id.toString(),
    title: note.title,
    content: note.content,
    deletedAt: note.deletedAt ?? null,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    version: note.__v,
  };
}

function encodeCursor(note) {
  return Buffer.from(
    JSON.stringify({ updatedAt: new Date(note.updatedAt).toISOString(), id: note._id.toString() }),
  ).toString('base64url');
}

function decodeCursor(cursor) {
  if (!cursor) return null;

  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      typeof value.updatedAt !== 'string' ||
      Number.isNaN(Date.parse(value.updatedAt)) ||
      typeof value.id !== 'string' ||
      !/^[0-9a-f]{24}$/i.test(value.id)
    ) {
      throw new Error('Invalid cursor shape');
    }
    return { updatedAt: new Date(value.updatedAt), id: new mongoose.Types.ObjectId(value.id) };
  } catch {
    throw new HttpError(400, 'INVALID_CURSOR', 'The notes cursor is invalid');
  }
}

function cursorFilter(cursor) {
  if (!cursor) return undefined;
  return [
    { updatedAt: { $lt: cursor.updatedAt } },
    { updatedAt: cursor.updatedAt, _id: { $lt: cursor.id } },
  ];
}

export async function listNotes(userId, options = {}) {
  const { cursor: encodedCursor, limit = defaultLimit, includeDeleted = false } = options;
  const cursor = decodeCursor(encodedCursor);
  const filter = { userId };
  if (!includeDeleted) filter.deletedAt = null;
  const cursorConditions = cursorFilter(cursor);
  if (cursorConditions) filter.$or = cursorConditions;

  const records = await Note.find(filter)
    .sort({ updatedAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = records.length > limit;
  const notes = records.slice(0, limit);
  return {
    notes: notes.map(noteViewForHistory),
    nextCursor: hasMore ? encodeCursor(notes[notes.length - 1]) : null,
  };
}

export async function createNote(userId, input) {
  return withUserActionTransaction(userId, async (session) => {
    const note = new Note({ userId, title: input.title, content: input.content });
    await note.save({ session });
    return {
      kind: 'create',
      targetNoteId: note._id,
      before: null,
      after: snapshotNote(note),
      result: noteViewForHistory(note),
    };
  });
}

export async function getNote(userId, noteId) {
  const note = await Note.findOne({ _id: noteId, userId, deletedAt: null }).lean();
  if (!note) throw new HttpError(404, 'NOT_FOUND', 'Note not found');
  return noteViewForHistory(note);
}

export async function updateNote(userId, noteId, input) {
  return withUserActionTransaction(userId, async (session) => {
    const note = await Note.findOne({ _id: noteId, userId, deletedAt: null }).session(session);
    if (!note) throw new HttpError(404, 'NOT_FOUND', 'Note not found');
    if (note.__v !== input.version) {
      throw new HttpError(409, 'STALE_NOTE_VERSION', 'Note changed since it was last read');
    }

    const before = snapshotNote(note);
    if (input.title !== undefined) note.title = input.title;
    if (input.content !== undefined) note.content = input.content;
    try {
      await note.save({ session });
    } catch (error) {
      if (error instanceof mongoose.Error.VersionError) {
        throw new HttpError(409, 'STALE_NOTE_VERSION', 'Note changed since it was last read');
      }
      throw error;
    }
    return {
      kind: 'update',
      targetNoteId: note._id,
      before,
      after: snapshotNote(note),
      result: noteViewForHistory(note),
    };
  });
}

export async function deleteNote(userId, noteId) {
  return withUserActionTransaction(userId, async (session) => {
    const note = await Note.findOne({ _id: noteId, userId, deletedAt: null }).session(session);
    if (!note) throw new HttpError(404, 'NOT_FOUND', 'Note not found');

    const before = snapshotNote(note);
    note.deletedAt = new Date();
    await note.save({ session });
    return {
      kind: 'delete',
      targetNoteId: note._id,
      before,
      after: snapshotNote(note),
      result: noteViewForHistory(note),
    };
  });
}

export async function restoreNote(userId, noteId) {
  return withUserActionTransaction(userId, async (session) => {
    const note = await Note.findOne({ _id: noteId, userId, deletedAt: { $ne: null } }).session(session);
    if (!note) throw new HttpError(404, 'NOT_FOUND', 'Note not found');

    const before = snapshotNote(note);
    note.deletedAt = null;
    await note.save({ session });
    return {
      kind: 'restore',
      targetNoteId: note._id,
      before,
      after: snapshotNote(note),
      result: noteViewForHistory(note),
    };
  });
}
