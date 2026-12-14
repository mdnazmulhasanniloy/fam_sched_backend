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
    // Family role on THIS owner's calendar only. Never stored on the user.
    role: {
      type: String,
      enum: ['user', 'member_admin'],
      default: 'user',
    },
  },
  {
    timestamps: true,
  },
);

memberSchema.index({ user: 1, member: 1 }, { unique: true });
memberSchema.index({ member: 1, status: 1, role: 1 });

const Member = model<IMember, IMemberModules>('Member', memberSchema);
export default Member;
