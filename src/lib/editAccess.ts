import type { Env } from "../env";
import { findWatchByUnsubscribeToken, type Watch } from "./watches";

/**
 * Who may change a search, and with what.
 *
 * The link in the email carries the watch's token; the passcode is the second
 * half. Both arrive in the same message, so against someone holding the
 * mailbox the code adds nothing -- what it defends is the LINK leaking on its
 * own: a scanner that follows it, a URL in a history or a referrer, a
 * screenshot of an address bar. Following the link alone reveals nothing and
 * changes nothing.
 */

/**
 * No O/0, no I/1/L. The code is read aloud, typed on a phone and sometimes
 * copied by hand off a screen, and a pair that looks alike in a sans-serif
 * face costs more in confusion than the entropy is worth.
 */
export const PASSCODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const PASSCODE_LENGTH = 6;

export function generatePasscode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(PASSCODE_LENGTH));
  // Rejection-free: the alphabet has 31 characters and 256 is not a multiple
  // of it, so a plain modulo is very slightly biased toward the first few
  // letters. At 31^6 (~887 million) that bias is far below anything that
  // matters here, and a rejection loop would be harder to read than the risk.
  return [...bytes].map((b) => PASSCODE_ALPHABET[b % PASSCODE_ALPHABET.length]).join("");
}

export interface EditTarget {
  watch: Watch;
  passcode: string;
}

/**
 * Resolves the token from an email link to the watch it names and the code
 * that unlocks it.
 *
 * Mints a passcode when the client has none. Subscribers approved before
 * passcodes existed would otherwise be permanently unable to edit, and the
 * mint is idempotent from the caller's point of view: the stored code is
 * returned on every later lookup.
 */
export async function findEditTarget(env: Env, token: string): Promise<EditTarget | null> {
  const watch = await findWatchByUnsubscribeToken(env, token);
  if (!watch) return null;

  const row = await env.DB.prepare(
    `SELECT c.id AS id, c.passcode AS passcode FROM watches w
       JOIN clients c ON c.id = w.client_id WHERE w.unsubscribe_token = ?`
  )
    .bind(token)
    .first<{ id: number; passcode: string | null }>();
  if (!row) return null;

  if (row.passcode) return { watch, passcode: row.passcode };

  const minted = generatePasscode();
  await env.DB.prepare(`UPDATE clients SET passcode = ? WHERE id = ?`)
    .bind(minted, row.id)
    .run();
  return { watch, passcode: minted };
}

/** Called at approval, so the confirmation email can print the code. */
export async function ensurePasscodeForClient(env: Env, clientId: number): Promise<string> {
  const row = await env.DB.prepare(`SELECT passcode FROM clients WHERE id = ?`)
    .bind(clientId)
    .first<{ passcode: string | null }>();
  if (row?.passcode) return row.passcode;

  const minted = generatePasscode();
  await env.DB.prepare(`UPDATE clients SET passcode = ? WHERE id = ?`).bind(minted, clientId).run();
  return minted;
}
