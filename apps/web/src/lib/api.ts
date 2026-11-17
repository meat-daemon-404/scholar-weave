import {
  ApiErrorSchema,
  AuthResponseSchema,
  HealthResponseSchema,
  LogoutResponseSchema,
  ProfilePlaceholderSchema,
  type AuthResponse,
  type HealthResponse,
  type LoginRequest,
  type LogoutResponse,
  type ProfilePlaceholder,
  type RegisterRequest,
} from '@zhicheng/shared';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  path: string,
  init: RequestInit | undefined,
  parser: { parse: (val: unknown) => T },
): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await response.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new ApiClientError(response.status, 'INVALID_RESPONSE', '服务端返回了非预期格式');
    }
  }

  if (!response.ok) {
    const parsedError = ApiErrorSchema.safeParse(json);
    if (parsedError.success) {
      throw new ApiClientError(
        response.status,
        parsedError.data.error.code,
        parsedError.data.error.message,
      );
    }
    throw new ApiClientError(
      response.status,
      'HTTP_ERROR',
      `请求失败（${response.status}），请稍后重试`,
    );
  }

  return parser.parse(json);
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return requestJson('/api/health', { method: 'GET' }, HealthResponseSchema);
  },

  getMe(): Promise<AuthResponse> {
    return requestJson('/api/auth/me', { method: 'GET' }, AuthResponseSchema);
  },

  register(payload: RegisterRequest): Promise<AuthResponse> {
    return requestJson(
      '/api/auth/register',
      { method: 'POST', body: JSON.stringify(payload) },
      AuthResponseSchema,
    );
  },

  login(payload: LoginRequest): Promise<AuthResponse> {
    return requestJson(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify(payload) },
      AuthResponseSchema,
    );
  },

  logout(): Promise<LogoutResponse> {
    return requestJson('/api/auth/logout', { method: 'POST' }, LogoutResponseSchema);
  },

  getProfilePlaceholder(): Promise<ProfilePlaceholder> {
    return requestJson('/api/profile', { method: 'GET' }, ProfilePlaceholderSchema);
  },
};
