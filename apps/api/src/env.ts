export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV: string;
  LLM_BASE_URL: string;
  LLM_MODEL: string;
  SESSION_SECRET: string;
  ENCRYPTION_KEY?: string;
  LLM_API_KEY?: string;
}

export interface AuthContextUser {
  id: string;
  username: string;
  createdAt: string;
}

export interface AppVariables {
  user?: AuthContextUser;
  sessionId?: string;
}
