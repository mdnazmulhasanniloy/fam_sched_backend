import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import { memberService } from './member.service';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../error/AppError';
import httpStatus from 'http-status';

const resendInvite = catchAsync(async (req: Request, res: Response) => {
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
  // `user` = the calendar owner. Missing → the caller's own calendar. An
  // Admin passes the Owner's id; the service checks they may act for them.
  const requestedOwner = req.body?.user ? String(req.body.user) : '';
  req.body.user = requestedOwner || req.user.userId;
  if (req.body.role === 'owner') {
    throw new AppError(httpStatus.BAD_REQUEST, 'Role owner is not allowed');
  }
  const result = await memberService.createMember(req.body, req.user.userId);
  sendResponse(res, {
    statusCode: 201,
    success: true,
    message: 'Member created successfully',
    data: result,
  });
});

const updateMemberRole = catchAsync(async (req: Request, res: Response) => {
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
  const result = await memberService.getAllMember(req.query, req.user.userId);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'All member fetched successfully',
    data: result,
  });
});

const getMemberById = catchAsync(async (req: Request, res: Response) => {
  const result = await memberService.getMemberById(
    req.params.id,
    req.user.userId,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Member fetched successfully',
    data: result,
  });
});

const deleteMember = catchAsync(async (req: Request, res: Response) => {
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
  deleteMember,
};
