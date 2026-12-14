import httpStatus from 'http-status';
import { IMemberCreate } from './member.interface';
import Member from './member.models';
import QueryBuilder from '../../core/builder/QueryBuilder';
import { emitToUser } from '../../utils/socket';
import AppError from '../../error/AppError';
import { User } from '../user/user.models';
import { Login_With } from '../user/user.constants';
import { notificationQueue } from '../../redis';
import { modeType } from '../notification/notification.interface';
import { Types, isValidObjectId } from 'mongoose';
import {
  canManageFamilyMembers,
  isFamilyAdmin,
  normalizeMemberRole,
} from '../../utils/familyAccess';
import {
  issueInviteTokenForUser,
  sendAnydayMemberInviteEmail,
} from './member.inviteEmail';

const mapMembershipItem = (doc: any) => {
  const plain = doc?.toObject ? doc.toObject() : doc;
  const memberUser = plain?.member || {};
  const passwordPending = Boolean(memberUser?.needsPasswordChange);

  // Prefer explicit status. Old rows without status derive from invite flags.
  // If status was left at schema default "pending" but the user already finished
  // password setup, treat them as active.
  // The stored status is the truth: a membership becomes active only when
  // the invite is accepted (password set, or sign-in by an existing account).
  // Only very old rows without a status fall back to the password flag.
  let status: 'pending' | 'active';
  if (plain?.status === 'active' || plain?.status === 'pending') {
    status = plain.status;
  } else {
    status = passwordPending ? 'pending' : 'active';
  }

  return {
    ...plain,
    role: plain?.role === 'member_admin' ? 'member_admin' : 'user',
    status,
    member: memberUser
      ? {
          ...memberUser,
          // Family role from the membership, never the platform role.
          role: plain?.role === 'member_admin' ? 'member_admin' : 'user',
          needsPasswordChange: status === 'pending' ? true : false,
        }
      : memberUser,
  };
};

const POPULATE_MEMBER = [
  { path: 'user', select: '_id name email phoneNumber profile' },
  {
    path: 'member',
    select: '_id name email phoneNumber profile needsPasswordChange',
  },
];

/**
 * Invite a member to `payload.user`'s calendar. The caller must be that Owner
 * or an active Admin of it. An Admin can only invite regular members.
 */
const createMember = async (payload: IMemberCreate, actorId: string) => {
  const ownerId = String(payload.user || '');
  if (!isValidObjectId(ownerId)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid calendar owner');
  }
  if (!(await canManageFamilyMembers(ownerId, actorId))) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only the calendar owner or an admin can invite members',
    );
  }

  let membershipRole = normalizeMemberRole(payload.role || 'user');
  if (!membershipRole) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Role must be user or admin');
  }
  // Admins cannot grant Admin.
  if (ownerId !== actorId) membershipRole = 'user';

  const owner = await User.findById(ownerId);
  if (!owner || owner.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Owner not found');
  }

  payload.email = String(payload.email).trim().toLowerCase();
  const existingUser = await User.isUserExist(payload.email);

  if (existingUser) {
    if (existingUser._id.toString() === ownerId) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        'You cannot invite yourself as a member',
      );
    }

    const existingMember = await Member.findOne({
      user: ownerId,
      member: existingUser._id,
    });
    if (existingMember) {
      throw new AppError(
        httpStatus.CONFLICT,
        'This member is already assigned to this user',
      );
    }

    const member = await Member.create({
      user: ownerId,
      member: existingUser._id,
      role: membershipRole,
      status: 'pending',
      activatedAt: null,
    });

    // An account that already signs in joins by signing in; we never force a
    // password reset on it (that could lock a real user out). Only accounts
    // that never set a password get a set-password token.
    const hasLogin =
      Boolean(existingUser.password) ||
      [Login_With.google, Login_With.apple].includes(
        existingUser.loginWth as Login_With,
      );
    const { token } = hasLogin
      ? { token: null as string | null }
      : await issueInviteTokenForUser(
          existingUser._id.toString(),
          existingUser.email,
        );

    const isSocial = [Login_With.google, Login_With.apple].includes(
      existingUser.loginWth as Login_With,
    );

    try {
      await sendAnydayMemberInviteEmail({
        to: existingUser.email,
        memberName: existingUser.name || payload.name,
        inviterName: owner.name,
        inviteToken: token,
        isSocialAccount: isSocial || hasLogin,
      });
    } catch (err) {
      console.error('Member invite email delivery failed:', err);
    }

    // In-app notice for invitee (not the owner-joined notification).
    await notificationQueue.add('send_notification', {
      receiver: existingUser._id,
      message: 'Anyday invitation',
      description: `${owner.name} invited you to their Anyday calendar.`,
      refference: member._id,
      model_type: modeType.Member,
      type: 'member_invited',
      dedupeKey: `member-invited:${member._id}`,
    });

    return mapMembershipItem(
      await Member.findById(member._id).populate(POPULATE_MEMBER),
    );
  }

  const userCreate = await User.create({
    name: payload.name,
    email: payload.email,
    role: 'user',
    needsPasswordChange: true,
    temporaryPasswordExpiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
    'verification.status': true,
    expireAt: null,
    loginWth: Login_With.credentials,
  });

  if (!userCreate) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Failed to create user for member',
    );
  }

  const result = await Member.create({
    user: ownerId,
    member: userCreate._id,
    role: membershipRole,
    status: 'pending',
    activatedAt: null,
  });

  const { token } = await issueInviteTokenForUser(
    userCreate._id.toString(),
    payload.email,
  );

  try {
    await sendAnydayMemberInviteEmail({
      to: payload.email,
      memberName: payload.name,
      inviterName: owner.name,
      inviteToken: token,
    });
  } catch (err) {
    console.error('Member invite email delivery failed:', err);
  }

  return mapMembershipItem(
    await Member.findById(result._id).populate(POPULATE_MEMBER),
  );
};

const resendInvite = async (id: string, actorId: string) => {
  if (!isValidObjectId(id)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid member ID');
  }

  const membership = await Member.findById(id);
  if (!membership) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member not found');
  }

  if (!(await canManageFamilyMembers(membership.user.toString(), actorId))) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only the calendar owner or an admin can resend invites',
    );
  }

  if (membership.status === 'active') {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'This member has already accepted the invite',
    );
  }

  const memberUser = await User.findById(membership.member).select(
    '+password name email loginWth isDeleted',
  );
  if (!memberUser || memberUser.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member user not found');
  }

  const owner = await User.findById(membership.user);
  if (!owner) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member owner not found');
  }

  const isSocial = [Login_With.google, Login_With.apple].includes(
    memberUser.loginWth as Login_With,
  );
  const hasLogin = Boolean(memberUser.password) || isSocial;

  // A new invite token replaces (invalidates) the previous one.
  let token: string | null = null;
  let expiresAt: Date | null = null;
  if (!hasLogin) {
    const issued = await issueInviteTokenForUser(
      memberUser._id.toString(),
      memberUser.email,
    );
    token = issued.token;
    expiresAt = issued.expiresAt;
  }

  await sendAnydayMemberInviteEmail({
    to: memberUser.email,
    memberName: memberUser.name,
    inviterName: owner.name,
    inviteToken: token,
    isSocialAccount: hasLogin,
  });

  return {
    memberId: id,
    email: memberUser.email,
    status: 'pending',
    inviteExpiresAt: expiresAt,
  };
};

/** Owner-only: set a member's family role on the Owner's calendar. */
const updateMemberRole = async (
  id: string,
  actorId: string,
  requestedRole: string,
) => {
  if (!isValidObjectId(id)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid member ID');
  }
  const role = normalizeMemberRole(requestedRole);
  if (!role) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Role must be member_admin or user',
    );
  }

  const membership = await Member.findById(id);
  if (!membership) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member not found');
  }

  if (membership.user.toString() !== actorId) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only the calendar owner can change roles',
    );
  }
  if (membership.member.toString() === membership.user.toString()) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Cannot change the owner role');
  }

  const memberUser = await User.findById(membership.member).select(
    'isDeleted needsPasswordChange',
  );
  if (!memberUser || memberUser.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member user not found');
  }

  membership.role = role;
  await membership.save();

  // Their app re-reads my-profile (familyMemberships) on this signal.
  emitToUser(String(membership.member), `membership::${membership.member}`, {
    membershipId: String(membership._id),
    calendarOwnerId: String(membership.user),
    role,
  });

  return {
    _id: membership._id,
    id: membership._id,
    role,
    status: membership.status === 'pending' ? 'pending' : 'active',
  };
};

/**
 * Members of one calendar. Default: the caller's own calendar. With
 * `?user=<ownerId>` an active Admin of that Owner gets the Owner's list.
 */
const getAllMember = async (query: Record<string, any>, actorId: string) => {
  const requestedOwner = query?.user ? String(query.user) : actorId;
  if (requestedOwner !== actorId && !(await isFamilyAdmin(requestedOwner, actorId))) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'You cannot view this calendar\'s members',
    );
  }
  if (!isValidObjectId(requestedOwner)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid calendar owner');
  }

  const { page, limit, sort } = query || {};
  const memberModel = new QueryBuilder(
    Member.find({ user: new Types.ObjectId(requestedOwner) }).populate(
      POPULATE_MEMBER,
    ),
    { ...(page ? { page } : {}), ...(limit ? { limit } : {}), ...(sort ? { sort } : {}) },
  )
    .paginate()
    .sort();

  const data = await memberModel.modelQuery;
  const meta = await memberModel.countTotal();

  return {
    data: data.map(mapMembershipItem),
    meta,
  };
};

const getMemberById = async (id: string, actorId: string) => {
  if (!isValidObjectId(id)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid member ID');
  }
  const result = await Member.findById(id).populate(POPULATE_MEMBER);
  if (!result) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member not found!');
  }
  const ownerId = String((result.user as any)?._id ?? result.user);
  const memberId = String((result.member as any)?._id ?? result.member);
  if (
    actorId !== ownerId &&
    actorId !== memberId &&
    !(await isFamilyAdmin(ownerId, actorId))
  ) {
    throw new AppError(httpStatus.FORBIDDEN, 'You cannot view this member');
  }
  return mapMembershipItem(result);
};

/** Owner (or an Admin, for regular members only) removes someone. */
const deleteMember = async (id: string, actorId: string) => {
  if (!isValidObjectId(id)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid member ID');
  }
  const membership = await Member.findById(id);
  if (!membership) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Failed to delete member');
  }
  const ownerId = membership.user.toString();
  const isOwner = ownerId === actorId;
  if (!isOwner) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only the calendar owner can remove members',
    );
  }
  await Member.findByIdAndDelete(id);
  emitToUser(String(membership.member), `membership::${membership.member}`, {
    membershipId: String(membership._id),
    calendarOwnerId: ownerId,
    removed: true,
  });
  return membership;
};

export const memberService = {
  resendInvite,
  createMember,
  updateMemberRole,
  getAllMember,
  getMemberById,
  deleteMember,
};
