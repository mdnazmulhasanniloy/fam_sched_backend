import httpStatus from 'http-status';
import moment from 'moment';
import fs from 'fs';
import path from 'path';
import AppError from '../../error/AppError';
import { generateOtp } from '../../utils/otpGenerator';
import { sendEmail } from '../../utils/mailSender';
import config from '../../config';
import { User } from '../user/user.models';
import { activatePendingMembershipsForUser } from '../member/member.activation';
import {
  MAX_OTP_ATTEMPTS,
  TOKEN_PURPOSE,
  hashSecret,
  randomNonce,
  safeEqualHash,
  signPurposeToken,
  verifyPurposeToken,
} from '../../utils/securityTokens';

const OTP_TTL_MINUTES = 3;
const RESET_WINDOW_MINUTES = 15;

/**
 * Starts a password reset for a verified account. The OTP is stored hashed in
 * `passwordReset` and the account's sign-in state is not touched, so asking for
 * a reset can never lock the real owner out.
 *
 * Returns the token the app needs for the OTP step. A separate single-use link
 * token goes only to the inbox, so the API response alone can never reset a
 * password.
 */
export const startPasswordReset = async (email: string) => {
  const user = await User.findOne({ email, isDeleted: { $ne: true } });
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }

  const otp = generateOtp();
  const nonce = randomNonce();
  const now = Date.now();
  await User.findByIdAndUpdate(user._id, {
    $set: {
      passwordReset: {
        otpHash: hashSecret(otp),
        expiresAt: new Date(now + OTP_TTL_MINUTES * 60 * 1000),
        attempts: 0,
        nonce,
        nonceExpiresAt: new Date(now + RESET_WINDOW_MINUTES * 60 * 1000),
      },
    },
  });

  const otpToken = signPurposeToken(
    { userId: String(user._id), email: user.email },
    TOKEN_PURPOSE.resetOtp,
    `${RESET_WINDOW_MINUTES}m`,
  );
  const linkToken = signPurposeToken(
    { userId: String(user._id), nonce },
    TOKEN_PURPOSE.passwordReset,
    `${RESET_WINDOW_MINUTES}m`,
  );

  const templatePath = path.join(
    __dirname,
    '../../../../public/view/forgot_pass_mail.html',
  );
  await sendEmail(
    user.email,
    'Your Anyday password reset code',
    fs
      .readFileSync(templatePath, 'utf8')
      .replace('{{otpCode}}', otp)
      .replace('{{fullName}}', user.name)
      .replace(
        '{{resetUrl}}',
        `${config.server_url}/auth/reset-password-page?token=${linkToken}`.trim(),
      ),
  );

  return { email: user.email, token: otpToken };
};

const verifyResetOtp = async (userId: string, otp: string | number) => {
  const user = await User.findById(userId).select('+passwordReset');
  const reset = user?.passwordReset;
  if (!user || !reset?.otpHash || !reset.expiresAt) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Please request a new OTP');
  }
  if ((reset.attempts || 0) >= MAX_OTP_ATTEMPTS) {
    throw new AppError(
      httpStatus.TOO_MANY_REQUESTS,
      'Too many wrong attempts. Please request a new OTP',
    );
  }
  if (new Date() > new Date(reset.expiresAt)) {
    throw new AppError(httpStatus.FORBIDDEN, 'OTP has expired. Please resend it');
  }
  if (!safeEqualHash(hashSecret(otp), reset.otpHash)) {
    await User.updateOne(
      { _id: user._id },
      { $inc: { 'passwordReset.attempts': 1 } },
    );
    throw new AppError(httpStatus.BAD_REQUEST, 'OTP did not match');
  }

  // OTP is single use; issue a fresh nonce for the reset step.
  const nonce = randomNonce();
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        'passwordReset.otpHash': null,
        'passwordReset.expiresAt': null,
        'passwordReset.nonce': nonce,
        'passwordReset.nonceExpiresAt': new Date(
          Date.now() + RESET_WINDOW_MINUTES * 60 * 1000,
        ),
      },
    },
  );

  const token = signPurposeToken(
    { userId: String(user._id), nonce },
    TOKEN_PURPOSE.passwordReset,
    `${RESET_WINDOW_MINUTES}m`,
  );
  return { user: { _id: user._id, email: user.email }, token };
};

const verifySignupOtp = async (userId: string, otp: string | number) => {
  const user = await User.findById(userId).select(
    'verification email role needsPasswordChange',
  );
  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }
  if (user.verification?.status) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Account is already verified');
  }
  if ((user.verification?.attempts || 0) >= MAX_OTP_ATTEMPTS) {
    throw new AppError(
      httpStatus.TOO_MANY_REQUESTS,
      'Too many wrong attempts. Please request a new OTP',
    );
  }
  if (
    !user.verification?.expiresAt ||
    new Date() > new Date(user.verification.expiresAt)
  ) {
    throw new AppError(httpStatus.FORBIDDEN, 'OTP has expired. Please resend it');
  }
  if (String(otp) !== String(user.verification?.otp)) {
    await User.updateOne(
      { _id: user._id },
      { $inc: { 'verification.attempts': 1 } },
    );
    throw new AppError(httpStatus.BAD_REQUEST, 'OTP did not match');
  }

  const updateUser = await User.findByIdAndUpdate(
    user._id,
    {
      $set: {
        expireAt: null,
        verification: { otp: 0, expiresAt: null, status: true, attempts: 0 },
        // An invited person who signed up in the app instead of using the
        // invite link: the verified email completes the invite.
        ...(user.needsPasswordChange
          ? {
              needsPasswordChange: false,
              temporaryPasswordExpiresAt: null,
              inviteTokenHash: null,
              inviteTokenExpiresAt: null,
              inviteTokenEmail: null,
            }
          : {}),
      },
    },
    { new: true },
  ).select('email _id role');

  if (user.needsPasswordChange) {
    try {
      await activatePendingMembershipsForUser(String(user._id));
    } catch (err) {
      console.error('Membership activation after sign-up failed:', err);
    }
  }

  // No access token here: the app signs in after verification.
  return { user: updateUser, token: null };
};

const verifyOtp = async (token: string, otp: string | number) => {
  const decoded = verifyPurposeToken(token, [
    TOKEN_PURPOSE.resetOtp,
    TOKEN_PURPOSE.verifyOtp,
  ]);
  if (decoded.purpose === TOKEN_PURPOSE.resetOtp) {
    return verifyResetOtp(decoded.userId, otp);
  }
  return verifySignupOtp(decoded.userId, otp);
};

/**
 * Resend from either OTP screen. A verified account gets a new reset OTP; an
 * unverified one gets a new sign-up OTP. A verified account is never flipped
 * back to unverified.
 */
const resendOtp = async (email: string) => {
  const user = await User.findOne({ email, isDeleted: { $ne: true } });
  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  if (user.verification?.status) {
    const { token } = await startPasswordReset(email);
    return { token };
  }

  const otp = generateOtp();
  const expiresAt = moment().add(OTP_TTL_MINUTES, 'minute').toDate();
  await User.findByIdAndUpdate(user._id, {
    $set: {
      verification: { otp, expiresAt, status: false, attempts: 0 },
    },
  });

  const token = signPurposeToken(
    { userId: String(user._id), email: user.email },
    TOKEN_PURPOSE.verifyOtp,
    `${RESET_WINDOW_MINUTES}m`,
  );

  const otpEmailPath = path.join(
    __dirname,
    '../../../../public/view/otp_mail.html',
  );
  await sendEmail(
    user.email,
    'Your Anyday verification code',
    fs
      .readFileSync(otpEmailPath, 'utf8')
      .replace('{{fullName}}', user.name)
      .replace('{{otpCode}}', otp)
      .replace('{{email}}', user.email)
      .replace(
        '{{verifyUrl}}',
        `${config.server_url}/otp/verify-link?token=${token}`.trim(),
      ),
  );

  return { token };
};

const verifyLink = async (query: Record<string, any>) => {
  const decoded = verifyPurposeToken(
    String(query?.token || ''),
    TOKEN_PURPOSE.verifyOtp,
  );

  const user = await User.findById(decoded.userId).select('verification');
  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }
  if (user.verification.status) {
    throw new AppError(httpStatus.BAD_REQUEST, 'This link has expired.');
  }
  if (new Date() > user?.verification?.expiresAt) {
    throw new AppError(httpStatus.FORBIDDEN, 'Link has expired. Please resend it');
  }

  return User.findByIdAndUpdate(
    user._id,
    {
      verification: { otp: 0, expiresAt: null, status: true, attempts: 0 },
      expireAt: null,
    },
    { new: true },
  ).select('email _id role name');
};

export const otpServices = {
  verifyOtp,
  resendOtp,
  verifyLink,
};
