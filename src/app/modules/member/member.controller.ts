import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import { memberService } from './member.service';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../error/AppError';
import httpStatus from 'http-status';
import { USER_ROLE } from '../user/user.constants';

const assertCalendarOwner = (req: Request) => {
  if (req.user?.role !== USER_ROLE.user) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only the calendar owner can perform this action',
    );
  }
};

const resendInvite = catchAsync(async (req: Request, res: Response) => {
  assertCalendarOwner(req);
  const result = await memberService.resendInvite(
    req.params.id,
    req.user.userId,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Member invite resent successfully',
    data: result,
  });
});

const createMember = catchAsync(async (req: Request, res: Response) => {
  assertCalendarOwner(req);
  req.body.user = req?.user?.userId;
  if (req.body.role === 'owner') {
    throw new AppError(httpStatus.BAD_REQUEST, 'Role owner is not allowed');
  }
  const result = await memberService.createMember(req.body, req.user.role);
  sendResponse(res, {
    statusCode: 201,
    success: true,
    message: 'Member created successfully',
    data: result,
  });
});

const updateMemberRole = catchAsync(async (req: Request, res: Response) => {
  assertCalendarOwner(req);
  const result = await memberService.updateMemberRole(
    req.params.id,
    req.user.userId,
    req.body.role,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Member role updated successfully',
    data: result,
  });
});

const getMyMembers = catchAsync(async (req: Request, res: Response) => {
  req.query.user = req?.user?.userId;
  const result = await memberService.getAllMember(req.query);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'All member fetched successfully',
    data: result,
  });
});

const getMemberById = catchAsync(async (req: Request, res: Response) => {
  const result = await memberService.getMemberById(req.params.id);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Member fetched successfully',
    data: result,
  });
});

const updateMember = catchAsync(async (req: Request, res: Response) => {
  const result = await memberService.updateMember(req.params.id, req.body);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Member updated successfully',
    data: result,
  });
});

const deleteMember = catchAsync(async (req: Request, res: Response) => {
  assertCalendarOwner(req);
  const result = await memberService.deleteMember(
    req.params.id,
    req.user.userId,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Member deleted successfully',
    data: result,
  });
});

export const memberController = {
  resendInvite,
  createMember,
  updateMemberRole,
  getMyMembers,
  getMemberById,
  updateMember,
  deleteMember,
};
