const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
const DEFAULT_PORT = process.env.NEXT_PUBLIC_SERVER_PORT || "8787";

function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOST_RE.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Resolves the backend HTTP base URL.
 * - Uses explicit non-localhost `NEXT_PUBLIC_SERVER_URL` when configured.
 * - Otherwise dynamically follows `window.location.hostname` + `SERVER_PORT`
 *   so LAN IP access (e.g. http://192.168.x.x:3000) connects seamlessly.
 */
export function getServerHttpUrl(): string {
  if (process.env.NEXT_PUBLIC_LOCAL_APP === "1") return "";
  const envUrl = process.env.NEXT_PUBLIC_SERVER_URL?.trim();
  if (typeof window === "undefined") {
    return (envUrl || `http://localhost:${DEFAULT_PORT}`).replace(/\/$/, "");
  }
  const pageHost = window.location.hostname;
  if (envUrl && !(isLocalUrl(envUrl) && !LOCAL_HOST_RE.test(pageHost))) {
    return envUrl.replace(/\/$/, "");
  }
  const proto = window.location.protocol === "https:" ? "https:" : "http:";
  return `${proto}//${pageHost}:${DEFAULT_PORT}`;
}

/**
 * Resolves the backend WebSocket URL.
 * Automatically uses `ws://` / `wss://` with the current page hostname when accessed over LAN.
 */
export function getServerWsUrl(): string {
  if (process.env.NEXT_PUBLIC_LOCAL_APP === "1" && typeof window !== "undefined") {
    return window.location.origin.replace(/^http/, "ws") + "/ws";
  }
  const envWs = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (typeof window === "undefined") {
    return envWs || `ws://localhost:${DEFAULT_PORT}/ws`;
  }
  const pageHost = window.location.hostname;
  if (envWs && !(isLocalUrl(envWs) && !LOCAL_HOST_RE.test(pageHost))) {
    return envWs;
  }
  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${wsProto}//${pageHost}:${DEFAULT_PORT}/ws`;
}

/**
 * Rewrites relative `/audio/...` or stale `http://localhost:8787/audio/...` URLs
 * to the reachable backend host when accessed from another machine on the LAN.
 */
export function resolveAudioUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  if (rawUrl.startsWith("/")) {
    return `${getServerHttpUrl()}${rawUrl}`;
  }
  if (typeof window !== "undefined" && !LOCAL_HOST_RE.test(window.location.hostname) && isLocalUrl(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      return `${getServerHttpUrl()}${parsed.pathname}${parsed.search}`;
    } catch {
      return rawUrl;
    }
  }
  return rawUrl;
}
