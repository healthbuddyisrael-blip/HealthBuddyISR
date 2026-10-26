"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

/** Coalesces bursts (one save touches several tables) into one refresh. */
const debounceMs = 400;
/** Only while the channel is down: re-read authoritative data at this pace. */
const fallbackMs = 60_000;
/**
 * Even while the channel reports healthy, a visible page re-reads at this
 * pace: a single lost broadcast can never leave it stale for longer.
 */
const safetyMs = 120_000;
/** Returning to a tab hidden at least this long re-reads the page. */
const staleAfterHiddenMs = 5_000;

/**
 * Cross-session synchronization. Subscribes to this user's private Realtime
 * Broadcast topic (authorized by RLS on realtime.messages, see migration
 * 20261025000200) and re-renders the current route's server data with
 * router.refresh() — the same mechanism used after the user's own saves — so
 * every count, status and alert is re-derived from the database. Missed events
 * are recovered by refreshing after a reconnect, on network recovery, when the
 * tab returns to the foreground and by a slow periodic re-read of visible
 * pages (safetyMs). One channel per tab; no row data is sent.
 */
export function LiveRefresh({ topic }: { topic: string }) {
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);
  useEffect(() => {
    const supabase = createClient();
    const root = document.documentElement;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let staleWhileHidden = false;
    let hiddenAt = 0;
    let subscribedOnce = false;
    let healthy = false;
    let lastRefresh = Date.now();
    let channel: ReturnType<typeof supabase.channel> | undefined;
    const refresh = () => {
      if (disposed) return;
      if (document.visibilityState === "hidden") {
        staleWhileHidden = true;
        return;
      }
      staleWhileHidden = false;
      lastRefresh = Date.now();
      routerRef.current.refresh();
    };
    const schedule = (delay = debounceMs) => {
      clearTimeout(timer);
      timer = setTimeout(refresh, delay);
    };
    const setState = (state: string) => {
      root.dataset.liveSync = state;
    };
    setState("connecting");
    void (async () => {
      // Private channels need the user's JWT; later token refreshes are
      // forwarded to Realtime by supabase-js automatically.
      try {
        await supabase.realtime.setAuth();
      } catch {
        // The channel reports the failure below; fallback polling covers it.
      }
      if (disposed) return;
      channel = supabase
        .channel(topic, { config: { private: true } })
        .on("broadcast", { event: "change" }, () => schedule())
        .subscribe((status) => {
          if (disposed) return;
          if (status === "SUBSCRIBED") {
            // Reconnected: events sent while disconnected were not delivered.
            if (subscribedOnce && !healthy) schedule(0);
            subscribedOnce = true;
            healthy = true;
            setState("live");
          } else {
            healthy = false;
            setState(status === "CLOSED" ? "closed" : "reconnecting");
          }
        });
    })();
    const fallback = setInterval(() => {
      if (!healthy || Date.now() - lastRefresh >= safetyMs) refresh();
    }, fallbackMs);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (staleWhileHidden || Date.now() - hiddenAt >= staleAfterHiddenMs)
        schedule(0);
    };
    const onOnline = () => schedule(0);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      if (channel) void supabase.removeChannel(channel);
      delete root.dataset.liveSync;
    };
  }, [topic]);
  return null;
}
