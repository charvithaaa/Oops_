import mongoose from 'mongoose';

const snapshotSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, immutable: true },
    content: { type: String, default: '', immutable: true },
    deletedAt: { type: Date, default: null, immutable: true },
    createdAt: { type: Date, required: true, immutable: true },
    updatedAt: { type: Date, required: true, immutable: true },
    version: { type: Number, required: true, immutable: true },
  },
  { _id: false, id: false },
);

const actionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    sequence: { type: Number, required: true, min: 1, immutable: true },
    kind: {
      type: String,
      enum: ['create', 'update', 'delete', 'restore', 'undo', 'redo'],
      required: true,
      immutable: true,
    },
    targetNoteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Note',
      required: true,
      immutable: true,
    },
    targetActionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Action',
      default: null,
      immutable: true,
    },
    before: { type: snapshotSchema, default: null, immutable: true },
    after: { type: snapshotSchema, default: null, immutable: true },
    createdAt: { type: Date, default: Date.now, immutable: true },
  },
  { versionKey: false, timestamps: false },
);

actionSchema.index({ userId: 1, sequence: 1 }, { unique: true });
actionSchema.index({ userId: 1, createdAt: -1, sequence: -1 });
actionSchema.index({ userId: 1, targetNoteId: 1, sequence: 1 });

export const Action = mongoose.models.Action ?? mongoose.model('Action', actionSchema);
