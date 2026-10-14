export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}
