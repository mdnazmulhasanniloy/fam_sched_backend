import { z } from 'zod';
import { Role, USER_ROLE } from '../user/user.constants';

const loginZodValidationSchema = z.object({
  body: z.object({
    fcmToken: z.string({
      required_error: 'Fcm token is required!',
    }),
    email: z.string({
      required_error: 'Email is required!',
    }),
    password: z.string({
      required_error: 'Password is required!',
    }),
  }),
});

const refreshTokenValidationSchema = z.object({
  cookies: z.object({
    refreshToken: z.string({
      required_error: 'Refresh token is required!',
    }),
  }),
});

const googleLogin = z.object({
  body: z.object({
    fcmToken: z.string().optional().nullable(),
    token: z.string({
      required_error: 'Token is Required',
    }),
  }),
  role: z.enum([...Role] as [string, ...string[]]).default(USER_ROLE.user),
});
const appleLogin = z.object({
  body: z.object({
    fcmToken: z.string().optional().nullable(),
    token: z.string({
      required_error: 'Token is Required',
    }),
  }),
  role: z.enum([...Role] as [string, ...string[]]).default(USER_ROLE.user),
});

const acceptInviteSchema = z.object({
  body: z.object({
    token: z.string({ required_error: 'Invite token is required' }),
    password: z.string({ required_error: 'Password is required' }).min(6),
    confirmPassword: z.string({
      required_error: 'Confirm password is required',
    }),
  }),
});

export const authValidation = {
  refreshTokenValidationSchema,
  loginZodValidationSchema,
  googleLogin,
  appleLogin,
  acceptInviteSchema,
};
