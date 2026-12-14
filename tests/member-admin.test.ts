import { Types } from 'mongoose';

const OWNER = new Types.ObjectId().toString();
const ADMIN = new Types.ObjectId().toString();
const STRANGER = new Types.ObjectId().toString();
const MEMBERSHIP = new Types.ObjectId().toString();

const canManageFamilyMembers = jest.fn();
const isFamilyAdmin = jest.fn();
jest.mock('../src/app/utils/familyAccess', () => {
  const actual = jest.requireActual('../src/app/utils/familyAccess');
  return {
    normalizeMemberRole: actual.normalizeMemberRole,
    canManageFamilyMembers: (...a: any[]) => canManageFamilyMembers(...a),
    isFamilyAdmin: (...a: any[]) => isFamilyAdmin(...a),
  };
});

const created: any[] = [];
const membershipDoc: any = {
  _id: MEMBERSHIP,
  user: OWNER,
  member: ADMIN,
  role: 'user',
  status: 'active',
  save: jest.fn(async () => undefined),
};
jest.mock('../src/app/modules/member/member.models', () => ({
  __esModule: true,
  default: {
    create: jest.fn(async (doc: any) => {
      created.push(doc);
      return { _id: 'new-membership', ...doc };
    }),
    findOne: jest.fn(async () => null),
    findById: jest.fn((id: string) => {
      const result: any = Promise.resolve(id === MEMBERSHIP ? membershipDoc : null);
      result.populate = async () => ({ ...created[created.length - 1], user: OWNER });
      return result;
    }),
  },
}));

const userUpdates: any[] = [];
jest.mock('../src/app/modules/user/user.models', () => ({
  User: {
    findById: jest.fn((id: string) => {
      const doc =
        id === OWNER
          ? { _id: OWNER, name: 'Owner', isDeleted: false }
          : { _id: id, isDeleted: false, needsPasswordChange: false };
      const p: any = Promise.resolve(doc);
      p.select = async () => doc;
      return p;
    }),
    isUserExist: jest.fn(async () => null),
    create: jest.fn(async (doc: any) => ({ _id: new Types.ObjectId(), ...doc })),
    findByIdAndUpdate: jest.fn(async (...a: any[]) => userUpdates.push(a)),
  },
}));
jest.mock('../src/app/redis', () => ({ notificationQueue: { add: jest.fn() } }));
jest.mock('../src/app/utils/socket', () => ({ emitToUser: jest.fn() }));
jest.mock('../src/app/modules/member/member.inviteEmail', () => ({
  issueInviteTokenForUser: jest.fn(async () => ({ token: 't', expiresAt: new Date() })),
  sendAnydayMemberInviteEmail: jest.fn(async () => undefined),
}));

import { memberService } from '../src/app/modules/member/member.service';

beforeEach(() => {
  created.length = 0;
  userUpdates.length = 0;
  canManageFamilyMembers.mockReset();
  isFamilyAdmin.mockReset();
  membershipDoc.role = 'user';
  membershipDoc.save.mockClear();
});

test('an Admin inviting someone as admin is forced to a regular member', async () => {
  canManageFamilyMembers.mockResolvedValue(true);
  await memberService.createMember(
    { user: OWNER, email: 'New@Example.com', name: 'N', role: 'member_admin' },
    ADMIN,
  );
  expect(created[0].role).toBe('user');
  expect(created[0].user).toBe(OWNER);
  expect(created[0].status).toBe('pending');
});

test('the Owner can invite an admin; the platform role is never admin', async () => {
  canManageFamilyMembers.mockResolvedValue(true);
  const { User } = jest.requireMock('../src/app/modules/user/user.models');
  await memberService.createMember(
    { user: OWNER, email: 'a@example.com', name: 'A', role: 'admin' },
    OWNER,
  );
  expect(created[0].role).toBe('member_admin');
  expect(User.create.mock.calls.at(-1)[0].role).toBe('user');
});

test('someone who is not Owner/Admin of that calendar cannot invite', async () => {
  canManageFamilyMembers.mockResolvedValue(false);
  await expect(
    memberService.createMember(
      { user: OWNER, email: 'x@example.com', name: 'X' },
      STRANGER,
    ),
  ).rejects.toMatchObject({ statusCode: 403 });
});

test('only the Owner can promote; role is saved on the membership', async () => {
  await expect(
    memberService.updateMemberRole(MEMBERSHIP, ADMIN, 'member_admin'),
  ).rejects.toMatchObject({ statusCode: 403 });

  const result = await memberService.updateMemberRole(
    MEMBERSHIP,
    OWNER,
    'member_admin',
  );
  expect(result.role).toBe('member_admin');
  expect(membershipDoc.role).toBe('member_admin');
  expect(membershipDoc.save).toHaveBeenCalled();
  // No global user role change.
  expect(userUpdates).toHaveLength(0);
});

test('unknown roles are refused', async () => {
  await expect(
    memberService.updateMemberRole(MEMBERSHIP, OWNER, 'super_admin'),
  ).rejects.toMatchObject({ statusCode: 400 });
});

test("members list of another owner needs Admin on that calendar", async () => {
  isFamilyAdmin.mockResolvedValue(false);
  await expect(
    memberService.getAllMember({ user: OWNER }, STRANGER),
  ).rejects.toMatchObject({ statusCode: 403 });
});
