import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from './constants';

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ApiErrorPayload = z.infer<typeof ApiErrorSchema>;

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
  commit: z.string(),
  rulesetEngine: z.string(),
  env: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const AuthUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  createdAt: z.string(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

const UsernameSchema = z
  .string()
  .trim()
  .min(USERNAME_MIN_LENGTH, `用户名至少需要 ${USERNAME_MIN_LENGTH} 个字符`)
  .max(USERNAME_MAX_LENGTH, `用户名不能超过 ${USERNAME_MAX_LENGTH} 个字符`)
  .regex(/^[^\s]+$/, '用户名不能包含空白字符');

const RegisterPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `密码至少需要 ${PASSWORD_MIN_LENGTH} 位`)
  .max(PASSWORD_MAX_LENGTH, `密码不能超过 ${PASSWORD_MAX_LENGTH} 位`);

export const RegisterRequestSchema = z.object({
  username: UsernameSchema,
  password: RegisterPasswordSchema,
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  username: z.string().trim().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthResponseSchema = z.object({
  user: AuthUserSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const LogoutResponseSchema = z.object({
  ok: z.literal(true),
});
export type LogoutResponse = z.infer<typeof LogoutResponseSchema>;

export const ProfilePlaceholderSchema = z.object({
  profile: z
    .object({
      id: z.string(),
      userId: z.string(),
      currentTerm: z.number().int().min(1).max(12),
    })
    .nullable(),
});
export type ProfilePlaceholder = z.infer<typeof ProfilePlaceholderSchema>;
