import crypto from 'crypto';
import httpStatus from 'http-status';
import Member from './member.models';
import { User } from '../user/user.models';
import { notificationQueue } from '../../redis';
import { modeType } from '../notification/notification.interface';
import AppError from '../../error/AppError';

export const hashInviteToken = (token: string) =>
  crypto.createHash('sha256').update(token).digest('hex');

export const createInviteToken = () => crypto.randomBytes(32).toString('hex');

export const notifyOwnerMemberJoined = async ({
  membershipId,
  ownerId,
  memberName,
}: {
  membershipId: string;
  ownerId: string;
  memberName: string;
}) => {
  const dedupeKey = `member-joined:${membershipId}`;
  await notificationQueue.add('send_notification', {
    receiver: ownerId,
    message: 'Member joined',
    description: `${memberName} joined your Anyday calendar.`,
    refference: membershipId,
    model_type: modeType.Member,
    type: 'member_joined',
    dedupeKey,
  });
};

/**
 * Flip every pending membership for this user to active once,
 * notify each owner, and clear invite flags on the user.
 */
export const activatePendingMembershipsForUser = async (userId: string) => {
  const pending = await Member.find({
    member: userId,
    status: { $ne: 'active' },
  });

  if (!pending.length) {
    await User.findByIdAndUpdate(userId, {
      $set: {
        needsPasswordChange: false,
        temporaryPasswordExpiresAt: null,
        inviteTokenHash: null,
        inviteTokenExpiresAt: null,
        inviteTokenEmail: null,
      },
    });
    return [];
  }

  const memberUser = await User.findById(userId).select('name email');
  const activated: string[] = [];

  for (const membership of pending) {
    if (membership.status === 'active') continue;

    const updated = await Member.findOneAndUpdate(
      { _id: membership._id, status: { $ne: 'active' } },
      { $set: { status: 'active', activatedAt: new Date() } },
      { new: true },
    );
    if (!updated) continue;

    activated.push(String(updated._id));
    try {
      await notifyOwnerMemberJoined({
        membershipId: String(updated._id),
        ownerId: updated.user.toString(),
        memberName: memberUser?.name || memberUser?.email || 'A member',
      });
    } catch (err) {
      console.error('Owner join notification failed:', err);
    }
  }

  await User.findByIdAndUpdate(userId, {
    $set: {
      needsPasswordChange: false,
      temporaryPasswordExpiresAt: null,
      inviteTokenHash: null,
      inviteTokenExpiresAt: null,
      inviteTokenEmail: null,
    },
  });

  return activated;
};

export const assertInviteToken = async (token: string) => {
  if (!token) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invite token is required');
  }
  const hashed = hashInviteToken(token);
  const user = await User.findOne({
    inviteTokenHash: hashed,
    inviteTokenExpiresAt: { $gt: new Date() },
    isDeleted: { $ne: true },
  }).select('+password');

  if (!user) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Invite link is invalid or has expired',
    );
  }

  return user;
};
