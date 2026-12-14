import { z } from 'zod';

const createMemberSchema = z.object({
  body: z.object({
    name: z.string({ required_error: 'Name is required' }).trim().min(1),
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .email('Invalid email'),
    role: z.enum(['user', 'admin', 'member_admin']).default('user'),
    user: z.string().optional(),
  }),
});

const updateMemberRoleSchema = z.object({
  body: z.object({
    role: z.enum(['admin', 'member_admin', 'user'], {
      required_error: 'Role is required',
    }),
  }),
});

export const memberValidation = {
  createMemberSchema,
  updateMemberRoleSchema,
};
