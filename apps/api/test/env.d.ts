import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      ASSETS?: Fetcher;
      APP_ENV: string;
      LLM_BASE_URL: string;
      LLM_MODEL: string;
      SESSION_SECRET: string;
      ENCRYPTION_KEY?: string;
      LLM_API_KEY?: string;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
