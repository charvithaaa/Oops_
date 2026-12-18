import mongoose from 'mongoose';

const historyStackEntrySchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    stack: { type: String, enum: ['undo', 'redo'], required: true, immutable: true },
    eventId: { type: String, required: true, immutable: true, maxlength: 128 },
    previousEntryId: { type: mongoose.Schema.Types.ObjectId, default: null, immutable: true },
    projectionVersion: { type: Number, required: true, min: 0, immutable: true },
  },
  { versionKey: false, timestamps: { createdAt: true, updatedAt: false } },
);

historyStackEntrySchema.index({ workspaceId: 1, stack: 1, _id: 1 });
historyStackEntrySchema.index(
  { workspaceId: 1, stack: 1, eventId: 1, projectionVersion: 1 },
  { unique: true },
);

export const HistoryStackEntry =
  mongoose.models.HistoryStackEntry ??
  mongoose.model('HistoryStackEntry', historyStackEntrySchema);
