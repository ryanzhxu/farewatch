import type { Env } from "../env";
import { CALENDAR_SCREENING_ENABLED, ALERTS } from "../config";
import { sendAlert } from "./email";
import { renderConfirmationEmail } from "./confirmationEmail";
import { ensurePasscodeForClient } from "./editAccess";
import { toCurrency } from "./currency";
import { createWatch, listAllWatches, setWatchActive, type WatchInput } from "./watches";
import { simplePoolSize, buildWeekendPool, type NormalizedWatch } from "../jobs/watchPool";
import { sweepCallCost } from "../jobs/calendarPlan";

/**
 * An incoming ask from the public subscribe page, before anyone has agreed to
 * spend budget on it.
 *
 * Kept in its own table rather than as an inactive watch, for two reasons: an
 * unapproved ask can then never cost a SerpApi call by accident, and a
 * rejection leaves a record instead of a disabled watch row nobody can
 * explain later.
 */
export interface RequestInput {
  /** 'one_way' ignores the return window entirely. */
  tripType?: "return" | "one_way";
  /**
   * Optional. The form asks only for an email: a name adds nothing the
   * reviewer needs and is one more piece of personal data to hold.
   */
  /** Nights. Narrows what the date windows would otherwise admit. */
  tripLengthMin?: number | null;
  tripLengthMax?: number | null;
  name?: string;
  email: string;
  origin: string;
  destinations: string[];
  departStart: string;
  departEnd: string;
  returnStart: string;
  returnEnd: string;
  maxPriceCad: number;
  /** What SerpApi is asked to quote in. Defaults to CAD. */
  currency?: string;
  /** Asked for at submission time, so approval does not have to invent it. */
  reportEverySearch?: boolean;
}

export interface PendingRequest extends RequestInput {
  id: string;
  status: string;
  createdAt: string;
  /** What approving this would add to every sweep. The reviewer's whole decision. */
  callsPerSweep: number;
}

/**
 * A request has no pool type and no Saturday rule -- the public form does not
 * offer them -- so it costs what a plain watch of that shape would cost.
 */
function asNormalized(r: RequestInput & { id: string }): NormalizedWatch {
  return {
    id: r.id,
    origin: r.origin,
    cities: r.destinations.map((code) => ({ code, nearby: false })),
    departStart: r.departStart,
    departEnd: r.departEnd,
    returnStart: r.returnStart,
    returnEnd: r.returnEnd,
    maxPriceCad: r.maxPriceCad,
    currency: toCurrency(r.currency),
    requireSaturdayArrival: false,
    medianThresholdPct: null,
    poolType: null,
    reportEverySearch: r.reportEverySearch ?? false,
    tripType: r.tripType === "one_way" ? "one_way" : "return",
    tripLengthMin: r.tripLengthMin ?? null,
    tripLengthMax: r.tripLengthMax ?? null,
  };
}

// Same rule the runner uses, so a quote cannot drift from what a sweep
// actually spends: weekend pools are built to be counted, simple pools are
// the ones that explode and get counted arithmetically.
const poolSizeFor = (w: NormalizedWatch) =>
  w.poolType === null ? simplePoolSize(w) : buildWeekendPool(w, new Date()).length;

/**
 * The most a single request may cost per sweep.
 *
 * Lowered 2026-12-12 from 16 to 8, alongside trimming the public form's
 * give-or-take to ±3 nights: at 16, one subscriber's worst case could eat a
 * third of the whole 42-call daily budget, leaving room for only two such
 * subscribers at once. 8 keeps that worst case to roughly a sixth of the
 * budget, so more subscribers fit before the allocator starts handing
 * anyone zero calls a day.
 *
 * This does reject the shape of one watch already in production
 * (ruther_yyz, cost 16, no trip length stated) if it were resubmitted as a
 * NEW request -- it does not touch the watch itself, only new asks through
 * this queue. Its owner can still narrow their own trip length on the
 * self-edit page, or Ryan can edit it directly through /admin/api/watches,
 * which this ceiling never applied to.
 *
 * With trip length stated this is still a generous allowance: "about a week
 * in May" costs about 5. It only bites on requests that are genuinely
 * open-ended.
 */
export const MAX_REQUEST_CALLS_PER_SWEEP = 8;

export const callsPerSweepFor = (w: NormalizedWatch): number =>
  sweepCallCost(w, CALENDAR_SCREENING_ENABLED, poolSizeFor);

export async function createRequest(env: Env, input: RequestInput): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO requests (id, name, email, origin, destinations, depart_start, depart_end,
       return_start, return_end, max_price_cad, trip_type, trip_length_min, trip_length_max, currency, report_every_search, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  )
    .bind(
      id,
      input.name ?? "",
      input.email,
      input.origin,
      JSON.stringify(input.destinations.map((code) => ({ code, nearby: false }))),
      input.departStart,
      input.departEnd,
      input.returnStart,
      input.returnEnd,
      input.maxPriceCad,
      input.tripType === "one_way" ? "one_way" : "return",
      input.tripLengthMin ?? null,
      input.tripLengthMax ?? null,
      toCurrency(input.currency),
      input.reportEverySearch ? 1 : 0,
      new Date().toISOString()
    )
    .run();
  return id;
}

export async function pendingRequests(env: Env): Promise<PendingRequest[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM requests WHERE status = 'pending' ORDER BY created_at ASC`
  ).all<Record<string, string | number>>();

  return (results ?? []).map((r) => {
    const input: RequestInput & { id: string } = {
      id: String(r.id),
      name: String(r.name),
      email: String(r.email),
      origin: String(r.origin),
      destinations: (JSON.parse(String(r.destinations)) as { code: string }[]).map((d) => d.code),
      departStart: String(r.depart_start),
      departEnd: String(r.depart_end),
      returnStart: String(r.return_start),
      returnEnd: String(r.return_end),
      maxPriceCad: Number(r.max_price_cad),
      currency: toCurrency(r.currency),
      tripType: r.trip_type === "one_way" ? "one_way" : "return",
      tripLengthMin: r.trip_length_min === null || r.trip_length_min === undefined ? null : Number(r.trip_length_min),
      tripLengthMax: r.trip_length_max === null || r.trip_length_max === undefined ? null : Number(r.trip_length_max),
      reportEverySearch: r.report_every_search === 1,
    };
    return {
      ...input,
      status: String(r.status),
      createdAt: String(r.created_at),
      callsPerSweep: callsPerSweepFor(asNormalized(input)),
    };
  });
}

/**
 * Turns an approved ask into a real watch addressed to the person who asked.
 *
 * Throws on a request that is not pending. Approving twice would silently
 * create a second watch and double the budget that request costs, with
 * nothing in the UI to show why the number moved.
 */
export async function approveRequest(env: Env, id: string): Promise<string> {
  const [req] = (await pendingRequests(env)).filter((r) => r.id === id);
  if (!req) throw new Error(`request ${id} is not pending`);

  const input: WatchInput = {
    name: req.name ? `${req.name} (${req.email})` : req.email,
    origin: req.origin,
    destinationType: "cities",
    destinations: req.destinations,
    departStart: req.departStart,
    departEnd: req.departEnd,
    returnStart: req.returnStart,
    returnEnd: req.returnEnd,
    maxPriceCad: req.maxPriceCad,
    currency: toCurrency(req.currency),
    recipientEmail: req.email,
    priorityWeight: 1,
    tripType: req.tripType ?? "return",
    tripLengthMin: req.tripLengthMin ?? null,
    tripLengthMax: req.tripLengthMax ?? null,
    reportEverySearch: req.reportEverySearch,
  };
  const watchId = await createWatch(env, input);
  // createWatch inserts active = 0. Approval is a terminal action in the
  // queue design, so it has to activate too -- otherwise "Approve" quietly
  // produces a paused watch and the requester is never told anything,
  // which is the worst of both outcomes. This is also the moment the budget
  // the capacity bar warns about is actually committed.
  await setWatchActive(env, watchId, true);

  await env.DB.prepare(
    `UPDATE requests SET status = 'approved', watch_id = ?, decided_at = ? WHERE id = ?`
  )
    .bind(watchId, new Date().toISOString(), id)
    .run();

  // The only word a subscriber gets before a fare drops, so it is sent here
  // and nowhere else. Deliberately AFTER the watch is live and inside its own
  // catch: a watch that runs while its owner was never told is recoverable by
  // resending, but a request left unapproved because Resend had a bad minute
  // is a silent dead end for everyone involved.
  // Minted here so the very first email can print it. A code created lazily
  // on the first edit attempt would mean the email that carries it is the one
  // email that cannot carry it.
  const client = await env.DB.prepare(`SELECT client_id FROM watches WHERE id = ?`)
    .bind(watchId)
    .first<{ client_id: number | null }>();
  const passcode = client?.client_id != null
    ? await ensurePasscodeForClient(env, client.client_id)
    : undefined;

  try {
    const watch = await listAllWatches(env).then((all) => all.find((w) => w.id === watchId));
    const { subject, html } = renderConfirmationEmail({
      origin: req.origin,
      destination: req.destinations[0],
      departStart: req.departStart,
      departEnd: req.departEnd,
      tripType: req.tripType ?? "return",
      tripLengthMin: req.tripLengthMin,
      tripLengthMax: req.tripLengthMax,
      maxPriceCad: req.maxPriceCad,
      currency: toCurrency(req.currency),
      unsubscribeUrl: watch?.unsubscribeToken
        ? `${ALERTS.publicBaseUrl}/u/${watch.unsubscribeToken}`
        : undefined,
      editUrl: watch?.unsubscribeToken
        ? `${ALERTS.publicBaseUrl}/edit/${watch.unsubscribeToken}`
        : undefined,
      passcode,
    });
    await sendAlert(env, subject, html, req.email);
  } catch (err: unknown) {
    console.error("confirmation email failed", watchId, err);
  }

  return watchId;
}

/** Keeps the row. The queue is an audit trail, not a spool that forgets. */
export async function rejectRequest(env: Env, id: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE requests SET status = 'rejected', decided_at = ? WHERE id = ? AND status = 'pending'`
  )
    .bind(new Date().toISOString(), id)
    .run();
}

/**
 * What the ACTIVE watches already commit per sweep -- the filled part of the
 * capacity bar. Inactive watches are excluded because a paused watch spends
 * nothing, and showing it as committed would make the budget look fuller than
 * it is and cause a reviewer to reject something they could afford.
 */
export async function committedCallsPerSweep(env: Env): Promise<number> {
  const watches = await listAllWatches(env);
  return watches.filter((w) => w.active).reduce((sum, w) => sum + callsPerSweepFor(w), 0);
}
