import httpStatus from 'http-status';
import jwt from 'jsonwebtoken';
import { JwtPayload } from 'jsonwebtoken';
import catchAsync from '../utils/catchAsync';
import AppError from '../error/AppError';
import config from '../config/index';
import { User } from '../modules/user/user.models';

const auth = (...userRoles: string[]) => {
  return catchAsync(async (req, res, next) => {
    const header = req?.headers?.authorization;
    const token =
      typeof header === 'string' && header.startsWith('Bearer ')
        ? header.slice(7).trim()
        : '';

    if (!token) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'you are not authorized!');
    }
    let decode: JwtPayload;
    try {
      decode = jwt.verify(
        token,
        config.jwt_access_secret as string,
      ) as JwtPayload;
    } catch (err) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'unauthorized');
    }

    // OTP / reset / verification tokens share the secret but are never access tokens.
    if (decode?.purpose || !decode?.userId) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'unauthorized');
    }

    const user = await User.findById(decode.userId).select(
      'role status isDeleted',
    );
    if (!user || user.isDeleted) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'user not found');
    }
    if (user.status === 'blocked') {
      throw new AppError(httpStatus.FORBIDDEN, 'This account is blocked');
    }

    // Use the role stored now, not the one frozen in the token, so a role
    // change (e.g. removing platform admin) applies at once.
    const role = user.role;
    if (userRoles.length && !userRoles.includes(role)) {
      throw new AppError(httpStatus.FORBIDDEN, 'You are not authorized');
    }
    req.user = { ...decode, userId: String(user._id), role };
    next();
  });
};
export default auth;
