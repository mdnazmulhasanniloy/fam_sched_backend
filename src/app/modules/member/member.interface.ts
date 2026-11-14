import { Model, ObjectId } from 'mongoose';

export type TMemberStatus = 'pending' | 'active';

export interface IMember {
  _id?: ObjectId | string;
  user: ObjectId;
  member: ObjectId;
  status: TMemberStatus;
  activatedAt?: Date | null;
}

export interface IMemberCreate {
  user: string;
  email: string;
  name: string;
  role?: 'user' | 'admin';
  password?: string;
}

export type IMemberModules = Model<IMember, Record<string, unknown>>;
