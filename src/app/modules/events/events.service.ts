/* eslint-disable no-undefined */
import httpStatus from 'http-status';
import { IEvents, IEventInvitation } from './events.interface';
import Events from './events.models';
import AppError from '../../error/AppError';
import { eventQueue, notificationQueue, pubClient } from '../../redis';
import QueryBuilder from '../../core/builder/QueryBuilder';
import moment from 'moment-timezone';
import {
  calculateReminderTime,
  convertEventToUserTZ,
  formatReminderText,
  generateRecurringDates,
  isEnabledReminder,
  parseEventBoundary,
} from './events.utils';
import { User } from '../user/user.models';
import { modeType } from '../notification/notification.interface';
import { sendSingleNotification } from '../../utils/sendNotification';
import { canManageFamilyEvents } from '../../utils/familyAccess';
import { Types } from 'mongoose';
import Member from '../member/member.models';

const notifyUserAboutEvent = async ({
  userId,
  title,
  body,
  referenceId,
  type,
  dedupeKey,
}: {
  userId: string;
  title: string;
  body: string;
  referenceId: string;
  type:
    | 'event_assigned'
    | 'event_accepted'
    | 'event_rejected'
    | 'event_invite_reminder'
    | 'event_deleted';
  dedupeKey?: string;
}) => {
  const user = await User.findById(userId).select('fcmToken notification');
  if (!user) return;

  if (user.fcmToken && user.notification) {
    try {
      await sendSingleNotification(user.fcmToken, {
        title,
        body,
        userId,
        save: true,
        type,
        referenceId,
        dedupeKey,
        data: {
          id: referenceId,
          _id: referenceId,
        },
      });
      return;
    } catch (err) {
      console.error('Push notification failed:', err);
    }
  }

  await notificationQueue.add('send_notification', {
    receiver: userId,
    message: title,
    description: body,
    refference: referenceId,
    model_type: modeType.Events,
    type,
    ...(dedupeKey ? { dedupeKey } : {}),
  });
};

const collectInviteeIds = (event: Partial<IEvents>, ownerId?: string) => {
  const ids = new Set<string>();
  const owner = ownerId || event.user?.toString();
  if (event.assignTo) {
    const id = event.assignTo.toString();
    if (id !== owner) ids.add(id);
  }
  (event.includeInSchedule || []).forEach(u => {
    const id = u.toString();
    if (id !== owner) ids.add(id);
  });
  return [...ids];
};

const buildInvitations = (
  inviteeIds: string[],
  previous: IEventInvitation[] = [],
  resetAll = false,
): IEventInvitation[] => {
  const previousMap = new Map(
    previous.map(item => [item.user.toString(), item]),
  );
  return inviteeIds.map(userId => {
    const prior = previousMap.get(userId);
    if (!resetAll && prior) {
      return {
        user: new Types.ObjectId(userId) as any,
        status: prior.status,
        respondedAt: prior.respondedAt ?? null,
        remindedAt: prior.remindedAt ?? null,
      };
    }
    return {
      user: new Types.ObjectId(userId) as any,
      status: 'pending' as const,
      respondedAt: null,
      remindedAt: null,
    };
  });
};

const scheduleInviteReminders = async (event: IEvents) => {
  const startMs = new Date(event.startEvent).getTime();
  const delay = 24 * 60 * 60 * 1000;
  if (Date.now() + delay >= startMs) return [] as string[];

  const jobIds: string[] = [];
  for (const invite of event.invitations || []) {
    if (invite.status !== 'pending') continue;
    const userId = invite.user.toString();
    const jobId = `invite-reminder-${event._id}-${userId}`;
    try {
      const job = await eventQueue.add(
        'send_event_notification',
        {
          eventId: event._id,
          userId,
          title: 'Event invitation reminder',
          body: `${event.title} is still waiting for your response.`,
          type: 'event_invite_reminder',
          dedupeKey: `invite-reminder:${event._id}:${userId}`,
          isInviteReminder: true,
        },
        { delay, jobId },
      );
      jobIds.push(String(job.id));
    } catch (err: any) {
      if (String(err?.message || '').toLowerCase().includes('already exists')) {
        jobIds.push(jobId);
        continue;
      }
      throw err;
    }
  }
  return jobIds;
};

const notifyInvitees = async (
  event: IEvents,
  reason: 'created' | 'updated' | 'resend' = 'created',
  onlyUserIds?: string[],
) => {
  const creatorId = event.user?.toString();
  if (!creatorId) return;
  const creator = await User.findById(creatorId).select('name');
  const creatorName = creator?.name || 'Someone';
  const updated = reason === 'updated';
  const title =
    reason === 'resend'
      ? 'Event invitation'
      : updated
        ? 'Event updated'
        : 'New event assigned';
  const body =
    reason === 'resend'
      ? `${creatorName} invited you to ${event.title}. Please accept or decline.`
      : updated
        ? `${creatorName} updated ${event.title}. Please accept or decline again.`
        : `${creatorName} assigned you ${event.title}. Please accept or decline.`;

  for (const invite of event.invitations || []) {
    if (invite.status !== 'pending') continue;
    const userId = invite.user.toString();
    if (onlyUserIds && !onlyUserIds.includes(userId)) continue;
    await notifyUserAboutEvent({
      userId,
      title,
      body,
      referenceId: event._id.toString(),
      type: 'event_assigned',
      dedupeKey:
        reason === 'resend'
          ? `event-assigned-resend:${event._id}:${userId}:${Date.now()}`
          : undefined,
    });
  }
};

const scheduleReminderJobs = async (event: IEvents, userIds: Set<string>) => {
  if (event.isAllDay) return [] as string[];

  const timezone = event.timezone || 'UTC';
  const dates = generateRecurringDates(
    event.startEvent!,
    event.endEvent!,
    event.recurring,
    timezone,
  );
  const reminders = [event.remainder1, event.remainder2, event.remainder3];
  const now = Date.now();
  const jobIds: string[] = [];
  const scheduledWindows = new Set<string>();

  for (const date of dates) {
    for (const reminder of reminders) {
      if (!isEnabledReminder(reminder)) continue;

      const reminderTime = calculateReminderTime(
        date,
        reminder.value,
        reminder.unit,
        timezone,
      );
      if (!reminderTime || reminderTime.getTime() < now) continue;

      const eventTime = moment
        .utc(event.startEvent)
        .tz(timezone)
        .format('hh:mm A');
      const reminderText = formatReminderText(reminder.value, reminder.unit);
      const title = 'Upcoming event';
      const body = `${event.title} starts in ${reminderText} at ${eventTime}.`;
      const delay = Math.max(0, reminderTime.getTime() - now);

      for (const userId of userIds) {
        const windowKey = `${userId}-${reminderTime.getTime()}`;
        if (scheduledWindows.has(windowKey)) continue;
        scheduledWindows.add(windowKey);

        const jobId = `reminder-${event._id}-${userId}-${reminderTime.getTime()}`;
        const dedupeKey = `${event._id}:${userId}:${reminderTime.getTime()}`;
        try {
          const job = await eventQueue.add(
            'send_event_notification',
            {
              eventId: event._id,
              userId,
              title,
              body,
              reminderValue: reminder.value,
              reminderUnit: reminder.unit,
              dedupeKey,
            },
            { delay, jobId },
          );
          jobIds.push(String(job.id));
        } catch (err: any) {
          if (
            String(err?.message || '')
              .toLowerCase()
              .includes('already exists')
          ) {
            jobIds.push(jobId);
            continue;
          }
          throw err;
        }
      }
    }
  }

  return jobIds;
};

const clearEventCache = async (eventId?: string) => {
  try {
    if (eventId) await pubClient.del(`events:${eventId}`);
    const keys = await pubClient.keys('events:*');
    if (keys.length) await pubClient.del(keys);
  } catch (err) {
    console.error('Redis cache error:', err);
  }
};

const assertCanManageEvent = async (eventOwnerId: string, actorId: string) => {
  const allowed = await canManageFamilyEvents(eventOwnerId, actorId);
  if (!allowed) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only the owner or an admin can manage this event',
    );
  }
};

const visibleEventsFilter = (userId: string) => ({
  isDeleted: false,
  $or: [
    { user: userId },
    {
      assignTo: userId,
      'invitations': {
        $not: {
          $elemMatch: { user: userId, status: 'rejected' },
        },
      },
      assignmentStatus: { $ne: 'rejected' },
    },
    {
      includeInSchedule: userId,
      invitations: {
        $not: {
          $elemMatch: { user: userId, status: 'rejected' },
        },
      },
    },
  ],
});

const withViewerAssignmentStatus = (event: any, userId: string) => {
  const plain = event?.toObject ? event.toObject() : { ...event };
  const invite = (plain.invitations || []).find(
    (item: any) => item.user?.toString?.() === userId || item.user === userId,
  );
  if (invite) {
    plain.assignmentStatus = invite.status;
    plain.respondedAt = invite.respondedAt || null;
  }
  return plain;
};

const createEvents = async (payload: IEvents, actorId: string) => {
  const session = await Events.startSession();
  session.startTransaction();

  try {
    payload.timezone = (payload.timezone || 'UTC').replace(/\s+/g, '');
    delete (payload as any).assignmentStatus;
    delete (payload as any).respondedAt;
    delete (payload as any).invitations;
    delete (payload as any).jobIds;

    // Family admins create events on the owner's calendar.
    if (!payload.user || payload.user.toString() === actorId) {
      const adminMembership = await Member.findOne({
        member: actorId,
        $or: [{ status: 'active' }, { status: { $exists: false } }],
      });
      if (
        adminMembership &&
        (await canManageFamilyEvents(
          adminMembership.user.toString(),
          actorId,
        )) &&
        adminMembership.user.toString() !== actorId
      ) {
        payload.user = adminMembership.user as any;
      } else {
        payload.user = actorId as any;
      }
    }
    const creatorId = payload.user?.toString();
    await assertCanManageEvent(creatorId, actorId);

    const inviteeIds = collectInviteeIds(payload, creatorId);
    payload.invitations = buildInvitations(inviteeIds, [], true);
    if (inviteeIds.length) {
      payload.assignmentStatus = 'pending';
      payload.respondedAt = null;
    } else if (payload.assignTo?.toString() === creatorId) {
      payload.assignmentStatus = 'accepted';
      payload.respondedAt = new Date();
    }

    payload.isCompleted = false;
    payload.isAllDay = Boolean(payload.isAllDay);

    if (payload.startEvent) {
      payload.startEvent = parseEventBoundary(
        payload.startEvent as any,
        payload.timezone,
        'start',
        payload.isAllDay,
      );
    }
    if (payload.endEvent) {
      payload.endEvent = parseEventBoundary(
        payload.endEvent as any,
        payload.timezone,
        'end',
        payload.isAllDay,
      );
    }

    if (payload.startEvent && payload.endEvent) {
      if (moment(payload.endEvent).isBefore(moment(payload.startEvent))) {
        throw new AppError(400, 'End date must be after start date');
      }
    }

    const result = await Events.create([payload], { session });
    const event = result[0];
    if (!event) {
      throw new AppError(httpStatus.BAD_REQUEST, 'Failed to create events');
    }

    const usersToNotify = new Set<string>(inviteeIds);
    if (event.isAssignMe && event.user) {
      usersToNotify.add(event.user.toString());
    }

    const reminderJobIds = await scheduleReminderJobs(event, usersToNotify);
    const inviteJobIds = await scheduleInviteReminders(event);
    const allJobIds = [...reminderJobIds, ...inviteJobIds];
    if (allJobIds.length) {
      event.jobIds = allJobIds;
      await event.save({ session });
    }

    await session.commitTransaction();
    await clearEventCache(event._id.toString());

    if (inviteeIds.length) {
      try {
        await notifyInvitees(event, 'created');
      } catch (notifyErr) {
        console.error('Assignment notification failed:', notifyErr);
      }
    }

    const ownerTz = (
      (await User.findById(creatorId).select('timezone'))?.timezone ||
      event.timezone ||
      'UTC'
    ).replace(/\s+/g, '');
    return convertEventToUserTZ(
      withViewerAssignmentStatus(event, actorId),
      ownerTz,
    );
  } catch (err) {
    await session.abortTransaction();
    console.error('Create event rollback:', err);
    throw err;
  } finally {
    session.endSession();
  }
};

const getAllEvents = async (query: Record<string, any>, userId: string) => {
  try {
    const cacheKey = 'events:' + userId + ':' + JSON.stringify(query);
    const cachedData = await pubClient.get(cacheKey);
    if (cachedData) return JSON.parse(cachedData);

    const eventsModel = new QueryBuilder(
      Events.find(visibleEventsFilter(userId)),
      query,
    )
      .search([''])
      .filter()
      .paginate()
      .sort()
      .fields();

    const [data, meta, user] = await Promise.all([
      eventsModel.modelQuery,
      eventsModel.countTotal(),
      User.findById(userId).select('timezone'),
    ]);

    const userTimezone = (user?.timezone || 'UTC').replace(/\s+/g, '');
    const convertedData = data?.map((event: any) =>
      convertEventToUserTZ(withViewerAssignmentStatus(event, userId), userTimezone),
    );
    const response = { data: convertedData, meta };
    await pubClient.set(cacheKey, JSON.stringify(response), { EX: 30 });
    return response;
  } catch (err) {
    console.error('Redis caching error (getAllEvents):', err);
    const eventsModel = new QueryBuilder(
      Events.find(visibleEventsFilter(userId)),
      query,
    )
      .search([''])
      .filter()
      .paginate()
      .sort()
      .fields();

    const data = await eventsModel.modelQuery;
    const meta = await eventsModel.countTotal();
    return { data, meta };
  }
};

const getEventsById = async (id: string, userId: string) => {
  const [event, user] = await Promise.all([
    Events.findById(id),
    User.findById(userId).select('timezone'),
  ]);
  if (!event || event.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Events not found!');
  }

  const ownerId = event.user?.toString();
  const canManage = await canManageFamilyEvents(ownerId, userId);
  const invited = collectInviteeIds(event, ownerId).includes(userId);
  if (!canManage && !invited && ownerId !== userId) {
    throw new AppError(httpStatus.FORBIDDEN, 'You cannot view this event');
  }

  const viewerInvite = (event.invitations || []).find(
    i => i.user.toString() === userId,
  );
  if (viewerInvite?.status === 'rejected' && !canManage) {
    throw new AppError(httpStatus.FORBIDDEN, 'You declined this event');
  }

  return convertEventToUserTZ(
    withViewerAssignmentStatus(event, userId),
    user?.timezone || 'UTC',
  );
};

const updateEvents = async (
  id: string,
  payload: Partial<IEvents>,
  actorId: string,
) => {
  const session = await Events.startSession();
  session.startTransaction();

  try {
    delete (payload as any).assignmentStatus;
    delete (payload as any).respondedAt;
    delete (payload as any).invitations;
    delete (payload as any).jobIds;
    delete (payload as any).user;

    const oldEvent = await Events.findById(id).session(session);
    if (!oldEvent) {
      throw new AppError(httpStatus.NOT_FOUND, 'Event not found');
    }

    await assertCanManageEvent(oldEvent.user.toString(), actorId);

    if (payload.timezone) {
      payload.timezone = (payload.timezone as string).replace(/\s+/g, '');
    }
    const timezone = (payload.timezone as string) || oldEvent.timezone || 'UTC';
    const isAllDay =
      payload.isAllDay !== undefined
        ? Boolean(payload.isAllDay)
        : Boolean(oldEvent.isAllDay);
    payload.isAllDay = isAllDay;

    if (payload.startEvent) {
      payload.startEvent = parseEventBoundary(
        payload.startEvent as any,
        timezone,
        'start',
        isAllDay,
      );
    }
    if (payload.endEvent) {
      payload.endEvent = parseEventBoundary(
        payload.endEvent as any,
        timezone,
        'end',
        isAllDay,
      );
    }

    if (oldEvent.jobIds?.length) {
      for (const jobId of oldEvent.jobIds) {
        try {
          const job = await eventQueue.getJob(jobId);
          if (job) await job.remove();
        } catch (err) {
          console.error('Job removal error:', err);
        }
      }
    }
    oldEvent.jobIds = [];
    await oldEvent.save({ session });

    const updatedEvent = await Events.findByIdAndUpdate(id, payload, {
      new: true,
      session,
    });
    if (!updatedEvent) {
      throw new AppError(httpStatus.BAD_REQUEST, 'Event update failed!');
    }

    const ownerId = updatedEvent.user.toString();
    const inviteeIds = collectInviteeIds(updatedEvent, ownerId);
    const previousIds = collectInviteeIds(oldEvent, ownerId);
    const recipientsChanged =
      inviteeIds.sort().join(',') !== previousIds.sort().join(',');

    updatedEvent.invitations = buildInvitations(
      inviteeIds,
      (oldEvent.invitations || []) as IEventInvitation[],
      recipientsChanged || Boolean(payload.title || payload.startEvent),
    );

    // Re-open pending invitations when event content changes.
    updatedEvent.invitations = (updatedEvent.invitations || []).map(invite => ({
      ...invite,
      status: 'pending',
      respondedAt: null,
      remindedAt: null,
    }));

    if (inviteeIds.length) {
      updatedEvent.assignmentStatus = 'pending';
      updatedEvent.respondedAt = null;
    }

    const usersToNotify = new Set<string>(inviteeIds);
    if (updatedEvent.isAssignMe && updatedEvent.user) {
      usersToNotify.add(updatedEvent.user.toString());
    }

    const reminderJobIds = await scheduleReminderJobs(
      updatedEvent,
      usersToNotify,
    );
    const inviteJobIds = await scheduleInviteReminders(updatedEvent);
    updatedEvent.jobIds = [...reminderJobIds, ...inviteJobIds];
    await updatedEvent.save({ session });

    await session.commitTransaction();
    await clearEventCache(id);

    if (inviteeIds.length) {
      try {
        await notifyInvitees(updatedEvent, 'updated');
      } catch (notifyErr) {
        console.error('Assignment notification failed:', notifyErr);
      }
    }

    const ownerTz = (
      (await User.findById(ownerId).select('timezone'))?.timezone ||
      updatedEvent.timezone ||
      'UTC'
    ).replace(/\s+/g, '');
    return convertEventToUserTZ(
      withViewerAssignmentStatus(updatedEvent, actorId),
      ownerTz,
    );
  } catch (err) {
    console.error('Update event rollback:', err);
    await session.abortTransaction();
    throw err;
  } finally {
    session.endSession();
  }
};

const deleteEvents = async (id: string, actorId: string) => {
  const session = await Events.startSession();
  session.startTransaction();

  try {
    const event = await Events.findById(id).session(session);
    if (!event) {
      throw new AppError(httpStatus.NOT_FOUND, 'Event not found');
    }

    await assertCanManageEvent(event.user.toString(), actorId);

    if (event.jobIds?.length) {
      for (const jobId of event.jobIds) {
        try {
          const job = await eventQueue.getJob(jobId);
          if (job) await job.remove();
        } catch (err) {
          console.error('Job removal error:', err);
        }
      }
    }

    const recipients = collectInviteeIds(event, event.user.toString());
    event.isDeleted = true;
    event.jobIds = [];
    await event.save({ session });
    await session.commitTransaction();
    await clearEventCache(id);

    for (const userId of recipients) {
      try {
        await notifyUserAboutEvent({
          userId,
          title: 'Event deleted',
          body: `${event.title} was removed from your calendar.`,
          referenceId: event._id.toString(),
          type: 'event_deleted',
          dedupeKey: `event-deleted:${event._id}:${userId}`,
        });
      } catch (err) {
        console.error('Delete notification failed:', err);
      }
    }

    return event;
  } catch (err) {
    console.error('Delete event rollback:', err);
    await session.abortTransaction();
    throw err;
  } finally {
    session.endSession();
  }
};

const respondToAssignment = async (
  id: string,
  userId: string,
  status: 'accepted' | 'rejected',
) => {
  const event = await Events.findById(id);
  if (!event || event.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Event not found');
  }

  const creatorId = event.user?.toString();
  const invite = (event.invitations || []).find(
    item => item.user.toString() === userId,
  );
  const isAssignee = event.assignTo?.toString() === userId;
  const isIncluded = (event.includeInSchedule || []).some(
    u => u.toString() === userId,
  );

  if (!invite && !isAssignee && !isIncluded) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'Only an invited member can respond to this event',
    );
  }

  if (userId === creatorId) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'This event does not require a response',
    );
  }

  const respondedAt = new Date();
  if (invite) {
    if (invite.status === status) {
      return convertEventToUserTZ(
        withViewerAssignmentStatus(event, userId),
        'UTC',
      );
    }
    invite.status = status;
    invite.respondedAt = respondedAt;
  } else {
    event.invitations = [
      ...(event.invitations || []),
      {
        user: new Types.ObjectId(userId) as any,
        status,
        respondedAt,
        remindedAt: null,
      },
    ];
  }

  if (isAssignee) {
    event.assignmentStatus = status;
    event.respondedAt = respondedAt;
  }

  await event.save();
  await clearEventCache(id);

  try {
    const assignee = await User.findById(userId).select('name');
    const assigneeName = assignee?.name || 'A member';
    const accepted = status === 'accepted';
    await notifyUserAboutEvent({
      userId: creatorId,
      title: accepted ? 'Event accepted' : 'Event declined',
      body: `${assigneeName} ${accepted ? 'accepted' : 'declined'} ${event.title}.`,
      referenceId: event._id.toString(),
      type: accepted ? 'event_accepted' : 'event_rejected',
    });
  } catch (err) {
    console.error('Response notification failed:', err);
  }

  return convertEventToUserTZ(withViewerAssignmentStatus(event, userId), 'UTC');
};

const resendEventInvite = async (id: string, actorId: string) => {
  const event = await Events.findById(id);
  if (!event || event.isDeleted) {
    throw new AppError(httpStatus.NOT_FOUND, 'Event not found');
  }
  await assertCanManageEvent(event.user.toString(), actorId);

  const pending = (event.invitations || []).filter(i => i.status === 'pending');
  if (!pending.length) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'There are no pending invitations to resend',
    );
  }

  await notifyInvitees(
    event,
    'resend',
    pending.map(i => i.user.toString()),
  );

  return {
    eventId: event._id,
    resentTo: pending.map(i => i.user.toString()),
  };
};

export const eventsService = {
  createEvents,
  getAllEvents,
  getEventsById,
  updateEvents,
  deleteEvents,
  respondToAssignment,
  resendEventInvite,
};
