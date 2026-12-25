// Recent chats for the Studio sidebar's claude.ai-style "Recent" list.
// Two kinds, distinguished by how the right-hand pane opens a thread:
// 'chat' = bare (opens at /studio), 'agent' = grounded (opens docked at
// /studio/apps/:app). Both are the same StudioChat component under the
// hood — the kind is just whether the saved thread carries an `app`.
// Mirrors useAppNav's fetch + poll + invalidate-event shape.

import { useEffect, useState } from "react";

export const RECENT_CHATS_INVALIDATE = "studio:recent-invalidate";
const POLL_MS = 30_000;

interface HistoryRow {
  id: string;
  title: string;
  updated_at: string;
  msg_count: number;
  app?: string;
}

export interface RecentChatItem {
  kind: "chat" | "agent";
  id: string;
  title: string;
  app?: string;
  updatedAt: number;
}

// `loaded` lets the sidebar tell "still fetching" apart from "genuinely no
// chats yet". Without it an empty list and a broken fetch look identical,
// which reads to the user as the whole section being missing.
//
// limit = 0 means UNCAPPED, and is what the sidebar uses. It splits the list
// into app-less "Recent" plus a per-app folder, so capping here would cap the
// combined set — a chatty app would push every app-less thread off "Recent"
// (and vice versa) rather than each list being independently deep.
// Callers cap their own slice after grouping.
export function useRecentChats(limit = 20): { items: RecentChatItem[]; loaded: boolean; failed: boolean } {
  const [items, setItems] = useState<RecentChatItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const tick = async () => {
      try {
        const r = await fetch("/api/v1/me/chats", { credentials: "include" });
        if (!r.ok) {
          // Say so. A failed fetch renders exactly like an empty history
          // ("No conversations yet"), so without this line a 401 from an
          // expired session is indistinguishable from having no chats —
          // which is precisely the ambiguity that makes "Recent is broken"
          // reports impossible to act on.
          console.warn(`[studio] recent chats unavailable: HTTP ${r.status}`);
          if (live) { setFailed(true); setLoaded(true); }
          return;
        }
        const j = await r.json();
        const rows: HistoryRow[] = j?.data?.chats || [];
        if (!live) return;
        // The server already returns these newest-updated first. Re-sorting
        // on a NaN key (any record with an empty/unparseable updated_at)
        // makes the comparator inconsistent, and JS then reorders rows
        // arbitrarily between polls — which looks like conversations
        // randomly disappearing. Keep the server's order, and only use the
        // timestamp as a NaN-safe tiebreak.
        const mapped = rows
          .map((h, i) => {
            const t = Date.parse(h.updated_at);
            return {
              kind: (h.app ? "agent" : "chat") as RecentChatItem["kind"],
              id: h.id,
              title: h.title,
              app: h.app,
              updatedAt: Number.isNaN(t) ? 0 : t,
              _i: i,
            };
          })
          .sort((a, b) => (b.updatedAt - a.updatedAt) || (a._i - b._i))
          .map(({ _i, ...item }) => item);
        if (limit > 0) mapped.length = Math.min(mapped.length, limit);
        setItems(mapped);
        setFailed(false);
        setLoaded(true);
      } catch (e) {
        // soft-fail: mark loaded so the section shows its empty state
        // rather than sitting on a spinner forever — but log, for the
        // same reason as the !r.ok branch above.
        console.warn("[studio] recent chats fetch failed:", e);
        if (live) { setFailed(true); setLoaded(true); }
      }
    };
    tick();
    const id = window.setInterval(tick, POLL_MS);
    const onInvalidate = () => tick();
    const onFocus = () => tick();
    window.addEventListener(RECENT_CHATS_INVALIDATE, onInvalidate);
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      window.clearInterval(id);
      window.removeEventListener(RECENT_CHATS_INVALIDATE, onInvalidate);
      window.removeEventListener("focus", onFocus);
    };
  }, [limit]);

  return { items, loaded, failed };
}
