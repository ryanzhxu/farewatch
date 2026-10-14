import type { Env } from "../env";
import { LONG_WEEKEND_SCAN } from "../config";
import { computeUpcomingLongWeekends } from "../lib/holidays";
import { searchIgnav } from "../providers/ignav";
import { logPriceCheck, getRollingMedian, alreadyAlerted, recordAlert } from "../lib/db";
import { sendAlert } from "../lib/email";

export async function runLongWeekendScan(env: Env): Promise<void> {
  const longWeekends = computeUpcomingLongWeekends(new Date(), LONG_WEEKEND_SCAN.monthsAhead).slice(
    0,
    LONG_WEEKEND_SCAN.trackNextN
  );

  for (const lw of longWeekends) {
    for (const destination of LONG_WEEKEND_SCAN.destinations) {
      const offers = await searchIgnav(
        { origin: LONG_WEEKEND_SCAN.origin, destination, dateOut: lw.departDate, dateIn: lw.returnDate },
        env
      ).catch((err) => {
        console.error(`ignav search failed for ${destination}`, err);
        return [];
      });

      if (!offers.length) continue;
      const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
      await logPriceCheck(env, "long_weekend", LONG_WEEKEND_SCAN.origin, destination, lw.departDate, lw.returnDate, cheapest, true);

      const median = await getRollingMedian(env, LONG_WEEKEND_SCAN.origin, destination);
      if (median === null) continue;
      const dropPct = (median - cheapest.price) / median;
      if (dropPct < LONG_WEEKEND_SCAN.dealThresholdPct) continue;

      const dedupeKey = `long_weekend:${destination}:${lw.departDate}:${Math.round(cheapest.price)}`;
      if (await alreadyAlerted(env, dedupeKey)) continue;

      await sendAlert(
        env,
        `Deal: YVR to ${destination} for ${lw.holidayName} weekend - $${cheapest.price}`,
        `<p>${Math.round(dropPct * 100)}% below the usual price for this route.</p>
         <ul>
           <li>Depart: ${lw.departDate} (evening before the ${lw.holidayName} long weekend)</li>
           <li>Return: ${lw.returnDate}</li>
           <li>Price: $${cheapest.price} ${cheapest.currency} (source: ${cheapest.source})</li>
         </ul>`
      );
      await recordAlert(
        env,
        dedupeKey,
        "long_weekend",
        LONG_WEEKEND_SCAN.origin,
        destination,
        lw.departDate,
        lw.returnDate,
        cheapest.price,
        cheapest.source
      );
    }
  }
}
