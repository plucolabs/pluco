"use client";

/**
 * In-app alerts for watched and owned/listed items, derived only from
 * real marketplace activity events. No push server exists, so browser
 * notifications are opt-in Notification API only while the site is open,
 * and copy says exactly that. Seen-state lives in localStorage.
 */

import { useEffect, useRef, useState } from "react";
import { readMarketActivity } from "@/lib/market/activity";
import { useWatchlist } from "@/lib/watchlist";
import { deriveAlerts, parseSeen, unseenAlerts, ALERTS_SEEN_KEY, ALERT_POLL_MS, type Alert } from "./alerts-core";

export * from "./alerts-core";

function readSeen(): string[] {
  try {
    return parseSeen(window.localStorage.getItem(ALERTS_SEEN_KEY));
  } catch {
    return [];
  }
}

function writeSeen(ids: string[]) {
  try {
    window.localStorage.setItem(ALERTS_SEEN_KEY, JSON.stringify(ids.slice(-500)));
  } catch {
    // Session-only seen state is acceptable.
  }
}

export type AlertsState = {
  alerts: Alert[];
  unseenCount: number;
  markAllSeen: () => void;
  notifyPermission: NotificationPermission | "unsupported";
  requestNotifications: () => Promise<void>;
};

/**
 * Polls the shared recent-activity window every 90s, but only when the
 * visitor watches something or has a wallet connected — no idle RPC load
 * for everyone else. First load baselines seen-state so opening the site
 * never fires a burst of notifications for old events.
 */
export function useAlerts(account: string | null): AlertsState {
  const { ids } = useWatchlist();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [seen, setSeen] = useState<string[]>([]);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"
  );
  const baselined = useRef(false);
  const idsKey = ids.join(",");
  const active = ids.length > 0 || Boolean(account);

  useEffect(() => {
    queueMicrotask(() => setSeen(readSeen()));
  }, []);

  useEffect(() => {
    if (!active) return;
    let live = true;
    async function poll() {
      // Hidden tabs do no RPC work; visibilitychange polls on return.
      if (document.visibilityState === "hidden") return;
      try {
        const page = await readMarketActivity();
        if (!live) return;
        const derived = deriveAlerts(page.events, idsKey ? idsKey.split(",") : [], account);
        setAlerts(derived);
        const seenNow = readSeen();
        if (!baselined.current) {
          baselined.current = true;
          if (seenNow.length === 0 && derived.length > 0) {
            const baseline = derived.map((a) => a.id);
            writeSeen(baseline);
            setSeen(baseline);
            return;
          }
        }
        const fresh = unseenAlerts(derived, seenNow);
        if (fresh.length && "Notification" in window && Notification.permission === "granted") {
          for (const alert of fresh.slice(0, 3)) {
            try {
              new Notification("PLUCO alert", { body: alert.text });
            } catch {
              // Notification construction can throw on some mobile browsers.
            }
          }
        }
      } catch {
        // Alerts are best-effort; a failed read keeps the last list.
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), ALERT_POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, idsKey, account]);

  return {
    alerts,
    unseenCount: unseenAlerts(alerts, seen).length,
    markAllSeen: () => {
      const next = [...new Set([...seen, ...alerts.map((a) => a.id)])];
      writeSeen(next);
      setSeen(next);
    },
    notifyPermission: permission,
    requestNotifications: async () => {
      if (!("Notification" in window)) return;
      try {
        setPermission(await Notification.requestPermission());
      } catch {
        setPermission(Notification.permission);
      }
    },
  };
}
