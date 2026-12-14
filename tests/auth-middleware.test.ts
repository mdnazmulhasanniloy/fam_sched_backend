import jwt from 'jsonwebtoken';

const findById = jest.fn();
jest.mock('../src/app/modules/user/user.models', () => ({
  User: { findById: (...args: any[]) => findById(...args) },
}));

import auth from '../src/app/middleware/auth';

const secret = () => process.env.JWT_ACCESS_SECRET as string;
const run = (token: string, roles: string[] = ['user']) =>
  new Promise<{ err?: any; req: any }>(resolve => {
    const req: any = { headers: { authorization: `Bearer ${token}` } };
    auth(...roles)(req, {} as any, (err?: any) => resolve({ err, req }));
  });

const userDoc = (over: Record<string, unknown> = {}) => ({
  select: async () => ({
    _id: 'u1',
    role: 'user',
    status: 'active',
    isDeleted: false,
    ...over,
  }),
});

beforeEach(() => findById.mockReset());

test('valid access token passes and uses the role stored in the DB', async () => {
  findById.mockReturnValue(userDoc({ role: 'worker' }));
  const token = jwt.sign({ userId: 'u1', role: 'super_admin' }, secret());
  const { err, req } = await run(token, ['user', 'worker']);
  expect(err).toBeUndefined();
  expect(req.user.role).toBe('worker');
});

test('a reset/OTP token is never accepted as an access token', async () => {
  findById.mockReturnValue(userDoc());
  const token = jwt.sign({ userId: 'u1', purpose: 'password_reset' }, secret());
  const { err } = await run(token);
  expect(err?.statusCode).toBe(401);
});

test('a stale super_admin claim cannot reach admin routes', async () => {
  findById.mockReturnValue(userDoc({ role: 'user' }));
  const token = jwt.sign({ userId: 'u1', role: 'super_admin' }, secret());
  const { err } = await run(token, ['super_admin']);
  expect(err?.statusCode).toBe(403);
});

test('blocked and deleted users are refused', async () => {
  findById.mockReturnValue(userDoc({ status: 'blocked' }));
  const token = jwt.sign({ userId: 'u1', role: 'user' }, secret());
  expect((await run(token)).err?.statusCode).toBe(403);
  findById.mockReturnValue(userDoc({ isDeleted: true }));
  expect((await run(token)).err?.statusCode).toBe(401);
});

test('a token signed with another secret is refused', async () => {
  const token = jwt.sign({ userId: 'u1', role: 'user' }, 'wrong-secret');
  expect((await run(token)).err?.statusCode).toBe(401);
});
