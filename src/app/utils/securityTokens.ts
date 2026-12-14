import crypto from 'crypto';
import jwt, { JwtPayload, Secret, SignOptions } from 'jsonwebtoken';
import httpStatus from 'http-status';
import config from '../config';
import AppError from '../error/AppError';

/**
 * Short-lived tokens for one job only (OTP check, password reset, email
 * verification). They carry a `purpose` claim, so they can never be used as
 * an access token and a token for one step cannot be replayed on another.
 */
export const TOKEN_PURPOSE = {
  verifyOtp: 'verify_otp',
  resetOtp: 'reset_otp',
  passwordReset: 'password_reset',
} as const;

export type TTokenPurpose = (typeof TOKEN_PURPOSE)[keyof typeof TOKEN_PURPOSE];

export const signPurposeToken = (
  payload: Record<string, unknown>,
  purpose: TTokenPurpose,
  expiresIn: SignOptions['expiresIn'],
) =>
  jwt.sign({ ...payload, purpose }, config.jwt_access_secret as Secret, {
    expiresIn,
  });

export const verifyPurposeToken = (
  token: string | undefined,
  purpose: TTokenPurpose | TTokenPurpose[],
) => {
  if (!token) {
    throw new AppError(httpStatus.UNAUTHORIZED, 'You are not authorized');
  }
  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(
      token,
      config.jwt_access_secret as Secret,
    ) as JwtPayload;
  } catch {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Session has expired. Please try again',
    );
  }
  const allowed = Array.isArray(purpose) ? purpose : [purpose];
  if (!allowed.includes(decoded?.purpose)) {
    throw new AppError(httpStatus.FORBIDDEN, 'Invalid or expired token');
  }
  return decoded;
};

export const generateSecureOtp = () =>
  crypto.randomInt(100000, 1000000).toString();

export const hashSecret = (value: string | number) =>
  crypto.createHash('sha256').update(String(value)).digest('hex');

/** Constant-time comparison of two hex digests. */
export const safeEqualHash = (a?: string | null, b?: string | null) => {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
};

export const randomNonce = () => crypto.randomBytes(16).toString('hex');

export const MAX_OTP_ATTEMPTS = 5;
