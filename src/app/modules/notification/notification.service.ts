/* eslint-disable @typescript-eslint/ban-ts-comment */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Notification } from './notification.model';
import AppError from '../../error/AppError';
import httpStatus from 'http-status';
import moment from 'moment';
import QueryBuilder from '../../core/builder/QueryBuilder';
import { emitToUser } from '../../utils/socket';

// Insert notifications into the database
const isDuplicateKey = (err: any) =>
  err?.code === 11000 ||
  err?.writeErrors?.some((item: { code?: number }) => item?.code === 11000);

const insertNotificationIntoDb = async (payload: any) => {
  if (payload && !Array.isArray(payload) && payload.dedupeKey) {
    const existing = await Notification.findOne({ dedupeKey: payload.dedupeKey });
    if (existing) return existing;
  }

  let result;
  try {
    result = await Notification.insertMany(payload);
  } catch (err) {
    if (isDuplicateKey(err) && payload?.dedupeKey) {
      return Notification.findOne({ dedupeKey: payload.dedupeKey });
    }
    throw err;
  }
  if (!result) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Notification created failed');
  }
  const receivers = (Array.isArray(payload) ? payload : [payload])
    .map((item: any) => item?.receiver?.toString?.() ?? item?.receiver)
    .filter(Boolean);
  for (const item of Array.isArray(result) ? result : [result]) {
    const receiver = (item as any)?.receiver?.toString?.();
    if (!receiver || !receivers.includes(receiver)) continue;
    emitToUser(receiver, `notification::${receiver}`, {
      ...(item as any)?.toObject?.() ?? item,
      createdAt: moment().format('YYYY-MM-DD'),
    });
  }

  return result;
};

// Get all notifications
const getAllNotifications = async (query: Record<string, any>) => {
  const notificationModel = new QueryBuilder(Notification.find(), query)
    .search([])
    .filter()
    .paginate()
    .sort()
    .fields();

  const data = await notificationModel.modelQuery;
  const meta = await notificationModel.countTotal();
  return {
    data,
    meta,
  };
};

// Mark notifications as read
const markAsDone = async (id: string) => {
  const result = await Notification.updateMany(
    { receiver: id },
    {
      $set: {
        read: true,
      },
    },
  );
  return result;
};
// Mark one notification as read (only the receiver's own)
const markOneAsRead = async (id: string, userId: string) => {
  const result = await Notification.findOneAndUpdate(
    { _id: id, receiver: userId },
    { $set: { read: true } },
    { new: true },
  );
  if (!result) {
    throw new AppError(httpStatus.NOT_FOUND, 'Notification not found');
  }
  return result;
};

const deleteAll = async (id: string) => {
  const result = await Notification.deleteMany({ receiver: id });
  return result;
};

export const notificationServices = {
  insertNotificationIntoDb,
  getAllNotifications,
  markAsDone,
  markOneAsRead,
  deleteAll,
};
