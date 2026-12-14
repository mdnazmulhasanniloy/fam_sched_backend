import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import { userService } from './user.service';
import sendResponse from '../../utils/sendResponse';
import httpStatus from 'http-status';
import { uploadToS3 } from '../../utils/s3';
import { otpServices } from '../otp/otp.service';
import { User } from './user.models';
import { USER_ROLE } from './user.constants';
import AppError from '../../error/AppError';
import { getFamilyMemberships } from '../../utils/familyAccess';
import { UploadedFiles } from '../../interface/common.interface';

const createUser = catchAsync(async (req: Request, res: Response) => {
  if (req.files) {
    const { profile } = req.files as UploadedFiles;

    if (profile) {
      req.body.profile = await uploadToS3({
        file: req.file,
        fileName: `images/user/profile/${Math.floor(100000 + Math.random() * 900000)}`,
      });
    }
  }
  // Self sign-up always creates a calendar owner; the client cannot pick a role.
  req.body.role = USER_ROLE.user;
  delete req.body.verification;
  delete req.body.isDeleted;
  delete req.body.status;
  const result = await userService.createUser(req.body);
  const sendOtp = await otpServices.resendOtp(result?.email);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User created successfully',
    data: { user: result, otpToken: sendOtp },
  });
});
const createWorker = catchAsync(async (req: Request, res: Response) => {
  const result = await userService.createWorker(req.body);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Sub admin created successfully',
    data: result,
  });
});

const getAllUser = catchAsync(async (req: Request, res: Response) => {
  const result = await userService.getAllUser(req.query);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Users fetched successfully',
    data: result,
  });
});

const getUserById = catchAsync(async (req: Request, res: Response) => {
  const result = await userService.geUserById(req.params.id);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User fetched successfully',
    data: result,
  });
});

const getMyProfile = catchAsync(async (req: Request, res: Response) => {
  const user = await userService.geUserById(req?.user?.userId);
  const plain = typeof user?.toJSON === 'function' ? user.toJSON() : user;
  // Calendars this user belongs to as a member (role per Owner), always fresh.
  const result = {
    ...plain,
    familyMemberships: await getFamilyMemberships(req?.user?.userId),
  };
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'profile fetched successfully',
    data: result,
  });
});

const updateUser = catchAsync(async (req: Request, res: Response) => {
  await User.findById(req.params.id);

  if (req?.file) {
    req.body.profile = await uploadToS3({
      file: req.file,
      fileName: `images/user/profile/${Math.floor(100000 + Math.random() * 900000)}`,
    });
  }

  // Admin edits never set secrets directly (no hashing on update).
  for (const key of [
    'password',
    'passwordReset',
    'inviteTokenHash',
    'verification',
    'email',
  ]) {
    delete req.body?.[key];
  }
  // Only a super admin may grant or remove platform admin roles.
  const adminRoles: string[] = [
    USER_ROLE.admin,
    USER_ROLE.sub_admin,
    USER_ROLE.super_admin,
  ];
  if (req.body && 'role' in req.body) {
    const target = await User.findById(req.params.id).select('role');
    const touchesAdmin =
      adminRoles.includes(String(req.body.role)) ||
      adminRoles.includes(String(target?.role));
    if (touchesAdmin && req.user?.role !== USER_ROLE.super_admin) {
      throw new AppError(
        httpStatus.FORBIDDEN,
        'Only a super admin can change admin roles',
      );
    }
  }
  const result = await userService.updateUser(req.params.id, req.body);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User updated successfully',
    data: result,
  });
});

// Fields a user may change on their own profile. Role, email, password,
// verification and billing fields are never accepted here.
const SELF_EDITABLE_FIELDS = [
  'name',
  'bio',
  'phone',
  'phoneNumber',
  'gender',
  'dateOfBirth',
  'address',
  'timezone',
  'notification',
  'alert',
  'fcmToken',
] as const;

const updateMyProfile = catchAsync(async (req: Request, res: Response) => {
  const body: Record<string, unknown> = {};
  for (const key of SELF_EDITABLE_FIELDS) {
    if (key in (req.body || {})) body[key] = req.body[key];
  }
  if ('phone' in body && !('phoneNumber' in body)) {
    body.phoneNumber = body.phone;
  }
  delete body.phone;
  req.body = body;
  if (req?.file) {
    req.body.profile = await uploadToS3({
      file: req.file,
      fileName: `images/user/profile/${Math.floor(100000 + Math.random() * 900000)}`,
    });
  }

  const result = await userService.updateUser(req?.user?.userId, req.body);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'profile updated successfully',
    data: result,
  });
});

const deleteUser = catchAsync(async (req: Request, res: Response) => {
  const result = await userService.deleteUser(req.params.id);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User deleted successfully',
    data: result,
  });
});

const deleteMYAccount = catchAsync(async (req: Request, res: Response) => {
  const result = await userService.deleteUser(req.user?.userId);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'User deleted successfully',
    data: result,
  });
});

export const userController = {
  createUser,
  getAllUser,
  getUserById,
  getMyProfile,
  updateUser,
  updateMyProfile,
  deleteUser,
  deleteMYAccount,
  createWorker,
};
