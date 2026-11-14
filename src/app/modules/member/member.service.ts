import httpStatus from 'http-status';
import { IMember, IMemberCreate } from './member.interface';
import Member from './member.models';
import QueryBuilder from '../../core/builder/QueryBuilder';
import AppError from '../../error/AppError';
import { User } from '../user/user.models';
import { Login_With, USER_ROLE } from '../user/user.constants';
import { notificationQueue } from '../../redis';
import { modeType } from '../notification/notification.interface';
import { isValidObjectId } from 'mongoose';
import {
  FAMILY_MEMBER_ROLES,
  toApiMemberRole,
  toStoredUserRole,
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
  let status: 'pending' | 'active';
  if (plain?.status === 'active') {
    status = 'active';
  } else if (plain?.status === 'pending' && passwordPending) {
    status = 'pending';
  } else if (plain?.status === 'pending' && !passwordPending) {
    status = 'active';
  } else {
    status = passwordPending ? 'pending' : 'active';
  }

  return {
    ...plain,
    status,
    member: memberUser
      ? {
          ...memberUser,
          // Legacy "worker" is returned as member role "user".
          role: toApiMemberRole(memberUser.role),
          needsPasswordChange: status === 'pending' ? true : false,
        }
      : memberUser,
  };
};

const assertOwnerActor = (ownerId: string, actorId: string) => {
  if (ownerId !== actorId) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only the calendar owner can manage members',
    );
  }
};

const createMember = async (payload: IMemberCreate, actorRole?: string) => {
  const requestedRole = payload.role || 'user';
  if (requestedRole === ('owner' as string)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Role owner is not allowed');
  }
  if (!['user', 'admin'].includes(requestedRole)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Role must be user or admin');
  }
  if (requestedRole === 'admin' && actorRole && actorRole !== USER_ROLE.user) {
    // Family owners use role "user" on their account. Platform admins are separate.
  }

  const owner = await User.findById(payload.user);
  if (!owner || owner.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Owner not found');
  }
  if (owner.role !== USER_ROLE.user && owner.role !== USER_ROLE.admin) {
    // Allow owners who are still on user role (calendar owners).
  }

  const storedRole = toStoredUserRole(requestedRole as 'user' | 'admin');
  const existingUser = await User.isUserExist(payload.email);

  if (existingUser) {
    if (existingUser._id.toString() === payload.user) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        'You cannot invite yourself as a member',
      );
    }

    const existingMember = await Member.findOne({
      user: payload.user,
      member: existingUser._id,
    });
    if (existingMember) {
      throw new AppError(
        httpStatus.CONFLICT,
        'This member is already assigned to this user',
      );
    }

    await User.findByIdAndUpdate(existingUser._id, {
      $set: {
        role: storedRole,
        needsPasswordChange: true,
      },
    });

    const member = await Member.create({
      user: payload.user,
      member: existingUser._id,
      status: 'pending',
      activatedAt: null,
    });

    const { token } = await issueInviteTokenForUser(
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
        isSocialAccount: isSocial,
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
      await Member.findById(member._id).populate([
        { path: 'user', select: '_id name email phoneNumber profile role' },
        {
          path: 'member',
          select:
            '_id name email phoneNumber profile role needsPasswordChange',
        },
      ]),
    );
  }

  const userCreate = await User.create({
    name: payload.name,
    email: payload.email,
    role: storedRole,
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
    user: payload.user,
    member: userCreate._id,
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
    await Member.findById(result._id).populate([
      { path: 'user', select: '_id name email phoneNumber profile role' },
      {
        path: 'member',
        select: '_id name email phoneNumber profile role needsPasswordChange',
      },
    ]),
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

  assertOwnerActor(membership.user.toString(), actorId);

  if (membership.status === 'active') {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'This member has already accepted the invite',
    );
  }

  const memberUser = await User.findById(membership.member);
  if (!memberUser || memberUser.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member user not found');
  }

  const owner = await User.findById(membership.user);
  if (!owner) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member owner not found');
  }

  membership.status = 'pending';
  membership.activatedAt = null;
  await membership.save();

  await User.findByIdAndUpdate(memberUser._id, {
    $set: { needsPasswordChange: true },
  });

  const { token, expiresAt } = await issueInviteTokenForUser(
    memberUser._id.toString(),
    memberUser.email,
  );

  const isSocial = [Login_With.google, Login_With.apple].includes(
    memberUser.loginWth as Login_With,
  );

  await sendAnydayMemberInviteEmail({
    to: memberUser.email,
    memberName: memberUser.name,
    inviterName: owner.name,
    inviteToken: token,
    isSocialAccount: isSocial,
  });

  return {
    memberId: id,
    email: memberUser.email,
    status: 'pending',
    inviteExpiresAt: expiresAt,
  };
};

const updateMemberRole = async (
  id: string,
  actorId: string,
  role: 'admin' | 'user',
) => {
  if (!isValidObjectId(id)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Invalid member ID');
  }
  if (!['admin', 'user'].includes(role)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Role must be admin or user');
  }

  const membership = await Member.findById(id);
  if (!membership) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member not found');
  }

  assertOwnerActor(membership.user.toString(), actorId);

  if (membership.member.toString() === membership.user.toString()) {
    throw new AppError(httpStatus.FORBIDDEN, 'Cannot change the owner role');
  }

  const memberUser = await User.findById(membership.member);
  if (!memberUser || memberUser.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member user not found');
  }

  if (toApiMemberRole(memberUser.role) === FAMILY_MEMBER_ROLES.owner) {
    throw new AppError(httpStatus.FORBIDDEN, 'Cannot change the owner role');
  }

  await User.findByIdAndUpdate(memberUser._id, {
    $set: { role: toStoredUserRole(role) },
  });

  const passwordPending = Boolean(memberUser.needsPasswordChange);
  let status: 'pending' | 'active';
  if (membership.status === 'active') {
    status = 'active';
  } else if (membership.status === 'pending' && passwordPending) {
    status = 'pending';
  } else if (membership.status === 'pending' && !passwordPending) {
    status = 'active';
  } else {
    status = passwordPending ? 'pending' : 'active';
  }

  // Keep stored status aligned for older rows.
  if (membership.status !== status) {
    membership.status = status;
    if (status === 'active' && !membership.activatedAt) {
      membership.activatedAt = new Date();
    }
    await membership.save();
  }

  return {
    _id: membership._id,
    role,
    status,
  };
};

const getAllMember = async (query: Record<string, any>) => {
  const memberModel = new QueryBuilder(
    Member.find({}).populate([
      { path: 'user', select: '_id name email phoneNumber profile role' },
      {
        path: 'member',
        select: '_id name email phoneNumber profile role needsPasswordChange',
      },
    ]),
    query,
  )
    .search([''])
    .filter()
    .paginate()
    .sort()
    .fields();

  const data = await memberModel.modelQuery;
  const meta = await memberModel.countTotal();

  return {
    data: data.map(mapMembershipItem),
    meta,
  };
};

const getMemberById = async (id: string) => {
  const result = await Member.findById(id).populate([
    { path: 'user', select: '_id name email phoneNumber profile role' },
    {
      path: 'member',
      select: '_id name email phoneNumber profile role needsPasswordChange',
    },
  ]);
  if (!result) {
    throw new AppError(httpStatus.NOT_FOUND, 'Member not found!');
  }
  return mapMembershipItem(result);
};

const updateMember = async (id: string, payload: Partial<IMember>) => {
  const result = await Member.findByIdAndUpdate(id, payload, { new: true });
  if (!result) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Failed to update Member');
  }
  return result;
};

const deleteMember = async (id: string, actorId: string) => {
  const membership = await Member.findById(id);
  if (!membership) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Failed to delete member');
  }
  assertOwnerActor(membership.user.toString(), actorId);
  await Member.findByIdAndDelete(id);
  return membership;
};

export const memberService = {
  resendInvite,
  createMember,
  updateMemberRole,
  getAllMember,
  getMemberById,
  updateMember,
  deleteMember,
};
