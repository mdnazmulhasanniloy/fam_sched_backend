import jwt from 'jsonwebtoken';
import { sanitizeRequest } from '../src/app/middleware/security';
import {
  TOKEN_PURPOSE,
  signPurposeToken,
  verifyPurposeToken,
} from '../src/app/utils/securityTokens';
import { normalizeMemberRole } from '../src/app/utils/familyAccess';

jest.mock('../src/app/redis', () => ({ pubClient: {} }));
jest.mock('../src/app/modules/member/member.models', () => ({}));
jest.mock('../src/app/modules/subscription/subscription.models', () => ({}));

describe('sanitizeRequest (NoSQL injection)', () => {
  it('drops $-operators and dotted keys from body, query and params', () => {
    const req: any = {
      body: { email: { $gt: '' }, name: 'A', nested: { 'a.b': 1, ok: 2 } },
      query: { user: { $ne: 'x' }, page: '1' },
      params: { id: '1' },
    };
    sanitizeRequest(req, {} as any, () => undefined);
    expect(req.body).toEqual({ email: {}, name: 'A', nested: { ok: 2 } });
    expect(req.query).toEqual({ user: {}, page: '1' });
  });
});

describe('purpose tokens', () => {
  it('accepts a token only for its own purpose', () => {
    const t = signPurposeToken({ userId: 'u1' }, TOKEN_PURPOSE.resetOtp, '5m');
    expect(verifyPurposeToken(t, TOKEN_PURPOSE.resetOtp).userId).toBe('u1');
    expect(() => verifyPurposeToken(t, TOKEN_PURPOSE.passwordReset)).toThrow();
  });

  it('refuses a normal access token where a reset token is needed', () => {
    const access = jwt.sign(
      { userId: 'u1', role: 'user' },
      process.env.JWT_ACCESS_SECRET as string,
      { expiresIn: '5m' },
    );
    expect(() =>
      verifyPurposeToken(access, TOKEN_PURPOSE.passwordReset),
    ).toThrow();
  });

  it('refuses a missing token', () => {
    expect(() => verifyPurposeToken('', TOKEN_PURPOSE.resetOtp)).toThrow();
  });
});

describe('normalizeMemberRole', () => {
  it('maps app and legacy values', () => {
    expect(normalizeMemberRole('member_admin')).toBe('member_admin');
    expect(normalizeMemberRole('admin')).toBe('member_admin');
    expect(normalizeMemberRole('user')).toBe('user');
    expect(normalizeMemberRole('super_admin')).toBeNull();
    expect(normalizeMemberRole('owner')).toBeNull();
  });
});
