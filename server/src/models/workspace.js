import mongoose from 'mongoose';

const workspaceSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    domain: { type: String, required: true, immutable: true, maxlength: 64 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    revision: { type: Number, required: true, min: 0, default: 0 },
    sequence: { type: Number, required: true, min: 0, default: 0 },
    projectionVersion: { type: Number, required: true, min: 0, default: 0 },
    undoHeadId: { type: mongoose.Schema.Types.ObjectId, default: null },
    redoHeadId: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true, optimisticConcurrency: true },
);

workspaceSchema.index({ ownerId: 1, updatedAt: -1, _id: -1 });

export const Workspace = mongoose.models.Workspace ?? mongoose.model('Workspace', workspaceSchema);
