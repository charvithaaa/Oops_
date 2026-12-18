import mongoose from 'mongoose';
import { User } from '../models/user.js';
import { Action } from '../models/action.js';
import { HttpError } from '../middleware/errors.js';

export function snapshotNote(note) {
  if (!note) return null;
  return {
    title: note.title,
    content: note.content,
    deletedAt: note.deletedAt ?? null,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    version: note.__v,
  };
}

export function toActionView(action) {
  return {
    id: action._id.toString(),
    sequence: action.sequence,
    kind: action.kind,
    targetNoteId: action.targetNoteId.toString(),
    targetActionId: action.targetActionId?.toString() ?? null,
    before: action.before,
    after: action.after,
    createdAt: action.createdAt,
  };
}

export async function withUserActionTransaction(userId, perform) {
  const session = await mongoose.startSession();
  let result;

  try {
    await session.withTransaction(async () => {
      const owner = await User.findOneAndUpdate(
        { _id: userId },
        { $inc: { historySequence: 1 } },
        { returnDocument: 'after', session },
      );
      if (!owner) throw new HttpError(404, 'NOT_FOUND', 'User not found');

      const change = await perform(session);
      await Action.create(
        [
          {
            userId,
            sequence: owner.historySequence,
            kind: change.kind,
            targetNoteId: change.targetNoteId,
            targetActionId: change.targetActionId ?? null,
            before: change.before,
            after: change.after,
          },
        ],
        { session },
      );
      result = change.result;
    });
    return result;
  } finally {
    await session.endSession();
  }
}
