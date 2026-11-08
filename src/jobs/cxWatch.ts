import type { Env } from "../env";
import { CX_WATCH, JOB_PAUSED } from "../config";
import { reserveSerpApiCall, searchWithRetry } from "../lib/quota";
import { logPriceCheck, alreadyAlerted, recordAlert } from "../lib/db";
import { sendAlert, escapeHtml } from "../lib/email";
import { addDays, toDateString } from "../lib/dates";

function candidateDatesForWindow(
  year: number,
  window: (typeof CX_WATCH.windows)[number]
): { dateOut: string; dateIn: string }[] {
  const [startMonth, startDay] = window.outboundStart.split("-").map(Number);
  const [endMonth, endDay] = window.outboundEnd.split("-").map(Number);
  const start = new Date(Date.UTC(year, startMonth - 1, startDay));
  const end = new Date(Date.UTC(year, endMonth - 1, endDay));
  const spanDays = Math.round((end.getTime() - start.getTime()) / 86400000);
  const step = Math.max(1, Math.floor(spanDays / (CX_WATCH.candidatesPerWindow - 1)));

  const dates: { dateOut: string; dateIn: string }[] = [];
  for (let i = 0; i < CX_WATCH.candidatesPerWindow; i++) {
    const dateOut = addDays(start, i * step);
    if (dateOut > end) break;
    const dateIn = addDays(dateOut, window.tripLengthDays);
    dates.push({ dateOut: toDateString(dateOut), dateIn: toDateString(dateIn) });
  }
  return dates;
}

export async function runCxWatch(env: Env): Promise<void> {
  if (JOB_PAUSED.cxWatch) return;
  const now = new Date();
  const year = now.getUTCFullYear();

  for (const window of CX_WATCH.windows) {
    const candidates = candidateDatesForWindow(year, window);
    for (const { dateOut, dateIn } of candidates) {
      if (new Date(dateOut) < now) continue;
      const reservation = await reserveSerpApiCall(env);
      if (!reservation) return; // every account's daily budget is exhausted; nothing else to do this run

      const { offers, priceInsights } = await searchWithRetry(
        env,
        { origin: CX_WATCH.origin, destination: CX_WATCH.destination, dateOut, dateIn },
        reservation,
        "cx_watch"
      );
      const matching = offers.filter((o) => {
        const normalized = o.flightNumbers.map((f) => f.replace(/\s/g, "").toUpperCase());
        const hasOutbound = CX_WATCH.outboundFlightNumbers.some((fn) => normalized.includes(fn));
        const hasReturn = CX_WATCH.returnFlightNumbers.some((fn) => normalized.includes(fn));
        return hasOutbound && hasReturn;
      });

      for (const offer of offers) {
        await logPriceCheck(
          env,
          "cx_watch",
          CX_WATCH.origin,
          CX_WATCH.destination,
          dateOut,
          dateIn,
          offer,
          matching.includes(offer),
          priceInsights
        );
      }

      if (matching.length === 0) continue;

      const cheapest = matching.reduce((a, b) => (a.price < b.price ? a : b));
      const dedupeKey = `cx_watch:${dateOut}:${dateIn}:${Math.round(cheapest.price)}`;
      if (await alreadyAlerted(env, dedupeKey)) continue;

      await sendAlert(
        env,
        `CX865/982 available: $${cheapest.price} ${cheapest.currency} (${dateOut} to ${dateIn})`,
        `<p>Found CX865/CX982 availability for your YVR-CAN route.</p>
         <ul>
           <li>Depart: ${dateOut}</li>
           <li>Return: ${dateIn}</li>
           <li>Price: $${cheapest.price} ${cheapest.currency} (source: ${cheapest.source})</li>
         </ul>
         <details>
           <summary style="cursor:pointer; font-size:11px; color:#8a8172; letter-spacing:1px; text-transform:uppercase;">Full SerpApi flight data</summary>
           <pre style="margin:10px 0 0 0; padding:12px; background-color:#f0ece2; border-radius:4px; font-size:11px; line-height:1.5; color:#5a5346; white-space:pre-wrap; word-break:break-word;">${escapeHtml(JSON.stringify(cheapest.raw, null, 2))}</pre>
         </details>`
      );
      await recordAlert(
        env,
        dedupeKey,
        "cx_watch",
        CX_WATCH.origin,
        CX_WATCH.destination,
        dateOut,
        dateIn,
        cheapest.price,
        cheapest.source
      );
    }
  }
}
