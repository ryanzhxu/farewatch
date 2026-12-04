export interface Env {
  DB: D1Database;
  SERPAPI_KEY: string;
  SERPAPI_KEY_2: string;
  SERPAPI_KEY_3: string;
  IGNAV_API_KEY: string;
  RESEND_API_KEY: string;
  RUN_TOKEN: string;
  ADMIN_PASSWORD: string;
  // healthchecks.io ping key. Optional: a deploy without the secret set
  // still runs, it just reports nothing (see hcPing.ts).
  HC_PING_KEY?: string;
}
