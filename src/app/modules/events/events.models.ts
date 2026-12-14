import { model, Schema, Types } from 'mongoose';
import { IEvents, IEventsModules } from './events.interface';

const eventsSchema = new Schema<IEvents>(
  {
    user: {
      type: Types.ObjectId,
      ref: 'User',
    },
    // Who actually created it (the Owner, or an Admin acting for the Owner).
    createdBy: {
      type: Types.ObjectId,
      ref: 'User',
      default: null,
    },
    title: {
      type: String,
      required: true,
      default: null,
    },
    startEvent: {
      type: Date,
      required: true,
    },
    endEvent: {
      type: Date,
      required: true,
    },
    timezone: {
      type: String,
      default: 'UTC',
    },
    color: {
      type: String,
      default: null,
    },
    location: {
      type: String,
      default: null,
    },
    assignTo: {
      type: Types.ObjectId,
      ref: 'User',
    },
    includeInSchedule: [
      {
        type: Types.ObjectId,
        ref: 'User',
      },
    ],

    remainder1: {
      value: {
        type: Number,
      },
      unit: {
        type: String,
        enum: ['s', 'm', 'h', 'd', 'w'],
      },
    },
    remainder2: {
      value: {
        type: Number,
      },
      unit: {
        type: String,
        enum: ['s', 'm', 'h', 'd', 'w'],
      },
    },

    remainder3: {
      value: {
        type: Number,
      },
      unit: {
        type: String,
        enum: ['s', 'm', 'h', 'd', 'w'],
      },
    },
    isCompleted: {
      type: Boolean,
      default: false,
    },

    recurring: {
      type: String,
      enum: ['daily', 'weekly', 'monthly', 'none'],
      default: 'none',
    },
    jobIds: [
      {
        type: String,
      },
    ],
    assignmentStatus: {
      type: String,
      enum: ['pending', 'accepted', 'rejected'],
    },
    respondedAt: {
      type: Date,
      default: null,
    },
    invitations: [
      {
        user: {
          type: Types.ObjectId,
          ref: 'User',
          required: true,
        },
        status: {
          type: String,
          enum: ['pending', 'accepted', 'rejected'],
          default: 'pending',
        },
        respondedAt: {
          type: Date,
          default: null,
        },
        remindedAt: {
          type: Date,
          default: null,
        },
      },
    ],
    isAllDay: {
      type: Boolean,
      default: false,
    },
    note: {
      type: String,
      default: null,
    },
    isAssignMe: { type: Boolean, default: false },
    isDeleted: { type: Boolean, default: false },
  },
  {
    timestamps: true,
  },
);

const Events = model<IEvents, IEventsModules>('Events', eventsSchema);
export default Events;
