import { Types } from 'mongoose';
import Member from '../modules/member/member.models';
import { User } from '../modules/user/user.models';
import { USER_ROLE } from '../modules/user/user.constants';

export const FAMILY_MEMBER_ROLES = {
  owner: 'owner',
  admin: 'admin',
  user: 'user',
} as const;

export type TFamilyMemberRole =
  (typeof FAMILY_MEMBER_ROLES)[keyof typeof FAMILY_MEMBER_ROLES];

export const toApiMemberRole = (role?: string | null): TFamilyMemberRole => {
  if (role === USER_ROLE.admin || role === FAMILY_MEMBER_ROLES.admin) {
    return FAMILY_MEMBER_ROLES.admin;
  }
  if (role === FAMILY_MEMBER_ROLES.owner) {
    return FAMILY_MEMBER_ROLES.owner;
  }
  // Legacy invited members used "worker"; treat as the member role "user".
  return FAMILY_MEMBER_ROLES.user;
};

export const toStoredUserRole = (role: 'admin' | 'user') =>
  role === 'admin' ? USER_ROLE.admin : USER_ROLE.user;

/** True for ordinary members, including legacy worker accounts. */
export const isMemberUserRole = (role?: string | null) =>
  toApiMemberRole(role) === FAMILY_MEMBER_ROLES.user;

/** Calendar owner = Member.user. Family admin = active membership with admin role. */
export const isFamilyOwner = async (ownerId: string, actorId: string) =>
  ownerId === actorId;

export const isFamilyAdmin = async (ownerId: string, actorId: string) => {
  if (ownerId === actorId) return false;
  const membership = await Member.findOne({
    user: new Types.ObjectId(ownerId),
    member: new Types.ObjectId(actorId),
    $or: [{ status: 'active' }, { status: { $exists: false } }],
  });
  if (!membership) return false;
  const memberUser = await User.findById(actorId).select('role');
  return toApiMemberRole(memberUser?.role) === FAMILY_MEMBER_ROLES.admin;
};

export const canManageFamilyMembers = async (
  ownerId: string,
  actorId: string,
) => isFamilyOwner(ownerId, actorId);

export const canManageFamilyEvents = async (
  eventOwnerId: string,
  actorId: string,
) =>
  (await isFamilyOwner(eventOwnerId, actorId)) ||
  (await isFamilyAdmin(eventOwnerId, actorId));
