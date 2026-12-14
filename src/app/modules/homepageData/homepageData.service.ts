import Events from '../events/events.models';
import { Types } from 'mongoose';
import moment from 'moment-timezone';
import { User } from '../user/user.models';
import { formatEventBoundaryForUser } from '../events/events.utils';
import { adminCalendarOwnerIds } from '../../utils/familyAccess';

const mapCalendarEvent = (event: any, timezone: string) => ({
  _id: event._id,
  title: event.title,
  color: event.color,
  startEvent: formatEventBoundaryForUser(
    event.startEvent,
    timezone,
    event.isAllDay,
  ),
  endEvent: formatEventBoundaryForUser(
    event.endEvent,
    timezone,
    event.isAllDay,
  ),
  location: event.location,
  timezone: event.timezone,
  user: event.user,
  createdBy: event.createdBy || null,
  assignTo: event.assignTo,
  includeInSchedule: event.includeInSchedule,
  assignmentStatus: event.assignmentStatus || null,
  respondedAt: event.respondedAt || null,
  invitations: event.invitations || [],
  isAllDay: Boolean(event.isAllDay),
  remainder1: event.remainder1,
  remainder2: event.remainder2,
  remainder3: event.remainder3,
  recurring: event.recurring,
  note: event.note,
});

const withViewerStatus = (event: any, userId: string) => {
  const invite = (event.invitations || []).find(
    (item: any) => item.user?.toString?.() === userId,
  );
  if (invite) {
    return {
      ...event,
      assignmentStatus: invite.status,
      respondedAt: invite.respondedAt || null,
    };
  }
  return event;
};

const calendarVisibilityFilter = (
  userId: Types.ObjectId,
  adminOwnerIds: string[] = [],
) => ({
  isDeleted: false,
  $or: [
    { user: userId },
    // An active Admin sees the whole calendar of each Owner they manage.
    ...(adminOwnerIds.length
      ? [{ user: { $in: adminOwnerIds.map(id => new Types.ObjectId(id)) } }]
      : []),
    {
      assignTo: userId,
      $and: [
        {
          $or: [
            { assignmentStatus: { $ne: 'rejected' } },
            { assignmentStatus: { $exists: false } },
          ],
        },
        {
          invitations: {
            $not: {
              $elemMatch: { user: userId, status: 'rejected' },
            },
          },
        },
      ],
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

const expandCalendar = ({
  events,
  timezone,
  startOfMonth,
  endOfMonth,
  userTz,
  viewerId,
}: {
  events: any[];
  timezone: string;
  startOfMonth: moment.Moment;
  endOfMonth: moment.Moment;
  userTz?: string;
  viewerId: string;
}) => {
  const calendarMap: Record<string, any[]> = {};

  for (const raw of events) {
    const event = withViewerStatus(raw, viewerId);
    let current = moment.utc(event.startEvent).tz(timezone).startOf('day');
    const end = moment.utc(event.endEvent).tz(timezone).startOf('day');

    while (current.isSameOrBefore(end, 'day')) {
      if (
        current.isSameOrAfter(startOfMonth, 'day') &&
        current.isSameOrBefore(endOfMonth, 'day')
      ) {
        const dateKey = userTz
          ? moment.utc(current).tz(userTz).format('YYYY-MM-DD')
          : current.format('YYYY-MM-DD');

        if (!calendarMap[dateKey]) calendarMap[dateKey] = [];
        calendarMap[dateKey].push(mapCalendarEvent(event, timezone));
      }

      if (event.recurring === 'daily') current.add(1, 'day');
      else if (event.recurring === 'weekly') current.add(1, 'week');
      else if (event.recurring === 'monthly') current.add(1, 'month');
      else break;
    }
  }

  return Object.keys(calendarMap)
    .sort()
    .map(date => ({
      date: new Date(date),
      events: calendarMap[date],
    }));
};

const calendarData = async (query: Record<string, any>) => {
  const { user, month, year } = query;
  const timezone = await User.findById(user)
    .select('timezone')
    .then(found => (found?.timezone || 'UTC').replace(/\s+/g, ''));

  const startOfMonth = moment
    .tz({ year, month: month - 1 }, timezone)
    .startOf('month');
  const endOfMonth = moment
    .tz({ year, month: month - 1 }, timezone)
    .endOf('month');

  const userId = new Types.ObjectId(user);
  const events = await Events.find({
    ...calendarVisibilityFilter(userId, await adminCalendarOwnerIds(String(user))),
    startEvent: { $lte: endOfMonth.clone().utc().toDate() },
    endEvent: { $gte: startOfMonth.clone().utc().toDate() },
  }).lean();

  return expandCalendar({
    events,
    timezone,
    startOfMonth,
    endOfMonth,
    userTz: query?.userTz,
    viewerId: String(user),
  });
};

const WorkerCalendarData = async (query: Record<string, any>) => {
  const { user, month, year, timezone = 'UTC' } = query;
  const cleanTZ = String(timezone).replace(/\s+/g, '');

  const startOfMonth =
    year && month
      ? moment.tz({ year, month: month - 1 }, cleanTZ).startOf('month')
      : moment.tz(cleanTZ).startOf('month');

  const endOfMonth =
    year && month
      ? moment.tz({ year, month: month - 1 }, cleanTZ).endOf('month')
      : moment.tz(cleanTZ).endOf('month');

  const userId = new Types.ObjectId(user);
  const events = await Events.find({
    ...calendarVisibilityFilter(userId, await adminCalendarOwnerIds(String(user))),
    startEvent: { $lte: endOfMonth.clone().utc().toDate() },
    endEvent: { $gte: startOfMonth.clone().utc().toDate() },
  }).lean();

  return expandCalendar({
    events,
    timezone: cleanTZ,
    startOfMonth,
    endOfMonth,
    userTz: query?.userTz,
    viewerId: String(user),
  });
};

export const homepageDataService = {
  calendarData,
  WorkerCalendarData,
};
