import mongoose from 'mongoose';

const historyIdempotencyReceiptSchema = new mongoose.Schema(
  {
    receiptVersion: { type: Number, required: true, immutable: true },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    idempotencyKey: { type: String, required: true, immutable: true, maxlength: 128 },
    requestHash: { type: String, required: true, immutable: true, match: /^[0-9a-f]{64}$/ },
    createdAt: { type: Date, required: true, immutable: true },
    response: { type: mongoose.Schema.Types.Mixed, required: true, immutable: true },
  },
  { versionKey: false, timestamps: false },
);

historyIdempotencyReceiptSchema.index(
  { workspaceId: 1, actorId: 1, idempotencyKey: 1 },
  { unique: true },
);

export const HistoryIdempotencyReceipt =
  mongoose.models.HistoryIdempotencyReceipt ??
  mongoose.model('HistoryIdempotencyReceipt', historyIdempotencyReceiptSchema);
