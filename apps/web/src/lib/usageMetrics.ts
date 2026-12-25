"use client";

import { useEffect, useState } from "react";

export function parseUsageFlagFromSearch(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get("usage")?.toLowerCase() === "true";
}

export function withUsageParam(href: string, showUsage: boolean): string {
  if (!showUsage) return href;
  const [base, hash] = href.split("#");
  const [pathname, query = ""] = base.split("?");
  const params = new URLSearchParams(query);
  params.set("usage", "true");
  const qs = params.toString();
  return `${pathname}${qs ? `?${qs}` : ""}${hash ? `#${hash}` : ""}`;
}

export function useShowUsage(): boolean {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const sync = () => setShow(parseUsageFlagFromSearch(window.location.search));
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  return show;
}

export function formatDurationMs(ms?: number | null): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 2 : 1)}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem.toFixed(1)}s`;
}

export function formatTokens(n?: number | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return "0";
  return Math.round(n).toLocaleString("en-US");
}
