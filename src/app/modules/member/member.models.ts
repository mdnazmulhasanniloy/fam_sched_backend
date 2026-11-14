import { model, Schema, Types } from 'mongoose';
import { IMember, IMemberModules } from './member.interface';

const memberSchema = new Schema<IMember>(
  {
    user: {
      type: Types.ObjectId,
      required: true,
      ref: 'User',
    },
    member: {
      type: Types.ObjectId,
      required: true,
      ref: 'User',
    },
    status: {
      type: String,
      enum: ['pending', 'active'],
      default: 'pending',
    },
    activatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

memberSchema.index({ user: 1, member: 1 }, { unique: true });

const Member = model<IMember, IMemberModules>('Member', memberSchema);
export default Member;
