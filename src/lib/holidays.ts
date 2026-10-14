import { addDays, toDateString } from "./dates";

export interface LongWeekend {
  holidayName: string;
  holidayDate: string;
  departDate: string;
  returnDate: string;
}

function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): Date {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (weekday - first.getUTCDay() + 7) % 7;
  const day = 1 + offset + (n - 1) * 7;
  return new Date(Date.UTC(year, month - 1, day));
}

function victoriaDay(year: number): Date {
  const may24 = new Date(Date.UTC(year, 4, 24));
  const diff = (may24.getUTCDay() - 1 + 7) % 7;
  return addDays(may24, -diff);
}

// Fixed-date holidays are not shifted to the nearest weekday when they land on a
// weekend (no "observed" day) — a known simplification, fine since we only care
// about Monday/Friday holidays anyway.
function bcStatHolidays(year: number): { name: string; date: Date }[] {
  return [
    { name: "New Year's Day", date: new Date(Date.UTC(year, 0, 1)) },
    { name: "Family Day", date: nthWeekdayOfMonth(year, 2, 1, 3) },
    { name: "Good Friday", date: addDays(easterSunday(year), -2) },
    { name: "Victoria Day", date: victoriaDay(year) },
    { name: "Canada Day", date: new Date(Date.UTC(year, 6, 1)) },
    { name: "BC Day", date: nthWeekdayOfMonth(year, 8, 1, 1) },
    { name: "Labour Day", date: nthWeekdayOfMonth(year, 9, 1, 1) },
    { name: "Thanksgiving", date: nthWeekdayOfMonth(year, 10, 1, 2) },
    { name: "Remembrance Day", date: new Date(Date.UTC(year, 10, 11)) },
    { name: "Christmas Day", date: new Date(Date.UTC(year, 11, 25)) },
    { name: "Boxing Day", date: new Date(Date.UTC(year, 11, 26)) },
  ];
}

function classifyLongWeekend(holidayName: string, date: Date): LongWeekend | null {
  const weekday = date.getUTCDay();
  if (weekday === 1) {
    const depart = addDays(date, -3);
    return {
      holidayName,
      holidayDate: toDateString(date),
      departDate: toDateString(depart),
      returnDate: toDateString(date),
    };
  }
  if (weekday === 5) {
    const depart = addDays(date, -1);
    const ret = addDays(date, 2);
    return {
      holidayName,
      holidayDate: toDateString(date),
      departDate: toDateString(depart),
      returnDate: toDateString(ret),
    };
  }
  return null;
}

export function computeUpcomingLongWeekends(fromDate: Date, monthsAhead: number): LongWeekend[] {
  const horizon = addDays(fromDate, monthsAhead * 31);
  const years = new Set([fromDate.getUTCFullYear(), horizon.getUTCFullYear()]);

  const results: LongWeekend[] = [];
  for (const year of years) {
    for (const { name, date } of bcStatHolidays(year)) {
      const lw = classifyLongWeekend(name, date);
      if (!lw) continue;
      const depart = new Date(lw.departDate);
      if (depart >= fromDate && depart <= horizon) {
        results.push(lw);
      }
    }
  }
  return results.sort((a, b) => a.departDate.localeCompare(b.departDate));
}
