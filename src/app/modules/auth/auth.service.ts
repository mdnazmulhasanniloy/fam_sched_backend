/* eslint-disable @typescript-eslint/ban-ts-comment */
import jwt, { JwtPayload } from 'jsonwebtoken';
import httpStatus from 'http-status';
import AppError from '../../error/AppError';
import {
  IJwtPayload,
  TChangePassword,
  TLogin,
  TResetPassword,
} from './auth.interface';
import config from '../../config';
import {
  createToken,
  usableFcmToken,
  sendLoginNotification,
  verifyToken,
} from './auth.utils';
import bcrypt from 'bcrypt';
import { IUser } from '../user/user.interface';
import { User } from '../user/user.models';
import UAParser from 'ua-parser-js';
import { DecodedIdToken } from 'firebase-admin/auth';
import { Login_With, USER_ROLE } from '../user/user.constants';
import { Request } from 'express';
import firebaseAdmin from '../../utils/firebase';
import {
  activatePendingMembershipsForUser,
  assertInviteToken,
} from '../member/member.activation';
import { startPasswordReset } from '../otp/otp.service';
import {
  TOKEN_PURPOSE,
  hashSecret,
  safeEqualHash,
  verifyPurposeToken,
} from '../../utils/securityTokens';

const ensureTemporaryPasswordIsValid = (user: IUser) => {
  if (
    user.temporaryPasswordExpiresAt &&
    user.temporaryPasswordExpiresAt.getTime() <= Date.now()
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Temporary password has expired. Please reset your password',
    );
  }
};

// Login
const login = async (payload: TLogin, req: Request) => {
  const user: IUser | null = await User.isUserExist(payload?.email);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }

  if (user?.isDeleted) {
    throw new AppError(httpStatus.FORBIDDEN, 'This user is deleted');
  }

  if (!user.password) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Please open your invitation email to set a password, or sign in with Google/Apple',
    );
  }
  if (!(await User.isPasswordMatched(payload.password, user.password))) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Password does not match');
  }

  ensureTemporaryPasswordIsValid(user);

  if (!user?.verification?.status) {
    throw new AppError(httpStatus.FORBIDDEN, 'User account is not verified');
  }

  // A missing/invalid push token must not block sign-in (simulator, push
  // permission denied, "null" from the app): sign in, just don't store it.
  payload.fcmToken = (await usableFcmToken(payload?.fcmToken)) as string;
  if (payload.fcmToken) {
    await sendLoginNotification(payload.fcmToken);
  }
  const jwtPayload: { userId: string; role: string } = {
    userId: user?._id?.toString() as string,
    role: user?.role,
  };

  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string,
  );

  const refreshToken = createToken(
    jwtPayload,
    config.jwt_refresh_secret as string,
    config.jwt_refresh_expires_in as string,
  );

  const ip =
    req.headers['x-forwarded-for']?.toString().split(',')[0] ||
    req.socket.remoteAddress ||
    '';

  const userAgent = req.headers['user-agent'] || '';
  //@ts-ignore
  const parser = new UAParser(userAgent);
  const result = parser.getResult();
  const data = {
    fcmToken: payload.fcmToken,
    device: {
      ip: ip,
      browser: result.browser.name,
      os: result.os.name,
      device: result.device.model || 'Desktop',
      lastLogin: new Date().toISOString(),
    },
  };

  await User.findByIdAndUpdate(user?._id, data, {
    new: true,
    upsert: false,
  });

  // An existing account that was invited joins the calendar when it signs in.
  if (!user.needsPasswordChange) {
    try {
      await activatePendingMembershipsForUser(String(user._id));
    } catch (err) {
      console.error('Membership activation after login failed:', err);
    }
  }

  return {
    user,
    accessToken,
    refreshToken,
  };
};

// Change password
const changePassword = async (id: string, payload: TChangePassword) => {
  const user = await User.IsUserExistId(id);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }

  if (!(await User.isPasswordMatched(payload?.oldPassword, user.password))) {
    throw new AppError(httpStatus.FORBIDDEN, 'Old password does not match');
  }
  ensureTemporaryPasswordIsValid(user);
  if (payload?.newPassword !== payload?.confirmPassword) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'New password and confirm password do not match',
    );
  }

  const hashedPassword = await bcrypt.hash(
    payload?.newPassword,
    Number(config.bcrypt_salt_rounds),
  );

  const result = await User.findByIdAndUpdate(
    id,
    {
      $set: {
        password: hashedPassword,
        needsPasswordChange: false,
        temporaryPasswordExpiresAt: null,
        passwordChangedAt: new Date(),
      },
    },
    { new: true },
  );

  try {
    await activatePendingMembershipsForUser(id);
  } catch (err) {
    console.error('Membership activation after password change failed:', err);
  }

  return result;
};

const acceptInvite = async (payload: {
  token: string;
  password: string;
  confirmPassword: string;
}) => {
  if (payload.password !== payload.confirmPassword) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'New password and confirm password do not match',
    );
  }
  if (!payload.password || payload.password.length < 6) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Password must be at least 6 characters',
    );
  }

  const user = await assertInviteToken(payload.token);
  const hashedPassword = await bcrypt.hash(
    payload.password,
    Number(config.bcrypt_salt_rounds),
  );

  await User.findByIdAndUpdate(user._id, {
    $set: {
      password: hashedPassword,
      needsPasswordChange: false,
      temporaryPasswordExpiresAt: null,
      passwordChangedAt: new Date(),
      inviteTokenHash: null,
      inviteTokenExpiresAt: null,
      inviteTokenEmail: null,
      'verification.status': true,
    },
  });

  await activatePendingMembershipsForUser(user._id.toString());

  return {
    email: user.email,
    activated: true,
  };
};

// Forgot password: OTP goes to the inbox; the returned token only unlocks the OTP step.
const forgotPassword = async (email: string) => {
  if (!email || typeof email !== 'string') {
    throw new AppError(httpStatus.BAD_REQUEST, 'Email is required');
  }
  return startPasswordReset(email.trim().toLowerCase());
};

// Reset password: needs a single-use reset token (after OTP, or from the email link).
const resetPassword = async (token: string, payload: TResetPassword) => {
  const decoded = verifyPurposeToken(token, TOKEN_PURPOSE.passwordReset);

  if (payload?.newPassword !== payload?.confirmPassword) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'New password and confirm password do not match',
    );
  }
  if (!payload?.newPassword || payload.newPassword.length < 6) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Password must be at least 6 characters',
    );
  }

  const user = await User.findById(decoded?.userId).select(
    '+passwordReset isDeleted',
  );
  if (!user || user.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }
  const reset = user.passwordReset;
  if (
    !reset?.nonce ||
    !reset.nonceExpiresAt ||
    new Date() > new Date(reset.nonceExpiresAt) ||
    !safeEqualHash(hashSecret(reset.nonce), hashSecret(decoded.nonce || ''))
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Session has expired. Please request a new code',
    );
  }

  const hashedPassword = await bcrypt.hash(
    payload.newPassword,
    Number(config.bcrypt_salt_rounds),
  );

  const result = await User.findByIdAndUpdate(
    user._id,
    {
      $set: {
        password: hashedPassword,
        needsPasswordChange: false,
        temporaryPasswordExpiresAt: null,
        passwordChangedAt: new Date(),
        passwordReset: null,
        // The emailed code proves the address, so an unverified sign-up is
        // verified now (and its unverified-account expiry is cleared).
        'verification.status': true,
        expireAt: null,
      },
    },
    { new: true },
  );

  return result;
};

// Refresh token
const refreshToken = async (token: string) => {
  // Checking if the given token is valid
  const decoded = verifyToken(token, config.jwt_refresh_secret as string);
  const { userId } = decoded;
  const user = await User.IsUserExistId(userId);

  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }
  const isDeleted = user?.isDeleted;

  if (isDeleted) {
    throw new AppError(httpStatus.FORBIDDEN, 'This user is deleted');
  }

  const jwtPayload: IJwtPayload = {
    userId: user?._id?.toString() as string,
    role: user.role,
  };

  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string,
  );

  return {
    accessToken,
  };
};

const generateNewToken = async (userId: string) => {
  const user = await User.IsUserExistId(userId);

  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }
  const isDeleted = user?.isDeleted;

  if (isDeleted) {
    throw new AppError(httpStatus.FORBIDDEN, 'This user is deleted');
  }

  const jwtPayload: IJwtPayload = {
    userId: user?._id?.toString() as string,
    role: user.role,
  };

  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string,
  );

  return {
    accessToken,
  };
};

const googleLogin = async (payload: any, req: Request) => {
  try {
    const decodedToken: DecodedIdToken | null = await firebaseAdmin
      .auth()
      .verifyIdToken(payload?.token);
    if (!decodedToken)
      throw new AppError(httpStatus.BAD_REQUEST, 'Invalid token');

    payload.fcmToken = (await usableFcmToken(payload?.fcmToken)) as string;

    if (decodedToken.email_verified === false) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        'Your email is not verified with Google',
      );
    }
    const isExist: IUser | null = await User.isUserExist(
      decodedToken.email as string,
    );

    if (isExist) {
      if (isExist?.status !== 'active')
        throw new AppError(httpStatus.FORBIDDEN, 'This account is Blocked');
      if (
        isExist?.loginWth === Login_With.facebook ||
        isExist?.loginWth === Login_With.apple
      ) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          `This account is not registered with Google login. Try ${isExist?.loginWth}`,
        );
      }

      if (isExist?.isDeleted)
        throw new AppError(httpStatus.FORBIDDEN, 'This user is deleted');

      if (!isExist?.verification?.status) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          'User account is not verified',
        );
      }

      const jwtPayload: { userId: string; role: string } = {
        userId: isExist?._id?.toString() as string,
        role: isExist?.role,
      };

      const accessToken = createToken(
        jwtPayload,
        config.jwt_access_secret as string,
        config.jwt_access_expires_in as string,
      );

      const refreshToken = createToken(
        jwtPayload,
        config.jwt_refresh_secret as string,
        config.jwt_refresh_expires_in as string,
      );
      if (isExist) {
        const ip =
          req.headers['x-forwarded-for']?.toString().split(',')[0] ||
          req.socket.remoteAddress ||
          '';

        const userAgent = req.headers['user-agent'] || '';
        //@ts-ignore
        const parser = new UAParser(userAgent);
        const result = parser.getResult();
        const device = {
          ip: ip,
          browser: result.browser.name,
          os: result.os.name,
          device: result.device.model || 'Desktop',
          lastLogin: new Date().toISOString(),
        };

        await User.findByIdAndUpdate(
          isExist?._id,
          {
            device,
            ...(payload?.fcmToken ? { fcmToken: payload.fcmToken } : {}),
            loginWth: Login_With.google,
          },
          { new: true, upsert: false },
        );
      }

      try {
        await activatePendingMembershipsForUser(isExist._id.toString());
      } catch (err) {
        console.error('Membership activation after Google login failed:', err);
      }

      return {
        user: isExist,
        accessToken,
        refreshToken,
      };
    }

    const user = await User.create({
      name: decodedToken?.name,
      email: decodedToken?.email,
      profile: decodedToken?.picture,
      expireAt: null,
      phoneNumber: decodedToken?.phone_number,
      role: USER_ROLE.user, // never trust a client-sent role
      loginWth: Login_With.google,
      'verification.status': true,
    });

    if (!user)
      throw new AppError(
        httpStatus?.BAD_REQUEST,
        'user account creation failed',
      );

    const jwtPayload: { userId: string; role: string } = {
      userId: user?._id?.toString() as string,
      role: user?.role,
    };

    const accessToken = createToken(
      jwtPayload,
      config.jwt_access_secret as string,
      config.jwt_access_expires_in as string,
    );

    const refreshToken = createToken(
      jwtPayload,
      config.jwt_refresh_secret as string,
      config.jwt_refresh_expires_in as string,
    );

    if (isExist) {
      const ip =
        req.headers['x-forwarded-for']?.toString().split(',')[0] ||
        req.socket.remoteAddress ||
        '';

      const userAgent = req.headers['user-agent'] || '';
      //@ts-ignore
      const parser = new UAParser(userAgent);
      const result = parser.getResult();
      const data = {
        fcmToken: payload?.fcmToken,
        device: {
          ip: ip,
          browser: result.browser.name,
          os: result.os.name,
          device: result.device.model || 'Desktop',
          lastLogin: new Date().toISOString(),
        },
      };

      await User.findByIdAndUpdate(user?._id, data, {
        new: true,
        upsert: false,
      });
    }
    return {
      user: user,
      accessToken,
      refreshToken,
    };
  } catch (error: any) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      error?.message ?? 'Login failed Server Error',
    );
  }
};
const appleLogin = async (payload: any, req: Request) => {
  try {
    const decodedToken: DecodedIdToken | null = await firebaseAdmin
      .auth()
      .verifyIdToken(payload?.token);
    if (!decodedToken)
      throw new AppError(httpStatus.BAD_REQUEST, 'Invalid token');

    payload.fcmToken = (await usableFcmToken(payload?.fcmToken)) as string;

    if (!decodedToken.email) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        'Apple did not return an email for this account',
      );
    }
    const isExist: IUser | null = await User.isUserExist(
      decodedToken.email as string,
    );

    if (isExist) {
      if (isExist?.status !== 'active')
        throw new AppError(httpStatus.FORBIDDEN, 'This account is Blocked');
      if (
        isExist?.loginWth === Login_With.facebook ||
        isExist?.loginWth === Login_With.google
      ) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          `This account is not registered with Apple login. Try ${isExist?.loginWth}`,
        );
      }

      if (isExist?.isDeleted)
        throw new AppError(httpStatus.FORBIDDEN, 'This user is deleted');

      if (!isExist?.verification?.status) {
        throw new AppError(
          httpStatus.FORBIDDEN,
          'User account is not verified',
        );
      }

      const jwtPayload: { userId: string; role: string } = {
        userId: isExist?._id?.toString() as string,
        role: isExist?.role,
      };

      const accessToken = createToken(
        jwtPayload,
        config.jwt_access_secret as string,
        config.jwt_access_expires_in as string,
      );

      const refreshToken = createToken(
        jwtPayload,
        config.jwt_refresh_secret as string,
        config.jwt_refresh_expires_in as string,
      );
      if (isExist) {
        const ip =
          req.headers['x-forwarded-for']?.toString().split(',')[0] ||
          req.socket.remoteAddress ||
          '';

        const userAgent = req.headers['user-agent'] || '';
        //@ts-ignore
        const parser = new UAParser(userAgent);
        const result = parser.getResult();
        const device = {
          ip: ip,
          browser: result.browser.name,
          os: result.os.name,
          device: result.device.model || 'Desktop',
          lastLogin: new Date().toISOString(),
        };

        await User.findByIdAndUpdate(
          isExist?._id,
          {
            device,
            ...(payload?.fcmToken ? { fcmToken: payload.fcmToken } : {}),
            loginWth: Login_With.apple,
          },
          { new: true, upsert: false },
        );
      }

      try {
        await activatePendingMembershipsForUser(isExist._id.toString());
      } catch (err) {
        console.error('Membership activation after Apple login failed:', err);
      }

      return {
        user: isExist,
        accessToken,
        refreshToken,
      };
    }

    const user = await User.create({
      name: decodedToken?.name,
      email: decodedToken?.email,
      profile: decodedToken?.picture,
      expireAt: null,
      phoneNumber: decodedToken?.phone_number,
      role: USER_ROLE.user, // never trust a client-sent role
      loginWth: Login_With.apple,
      'verification.status': true,
    });

    if (!user)
      throw new AppError(
        httpStatus?.BAD_REQUEST,
        'user account creation failed',
      );

    const jwtPayload: { userId: string; role: string } = {
      userId: user?._id?.toString() as string,
      role: user?.role,
    };

    const accessToken = createToken(
      jwtPayload,
      config.jwt_access_secret as string,
      config.jwt_access_expires_in as string,
    );

    const refreshToken = createToken(
      jwtPayload,
      config.jwt_refresh_secret as string,
      config.jwt_refresh_expires_in as string,
    );

    if (isExist) {
      const ip =
        req.headers['x-forwarded-for']?.toString().split(',')[0] ||
        req.socket.remoteAddress ||
        '';

      const userAgent = req.headers['user-agent'] || '';
      //@ts-ignore
      const parser = new UAParser(userAgent);
      const result = parser.getResult();
      const data = {
        fcmToken: payload?.fcmToken,
        device: {
          ip: ip,
          browser: result.browser.name,
          os: result.os.name,
          device: result.device.model || 'Desktop',
          lastLogin: new Date().toISOString(),
        },
      };

      await User.findByIdAndUpdate(user?._id, data, {
        new: true,
        upsert: false,
      });
    }
    return {
      user: user,
      accessToken,
      refreshToken,
    };
  } catch (error: any) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      error?.message ?? 'Login failed Server Error',
    );
  }
};

const resetPasswordLink = async (token: string) => {
  let decode;
  try {
    decode = jwt.verify(
      token,
      config.jwt_access_secret as string,
    ) as JwtPayload;
  } catch (err) {
    throw new AppError(
      httpStatus.UNAUTHORIZED,
      'Session has expired. Please try again',
    );
  }

  const user: IUser | null = await User.findById(decode?.userId);

  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  }

  if (!user.needsPasswordChange) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'You are already reset your password',
    );
  }

  return;
};

export const authServices = {
  login,
  changePassword,
  acceptInvite,
  forgotPassword,
  resetPassword,
  refreshToken,
  googleLogin,
  resetPasswordLink,
  generateNewToken,
  appleLogin,
};
