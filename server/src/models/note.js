import mongoose from 'mongoose';

const noteSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 160,
    },
    content: {
      type: String,
      default: '',
      maxlength: 50000,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  },
);

noteSchema.index({ userId: 1, updatedAt: -1, _id: -1 });
noteSchema.index({ userId: 1, _id: 1 });

export const Note = mongoose.models.Note ?? mongoose.model('Note', noteSchema);
