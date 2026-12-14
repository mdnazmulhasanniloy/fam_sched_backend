import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import { eventsService } from './events.service';
import sendResponse from '../../utils/sendResponse';

const createEvents = catchAsync(async (req: Request, res: Response) => {
  // `user` = whose calendar. Missing → the caller's own. An Admin passes the
  // Owner's id; the service checks the caller may manage that calendar.
  const requestedOwner = req.body?.user ? String(req.body.user) : '';
  req.body.user = requestedOwner || req.user.userId;
  req.body.createdBy = req.user.userId;
  const result = await eventsService.createEvents(req.body, req.user.userId);
  sendResponse(res, {
    statusCode: 201,
    success: true,
    message: 'Events created successfully',
    data: result,
  });
});

const getAllEvents = catchAsync(async (req: Request, res: Response) => {
  const result = await eventsService.getAllEvents(req.query, req.user.userId);
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'All events fetched successfully',
    data: result,
  });
});

const getEventsById = catchAsync(async (req: Request, res: Response) => {
  const result = await eventsService.getEventsById(
    req.params.id,
    req.user.userId,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Events fetched successfully',
    data: result,
  });
});

const updateEvents = catchAsync(async (req: Request, res: Response) => {
  const result = await eventsService.updateEvents(
    req.params.id,
    req.body,
    req.user.userId,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Events updated successfully',
    data: result,
  });
});

const respondToAssignment = catchAsync(async (req: Request, res: Response) => {
  const result = await eventsService.respondToAssignment(
    req.params.id,
    req.user.userId,
    req.body.status,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: `Event ${req.body.status} successfully`,
    data: result,
  });
});

const resendEventInvite = catchAsync(async (req: Request, res: Response) => {
  const result = await eventsService.resendEventInvite(
    req.params.id,
    req.user.userId,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Event invitation resent successfully',
    data: result,
  });
});

const deleteEvents = catchAsync(async (req: Request, res: Response) => {
  const result = await eventsService.deleteEvents(
    req.params.id,
    req.user.userId,
  );
  sendResponse(res, {
    statusCode: 200,
    success: true,
    message: 'Events deleted successfully',
    data: result,
  });
});

export const eventsController = {
  createEvents,
  getAllEvents,
  getEventsById,
  updateEvents,
  deleteEvents,
  respondToAssignment,
  resendEventInvite,
};
