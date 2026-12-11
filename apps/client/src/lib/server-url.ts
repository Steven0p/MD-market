/**
 * Turns what a person types as the server's address ("pos.magazen.ht", "https://pos.magazen.ht/…")
 * into the origin the API client needs. Null when it cannot be one; '' stays '' (same address as the page).
 */
export function normalizeServerUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return '';
  const scheme = /^https?:\/\//i.test(text);
  if (!scheme && text.includes('://')) return null;
  const typed = scheme ? text : `${isLocal(text) ? 'http' : 'https'}://${text}`;
  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
  // A bare word is a typing mistake; with its scheme or its port it is a machine of the shop's network.
  if (!scheme && !url.port && url.hostname !== 'localhost' && !url.hostname.includes('.') && !url.hostname.startsWith('[')) return null;
  return url.origin;
}

/** A server in the shop itself rarely has a certificate: no scheme means http there, https elsewhere. */
const isLocal = (host: string) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[\w-]+:\d+)/i.test(host);

/** Address the desktop and Android apps start with, given when they are built (never in the sources). */
export const defaultServerUrl = (): string =>
  normalizeServerUrl((import.meta.env.VITE_SERVER_URL as string | undefined) ?? '') ?? '';
