import moment from 'moment-timezone';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Parse YYYY-MM-DD as that calendar date in the event timezone (inclusive end). */
export const parseEventBoundary = (
  value: string | Date,
  timezone: string,
  boundary: 'start' | 'end',
  isAllDay?: boolean,
) => {
  const cleanTZ = (timezone || 'UTC').replace(/\s+/g, '');
  if (typeof value === 'string' && DATE_ONLY.test(value)) {
    if (boundary === 'start') {
      return moment.tz(value, 'YYYY-MM-DD', cleanTZ).startOf('day').utc().toDate();
    }
    return moment.tz(value, 'YYYY-MM-DD', cleanTZ).endOf('day').utc().toDate();
  }

  if (isAllDay) {
    const local = moment.tz(value, cleanTZ);
    return boundary === 'start'
      ? local.clone().startOf('day').utc().toDate()
      : local.clone().endOf('day').utc().toDate();
  }

  return moment.tz(value, cleanTZ).utc().toDate();
};

export const formatEventBoundaryForUser = (
  value: Date,
  timezone: string,
  isAllDay?: boolean,
) => {
  const cleanTZ = (timezone || 'UTC').replace(/\s+/g, '');
  if (isAllDay) {
    return moment.utc(value).tz(cleanTZ).format('YYYY-MM-DD');
  }
  return moment.utc(value).tz(cleanTZ).format();
};

// ✅ Calculate reminder time (UTC safe)
// export const calculateReminderTime = (
//   startDate: Date,
//   value: number,
//   unit: string,
// ) => {
//   if (!value || !unit) return null;

//   const msMap: Record<string, number> = {
//     s: 1000,
//     m: 60 * 1000,
//     h: 60 * 60 * 1000,
//     d: 24 * 60 * 60 * 1000,
//     w: 7 * 24 * 60 * 60 * 1000,
//   };

//   const startUtc = moment.utc(startDate).valueOf();
//   const diff = value * msMap[unit];

//   return new Date(startUtc - diff);
// };

const REMINDER_UNITS = ['s', 'm', 'h', 'd', 'w'] as const;

export const isEnabledReminder = (reminder?: {
  value?: number | null;
  unit?: string | null;
} | null): reminder is { value: number; unit: (typeof REMINDER_UNITS)[number] } => {
  if (!reminder?.unit) return false;
  const { value, unit } = reminder;
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) {
    return false;
  }
  return (REMINDER_UNITS as readonly string[]).includes(unit);
};

export const calculateReminderTime = (
  startDate: Date,
  value: number,
  unit: string,
  timezone: string,
) => {
  // value 0 is "No Reminder" in the app, not a start-time alert
  // eslint-disable-next-line no-undefined
  if (value === undefined || value === null || value <= 0 || !unit) return null;

  const unitMap: Record<string, any> = {
    s: 'seconds',
    m: 'minutes',
    h: 'hours',
    d: 'days',
    w: 'weeks',
  };

  return moment
    .utc(startDate) // 👈 FIX
    .tz(timezone) // convert to original TZ
    .subtract(value, unitMap[unit])
    .utc()
    .toDate();
};

// ✅ Generate recurring dates (UTC safe)
export const generateRecurringDates = (
  start: Date,
  end: Date,
  recurring: 'daily' | 'weekly' | 'monthly' | 'none',
  timezone: string,
) => {
  const dates: Date[] = [];

  let current = moment.utc(start).tz(timezone);
  const endDate = moment.utc(end).tz(timezone);

  while (current.isSameOrBefore(endDate)) {
    dates.push(current.clone().utc().toDate());

    if (recurring === 'daily') current = current.add(1, 'day');
    else if (recurring === 'weekly') current = current.add(1, 'week');
    else if (recurring === 'monthly') current = current.add(1, 'month');
    else break;
  }

  return dates;
};

export const convertToUserTZ = (date: Date, tz: string) => {
  return moment.utc(date).tz(tz).format();
};

export const convertEventToUserTZ = (event: any, timezone: string) => {
  // Clean timezone - remove spaces
  const cleanTZ = (timezone || 'UTC').replace(/\s+/g, '');
  const isAllDay = Boolean(event.isAllDay);

  return {
    ...event,
    isAllDay,
    startEvent: formatEventBoundaryForUser(event.startEvent, cleanTZ, isAllDay),
    endEvent: formatEventBoundaryForUser(event.endEvent, cleanTZ, isAllDay),
  };
};

export const formatReminderText = (
  value: number,
  unit: 's' | 'm' | 'h' | 'd' | 'w',
) => {
  const unitMap: Record<string, string> = {
    s: 'second',
    m: 'minute',
    h: 'hour',
    d: 'day',
    w: 'week',
  };

  const text = unitMap[unit] || unit;

  return `${value} ${text}${value > 1 ? 's' : ''}`;
};
