import mongoose from 'mongoose';

const workspaceResourceSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    resourceType: { type: String, required: true, immutable: true, maxlength: 96 },
    resourceId: { type: String, required: true, immutable: true, maxlength: 128 },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

workspaceResourceSchema.index(
  { workspaceId: 1, resourceType: 1, resourceId: 1 },
  { unique: true },
);
workspaceResourceSchema.index({ workspaceId: 1, _id: 1 });

export const WorkspaceResource =
  mongoose.models.WorkspaceResource ?? mongoose.model('WorkspaceResource', workspaceResourceSchema);
