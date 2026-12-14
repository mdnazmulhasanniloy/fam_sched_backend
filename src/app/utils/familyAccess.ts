import { Types, isValidObjectId } from 'mongoose';
import Member from '../modules/member/member.models';
import Subscription from '../modules/subscription/subscription.models';

/**
 * Family roles live on the membership (owner + member + role), never on the
 * global user. A person can be Admin on Owner A's calendar and a plain Member
 * on Owner B's.
 *
 *   owner        = Member.user (the calendar owner)
 *   member_admin = Member.role 'member_admin' with status active
 *   user         = any other member
 */
export const FAMILY_MEMBER_ROLES = {
  owner: 'owner',
  memberAdmin: 'member_admin',
  user: 'user',
} as const;

export type TFamilyMemberRole =
  (typeof FAMILY_MEMBER_ROLES)[keyof typeof FAMILY_MEMBER_ROLES];

/** Accepts the app's `member_admin` and the legacy `admin`. */
export const normalizeMemberRole = (
  role?: string | null,
): 'user' | 'member_admin' | null => {
  const value = String(role ?? '')
    .trim()
    .toLowerCase();
  if (value === 'member_admin' || value === 'admin') return 'member_admin';
  if (value === 'user' || value === 'member') return 'user';
  return null;
};

const activeStatus = {
  $or: [{ status: 'active' }, { status: { $exists: false } }],
};

export const isFamilyOwner = async (ownerId: string, actorId: string) =>
  Boolean(ownerId) && ownerId === actorId;

export const isFamilyAdmin = async (ownerId: string, actorId: string) => {
  if (!ownerId || !actorId || ownerId === actorId) return false;
  if (!isValidObjectId(ownerId) || !isValidObjectId(actorId)) return false;
  const membership = await Member.findOne({
    user: new Types.ObjectId(ownerId),
    member: new Types.ObjectId(actorId),
    role: 'member_admin',
    ...activeStatus,
  }).select('_id');
  return Boolean(membership);
};

/** Owner ids of the calendars where the actor is an active Admin. */
export const adminCalendarOwnerIds = async (actorId: string) => {
  if (!isValidObjectId(actorId)) return [] as string[];
  const rows = await Member.find({
    member: new Types.ObjectId(actorId),
    role: 'member_admin',
    ...activeStatus,
  }).select('user');
  return rows.map(row => String(row.user));
};

export const canManageFamilyMembers = async (
  ownerId: string,
  actorId: string,
) =>
  (await isFamilyOwner(ownerId, actorId)) ||
  (await isFamilyAdmin(ownerId, actorId));

export const canManageFamilyEvents = async (
  eventOwnerId: string,
  actorId: string,
) =>
  (await isFamilyOwner(eventOwnerId, actorId)) ||
  (await isFamilyAdmin(eventOwnerId, actorId));

/** Whether this owner's plan is active right now (Stripe or RevenueCat record). */
export const hasActivePlan = async (ownerId: string) => {
  if (!isValidObjectId(ownerId)) return false;
  const sub = await Subscription.findOne({
    user: new Types.ObjectId(ownerId),
    isPaid: true,
    isExpired: false,
    expiredAt: { $gt: new Date() },
  }).select('_id');
  return Boolean(sub);
};

/**
 * The calendars the user belongs to as a member, for my-profile:
 * `[{ calendarOwnerId, ownerName, role, status, membershipId, ownerPremium }]`.
 */
export const getFamilyMemberships = async (userId: string) => {
  if (!isValidObjectId(userId)) return [];
  const rows = await Member.find({ member: new Types.ObjectId(userId) })
    .populate({ path: 'user', select: '_id name isDeleted' })
    .lean();

  const result = [];
  for (const row of rows as any[]) {
    const owner = row.user;
    if (!owner || owner.isDeleted) continue;
    const ownerId = String(owner._id);
    result.push({
      calendarOwnerId: ownerId,
      ownerName: owner.name || null,
      role: row.role === 'member_admin' ? 'member_admin' : 'user',
      status: row.status === 'pending' ? 'pending' : 'active',
      membershipId: String(row._id),
      ownerPremium: await hasActivePlan(ownerId),
    });
  }
  return result;
};
