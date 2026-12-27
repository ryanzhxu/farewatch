/** Shared by src/admin/pwa.ts and src/public/pwa.ts -- same install mechanics, different manifest/icons/colours. */

/** Decoded per request. A Worker starts cold often enough that caching the
 *  bytes in module scope buys nothing, and these are a few kilobytes. */
export function pngResponse(b64: string): Response {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Response(bytes, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" },
  });
}

/**
 * Deliberately caches nothing. On the admin page this is because a cached
 * app shell could show yesterday's queue, or keep a logged-out view alive
 * after the session ended; the public page has neither risk, but there's no
 * reason for the two installed surfaces to behave differently.
 */
export const EMPTY_SERVICE_WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
`;
