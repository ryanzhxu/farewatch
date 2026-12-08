export interface Env {
  DB: D1Database;
  SERPAPI_KEY: string;
  SERPAPI_KEY_2: string;
  SERPAPI_KEY_3: string;
  SERPAPI_KEY_4: string;
  SERPAPI_KEY_5: string;
  SERPAPI_KEY_6: string;
  IGNAV_API_KEY: string;
  RESEND_API_KEY: string;
  RUN_TOKEN: string;
  // The owner's own address: default recipient for status reports, and the
  // BCC on every client alert. A secret rather than a constant because it is
  // personal data, and personal data in source ends up in git history, where
  // it cannot be taken back.
  OWNER_EMAIL: string;
  ADMIN_PASSWORD: string;
  // healthchecks.io ping key. Optional: a deploy without the secret set
  // still runs, it just reports nothing (see hcPing.ts).
  HC_PING_KEY?: string;
}
