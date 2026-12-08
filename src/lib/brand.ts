/**
 * The wordmark, in one place.
 *
 * Four pages and two emails draw it. Each used to carry its own font-size, so
 * they agreed only by coincidence -- and when one was adjusted the others
 * quietly disagreed. Importing the number makes drift impossible, which is
 * better than a test that notices it afterwards.
 *
 * Enlarged from 14px on 2026-12-07: at 14 it read as a footer credit rather
 * than the name of the thing, especially on a phone where it sits alone above
 * the fold.
 */
export const WORDMARK_PX = 18;

/** The mint dot beside it, kept proportional at roughly three quarters. */
export const WORDMARK_DOT_PX = 14;
