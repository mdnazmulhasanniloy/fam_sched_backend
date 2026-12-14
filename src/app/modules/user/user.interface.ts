import { Model, Types } from 'mongoose';

export interface IUser {
  _id: Types.ObjectId | string;
  status: string;
  profile: string;
  name: string;
  email: string;
  bio: string;
  phoneNumber: string;
  password: string;
  notification: boolean;
  alert: string;
  timezone: string;
  // profile Details
  gender: 'Male' | 'Female' | 'Others';
  dateOfBirth: string;
  customerId: string;
  loginWth: 'google' | 'apple' | 'facebook' | 'credentials';
  role: string;
  address?: string;
  needsPasswordChange: boolean;
  temporaryPasswordExpiresAt?: Date | null;
  inviteTokenHash?: string | null;
  inviteTokenExpiresAt?: Date | null;
  inviteTokenEmail?: string | null;
  passwordChangedAt?: Date;
  isDeleted: boolean;
  expireAt: Date;
  fcmToken: string;
  verification: {
    otp: string | number;
    expiresAt: Date;
    status: boolean;
    attempts?: number;
  };
  passwordReset?: {
    otpHash?: string | null;
    expiresAt?: Date | null;
    attempts?: number;
    nonce?: string | null;
    nonceExpiresAt?: Date | null;
  } | null;
  device: {
    ip: string;
    browser: string;
    os: string;
    device: string;
    lastLogin: string;
  };
}

export interface UserModel extends Model<IUser> {
  isUserExist(email: string): Promise<IUser>;
  IsUserExistId(id: string): Promise<IUser>;
  IsUserExistUserName(userName: string): Promise<IUser>;
  getAdmin(): Promise<IUser>;

  isPasswordMatched(
    plainTextPassword: string,
    hashedPassword: string,
  ): Promise<boolean>;
}
