import { Worker } from 'bullmq';
import { User } from '../modules/user/user.models';
import { sendSingleNotification } from '../utils/sendNotification';
import { connection, notificationQueue } from '../redis';
import { modeType } from '../modules/notification/notification.interface';
import { Notification } from '../modules/notification/notification.model';
import Events from '../modules/events/events.models';

new Worker(
  'event_notification',
  async job => {
    const {
      eventId,
      userId,
      title,
      body,
      dedupeKey,
      reminderValue,
      isInviteReminder,
      type,
    } = job.data;

    if (typeof reminderValue === 'number' && reminderValue <= 0) {
      console.log('Skipping disabled reminder for event:', eventId);
      return;
    }
    if (typeof body === 'string' && /\bstarts in 0 \w+/.test(body)) {
      console.log('Skipping zero-value reminder already queued:', eventId);
      return;
    }
    if (dedupeKey && (await Notification.exists({ dedupeKey }))) {
      console.log('Skipping duplicate reminder:', dedupeKey);
      return;
    }

    const event = await Events.findById(eventId);
    if (!event || event.isDeleted) {
      console.log('Skipping notification for missing/deleted event:', eventId);
      return;
    }

    if (isInviteReminder) {
      if (new Date(event.startEvent).getTime() <= Date.now()) {
        console.log('Skipping invite reminder; event already started:', eventId);
        return;
      }
      const invite = (event.invitations || []).find(
        item => item.user.toString() === userId,
      );
      if (!invite || invite.status !== 'pending' || invite.remindedAt) {
        console.log('Skipping invite reminder; no longer pending:', eventId);
        return;
      }
      invite.remindedAt = new Date();
      await event.save();
    }

    const user = await User.findById(userId);

    if (!user?.fcmToken || !user?.notification) {
      console.log(
        'User not found or has no FCM token or notifications disabled',
      );
      await notificationQueue.add('send_notification', {
        receiver: userId,
        message: title,
        data: event,
        description: body,
        refference: eventId,
        model_type: modeType.Events,
        type: type || null,
        ...(dedupeKey ? { dedupeKey } : {}),
      });
      return;
    }

    await sendSingleNotification(user.fcmToken, {
      title: title,
      body: body,
      data: event,
      userId: user?._id?.toString(),
      token: user.fcmToken,
      referenceId: eventId,
      dedupeKey,
      type,
    });

    console.log('📨 Notification sent for Event:', eventId);
  },
  {
    connection: connection,
  },
);

console.log('⚡ Event worker running...');
