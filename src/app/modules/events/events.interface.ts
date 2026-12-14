import { Model, ObjectId } from 'mongoose';
import { IUser } from '../user/user.interface';

interface IRemainder {
  value: number;
  unit: string;
}

export type TAssignmentStatus = 'pending' | 'accepted' | 'rejected';

export interface IEventInvitation {
  user: ObjectId | IUser | string;
  status: TAssignmentStatus;
  respondedAt?: Date | null;
  remindedAt?: Date | null;
}

export interface IEvents {
  _id: string;
  user: ObjectId | IUser;
  createdBy?: ObjectId | IUser | string;
  title: string;
  startEvent: Date;
  location: string;
  endEvent: Date;
  assignTo: ObjectId | IUser;
  includeInSchedule: ObjectId[] | IUser[];
  remainder1?: IRemainder;
  remainder2?: IRemainder;
  remainder3?: IRemainder;
  recurring: 'daily' | 'weekly' | 'monthly' | 'none';
  note: string;
  color: string;
  timezone: string;
  jobIds: string[];
  notifyHistory: Date[];
  assignmentStatus?: TAssignmentStatus;
  respondedAt?: Date | null;
  invitations?: IEventInvitation[];
  isAllDay?: boolean;
  isAssignMe: boolean;
  isDeleted: boolean;
  isCompleted: boolean;
}

export type IEventsModules = Model<IEvents, Record<string, unknown>>;
