export function checkBasicAuth(authHeader: string | null, expectedPassword: string): boolean {
  if (!authHeader?.startsWith("Basic ")) return false;
  try {
    const decoded = atob(authHeader.slice("Basic ".length));
    const colonIndex = decoded.indexOf(":");
    if (colonIndex === -1) return false;
    return decoded.slice(colonIndex + 1) === expectedPassword;
  } catch {
    return false;
  }
}
