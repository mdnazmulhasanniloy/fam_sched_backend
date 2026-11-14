import { Error, Schema, model } from 'mongoose';
import config from '../../config';
import bcrypt from 'bcrypt';
import { IUser, UserModel } from './user.interface';
import { Login_With, Role, USER_ROLE } from './user.constants';

const userSchema: Schema<IUser> = new Schema(
  {
    //basic info
    name: {
      type: String,
      required: true,
      default: null,
    },

    email: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },

    password: {
      type: String,
      required: false,
    },
    role: {
      type: String,
      enum: Role,
      default: USER_ROLE.worker,
    },

    //profile info
    profile: {
      type: String,
      default: null,
    },

    gender: {
      type: String,
      enum: ['Male', 'Female', 'Others'],
      default: null,
    },
    dateOfBirth: {
      type: String,
      default: null,
    },

    phoneNumber: {
      type: String,
      required: false,
      sparse: true,
      trim: true,
      default: null,
    },

    address: {
      type: String,
      default: null,
    },

    //extra info
    customerId: {
      type: String,
      default: null,
    },

    loginWth: {
      type: String,
      enum: Login_With,
      default: Login_With.credentials,
    },
    notification: {
      type: Boolean,
      default: true,
    },
    alert: {
      type: String,
      enum: ['all', 'only_event_assigned'],
      default: 'all',
    },

    status: {
      type: String,
      enum: ['active', 'blocked'],
      default: 'active',
    },
    timezone: {
      type: String,
      default: 'UTC',
    },
    expireAt: {
      type: Date,
      default: () => {
        const expireAt = new Date();
        return expireAt.setMinutes(expireAt.getMinutes() + 20);
      },
    },
    needsPasswordChange: {
      type: Boolean,
    },
    temporaryPasswordExpiresAt: {
      type: Date,
      default: null,
    },
    inviteTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    inviteTokenExpiresAt: {
      type: Date,
      default: null,
    },
    inviteTokenEmail: {
      type: String,
      default: null,
    },
    fcmToken: {
      type: String,
      default: null,
    },

    passwordChangedAt: {
      type: Date,
    },

    verification: {
      otp: {
        type: Schema.Types.Mixed,
        default: 0,
      },
      expiresAt: {
        type: Date,
      },
      status: {
        type: Boolean,
        default: false,
      },
    },
    device: {
      ip: {
        type: String,
      },
      browser: {
        type: String,
      },
      os: {
        type: String,
      },
      device: {
        type: String,
      },
      lastLogin: {
        type: String,
      },
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  },
);

userSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
userSchema.pre('save', async function (next) {
  // eslint-disable-next-line @typescript-eslint/no-this-alias
  const user = this;
  if (this.password) {
    user.password = await bcrypt.hash(
      user.password,
      Number(config.bcrypt_salt_rounds),
    );
  }

  next();
});

userSchema.post(
  'save',
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function (error: Error, doc: any, next: (error?: Error) => void): void {
    doc.password = '';
    next();
  },
);

userSchema.statics.isUserExist = async function (email: string) {
  return await User.findOne({ email: email }).select('+password');
};
userSchema.statics.getAdmin = async function () {
  return await User.findOne({ role: USER_ROLE.admin }).select(
    '_id name email role phoneNumber profile',
  );
};

userSchema.statics.IsUserExistId = async function (id: string) {
  return await User.findById(id).select('+password');
};
userSchema.statics.isPasswordMatched = async function (
  plainTextPassword,
  hashedPassword,
) {
  return await bcrypt.compare(plainTextPassword, hashedPassword);
};

export const User = model<IUser, UserModel>('User', userSchema);
