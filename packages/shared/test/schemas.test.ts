import { describe, expect, it } from 'vitest';
import {
  HealthResponseSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
} from '../src/index';

describe('shared schemas', () => {
  it('validates registration username trimming and password length >= 8', () => {
    const valid = RegisterRequestSchema.safeParse({
      username: '  光电子小陈  ',
      password: 'password123',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.username).toBe('光电子小陈');
    }

    const shortPwd = RegisterRequestSchema.safeParse({
      username: 'alice',
      password: '1234567',
    });
    expect(shortPwd.success).toBe(false);

    const spaceUsername = RegisterRequestSchema.safeParse({
      username: 'alice bob',
      password: 'password123',
    });
    expect(spaceUsername.success).toBe(false);
  });

  it('validates login requests and health response shape', () => {
    expect(LoginRequestSchema.safeParse({ username: '', password: 'abc' }).success).toBe(false);
    expect(
      HealthResponseSchema.safeParse({
        ok: true,
        version: '0.1.0',
        commit: 'abc1234',
        rulesetEngine: 'kernel-v1.0.0',
        env: 'preview',
      }).success,
    ).toBe(true);
  });
});
