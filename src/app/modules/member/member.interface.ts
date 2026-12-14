import { Model, ObjectId } from 'mongoose';

export type TMemberStatus = 'pending' | 'active';
export type TMemberRole = 'user' | 'member_admin';

export interface IMember {
  _id?: ObjectId | string;
  user: ObjectId;
  member: ObjectId;
  status: TMemberStatus;
  activatedAt?: Date | null;
  role?: TMemberRole;
}

export interface IMemberCreate {
  user: string;
  email: string;
  name: string;
  role?: 'user' | 'admin' | 'member_admin';
  password?: string;
}

export type IMemberModules = Model<IMember, Record<string, unknown>>;
