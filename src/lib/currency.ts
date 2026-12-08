/**
 * The currencies a visitor may ask to be quoted in.
 *
 * There is no conversion anywhere in this app and no FX service behind it:
 * SerpApi takes a `currency` parameter and quotes in it, so the price in the
 * email is the price that was searched for. Ryan's decision, 2026-12-07 --
 * don't build what the provider already does.
 *
 * The real cost of that choice is in the rolling median, which is per
 * currency: a route first priced in EUR has no "usual" to compare against
 * until it builds one. See getRollingMedian.
 */
export interface Currency {
  code: string;
  symbol: string;
  name: string;
}

/**
 * Deliberately short. Every entry here is one more median history to fill,
 * and a list of forty would mostly be currencies nobody picks splitting the
 * price history of the routes that do get picked.
 */
export const SUPPORTED_CURRENCIES: Currency[] = [
  { code: "CAD", symbol: "$", name: "Canadian dollar" },
  { code: "USD", symbol: "$", name: "US dollar" },
  { code: "EUR", symbol: "€", name: "Euro" },
  { code: "GBP", symbol: "£", name: "Pound sterling" },
  { code: "AUD", symbol: "$", name: "Australian dollar" },
  { code: "HKD", symbol: "$", name: "Hong Kong dollar" },
  { code: "JPY", symbol: "¥", name: "Japanese yen" },
  { code: "SGD", symbol: "$", name: "Singapore dollar" },
];

export const DEFAULT_CURRENCY = "CAD";

export function isSupportedCurrency(code: string): boolean {
  return SUPPORTED_CURRENCIES.some((c) => c.code === code.trim().toUpperCase());
}

/** Normalises anything untrusted to a code we will actually send. */
export function toCurrency(value: unknown): string {
  const code = String(value ?? "").trim().toUpperCase();
  return isSupportedCurrency(code) ? code : DEFAULT_CURRENCY;
}

/**
 * "$900 CAD" rather than "$900": four of the eight currencies here share the
 * dollar sign, so the symbol alone never says which one it is.
 */
export function formatMoney(amount: number, code: string): string {
  const found = SUPPORTED_CURRENCIES.find((c) => c.code === code);
  return found ? `${found.symbol}${amount} ${found.code}` : `${amount} ${code}`;
}
