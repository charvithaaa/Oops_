import mongoose from 'mongoose';

const historyEventSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, immutable: true, maxlength: 128 },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    sequence: { type: Number, required: true, min: 1, immutable: true },
    revisionBefore: { type: Number, required: true, min: 0, immutable: true },
    revisionAfter: { type: Number, required: true, min: 1, immutable: true },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    createdAt: { type: Date, required: true, immutable: true },
    eventVersion: { type: Number, required: true, immutable: true },
    kind: { type: String, enum: ['command', 'undo', 'redo'], required: true, immutable: true },
    command: { type: mongoose.Schema.Types.Mixed, default: undefined, immutable: true },
    targets: { type: [mongoose.Schema.Types.Mixed], default: undefined, immutable: true },
    summary: { type: mongoose.Schema.Types.Mixed, default: undefined, immutable: true },
    idempotencyKey: { type: String, required: true, immutable: true, maxlength: 128 },
    apply: { type: mongoose.Schema.Types.Mixed, default: undefined, immutable: true },
    undo: { type: mongoose.Schema.Types.Mixed, default: undefined, immutable: true },
    redo: { type: mongoose.Schema.Types.Mixed, default: undefined, immutable: true },
    targetEventId: { type: String, default: undefined, immutable: true },
    applied: { type: mongoose.Schema.Types.Mixed, default: undefined, immutable: true },
  },
  { versionKey: false, timestamps: false },
);

historyEventSchema.index({ workspaceId: 1, sequence: 1 }, { unique: true });
historyEventSchema.index({ workspaceId: 1, createdAt: -1, sequence: -1 });
historyEventSchema.index({ workspaceId: 1, eventId: 1 }, { unique: true });

export const HistoryEvent =
  mongoose.models.HistoryEvent ?? mongoose.model('HistoryEvent', historyEventSchema);
