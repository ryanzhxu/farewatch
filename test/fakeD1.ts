import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A D1-shaped facade over a real in-memory SQLite database, with the project's
 * own migrations applied.
 *
 * Deliberately not a stub that pattern-matches SQL strings. Those pass whatever
 * query you feed them, so they prove the code issued a statement rather than
 * that the statement does the right thing -- a typo'd column or a WHERE clause
 * that matches nothing both look like success. Running the real migrations
 * against real SQLite means the budget ledger's `calls_used < ?` guard, the
 * INSERT OR IGNORE semantics, and the rotation cursor's arithmetic all behave
 * here as they do in production.
 *
 * Lives under test/ because tsconfig.json only includes src/, which keeps Node
 * built-ins like node:sqlite out of the Worker's type surface.
 */
export interface TestDb {
  DB: unknown;
  sqlite: DatabaseSync;
  /** Every statement executed, in order -- for asserting what the code did. */
  statements: string[];
}

function applyMigrations(db: DatabaseSync): void {
  const dir = join(process.cwd(), "migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(join(dir, file), "utf8"));
  }
}

export function createTestDb(): TestDb {
  const sqlite = new DatabaseSync(":memory:");
  applyMigrations(sqlite);
  const statements: string[] = [];

  const execute = (sql: string, params: unknown[]) => {
    statements.push(sql.trim().replace(/\s+/g, " "));
    const stmt = sqlite.prepare(sql);
    const bound = params.map((p) => (p === undefined ? null : p)) as never[];
    const isRead = /^\s*SELECT/i.test(sql);
    if (isRead) {
      const rows = stmt.all(...bound);
      return { rows, changes: 0 };
    }
    const info = stmt.run(...bound);
    return { rows: [], changes: Number(info.changes ?? 0) };
  };

  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...args: unknown[]) => statement(sql, args),
    all: async () => ({ results: execute(sql, params).rows }),
    first: async () => {
      const { rows } = execute(sql, params);
      return rows[0] ?? null;
    },
    run: async () => ({ meta: { changes: execute(sql, params).changes } }),
  });

  // batch() is part of the real D1 API. The fake has to carry it, or the
  // first production code that uses it fails here with "not a function",
  // which looks like a bug in the code rather than a gap in the fake.
  // Real D1 runs a batch as one transaction; sequential execution is faithful
  // enough for the single-writer, single-test use here.
  const DB = {
    prepare: (sql: string) => statement(sql),
    batch: async (stmts: { run: () => Promise<unknown> }[]) =>
      Promise.all(stmts.map((st) => st.run())),
  };
  return { DB, sqlite, statements };
}

export interface FakeEnvOptions {
  db?: TestDb;
}

// One source of truth for who "the owner" is in tests. Previously the tests
// compared against ALERTS.toEmail, a real personal address compiled into the
// source; when that moved to a secret the comparisons silently became
// `toBe(undefined)` and still passed shape-wise.
export const TEST_OWNER_EMAIL = "owner@example.com";

export function createTestEnv(options: FakeEnvOptions = {}) {
  const db = options.db ?? createTestDb();
  return {
    env: {
      DB: db.DB,
      SERPAPI_KEY: "key-a",
      SERPAPI_KEY_2: "key-b",
      SERPAPI_KEY_3: "key-c",
      SERPAPI_KEY_4: "key-d",
      SERPAPI_KEY_5: "key-e",
      SERPAPI_KEY_6: "key-f",
      IGNAV_API_KEY: "ignav",
      RESEND_API_KEY: "resend",
      RUN_TOKEN: "token",
      OWNER_EMAIL: TEST_OWNER_EMAIL,
      ADMIN_PASSWORD: "pw",
    } as never,
    db,
  };
}

/**
 * Inserts a watch row directly, bypassing the admin API's validation.
 *
 * It still does what createWatch does about identity: find-or-create a client
 * for the normalised address and issue a search ref. Without that, every
 * fixture would have null refs -- unlike anything the application actually
 * writes -- and tests would quietly pass on a shape production never sees.
 */
export function insertWatch(
  db: TestDb,
  overrides: Partial<Record<string, unknown>> = {}
): string {
  const row = {
    id: "w-test",
    name: "Test watch",
    origin: "YVR",
    destination_type: "cities",
    destinations: JSON.stringify([{ code: "YYZ", nearby: false }]),
    depart_start: "2026-12-19",
    depart_end: "2026-12-26",
    return_start: "2027-01-04",
    return_end: "2027-01-12",
    max_price_cad: 500,
    recipient_email: null,
    bcc_email: null,
    priority_weight: 1,
    active: 1,
    require_saturday_arrival: 0,
    median_threshold_pct: null,
    pool_type: null,
    report_every_search: 0,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
  const ref = () =>
    Math.floor(Math.random() * 0x10000).toString(16).toUpperCase().padStart(4, "0");

  const email = (row.recipient_email as string | null) ?? null;
  const normalised = (email ?? "").trim().toLowerCase() || "(owner)";
  db.sqlite
    .prepare(`INSERT OR IGNORE INTO clients (public_ref, email, email_normalised, created_at) VALUES (?, ?, ?, ?)`)
    .run(ref(), email, normalised, "2026-12-01T00:00:00.000Z");
  const client = db.sqlite.prepare(`SELECT id FROM clients WHERE email_normalised = ?`).get(normalised) as { id: number };

  const full = { ...row, client_id: client.id, public_ref: row.public_ref ?? ref() };
  const cols = Object.keys(full);
  db.sqlite
    .prepare(`INSERT INTO watches (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
    .run(...(Object.values(full) as never[]));
  return full.id as string;
}

export interface RecordedCall {
  url: string;
  engine: string | null;
  params: Record<string, string>;
}

/**
 * Routes fetch by URL so one test can serve the calendar engine, the
 * google_flights engine and Resend, and assert on exactly which were called.
 */
export function stubNetwork(handlers: {
  calendar?: () => unknown;
  flights?: () => unknown;
  onResend?: (body: unknown) => void;
}) {
  const calls: RecordedCall[] = [];
  const emails: unknown[] = [];

  const fetchImpl = async (input: unknown, init?: { body?: string }) => {
    const url = String(input);

    if (url.startsWith("https://api.resend.com/")) {
      const body = init?.body ? JSON.parse(init.body) : null;
      emails.push(body);
      handlers.onResend?.(body);
      return new Response(JSON.stringify({ id: "email-1" }), { status: 200 });
    }

    const parsed = new URL(url);
    const engine = parsed.searchParams.get("engine");
    calls.push({ url, engine, params: Object.fromEntries(parsed.searchParams) });

    if (engine === "google_flights_calendar") {
      return new Response(JSON.stringify(handlers.calendar?.() ?? { prices: [] }), { status: 200 });
    }
    if (engine === "google_flights") {
      return new Response(JSON.stringify(handlers.flights?.() ?? { best_flights: [] }), { status: 200 });
    }
    throw new Error(`unexpected fetch in test: ${url}`);
  };

  return { fetchImpl, calls, emails };
}
