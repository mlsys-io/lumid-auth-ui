// Whether the chat rail is showing its top panel (the global Running panel).
// The app home reads this to leave out its own Compute strip when the rail
// already shows the same thing beside it — one running panel, not two.

import { useSyncExternalStore } from "react";

let visible = false;
const subs = new Set<() => void>();

export function setRailTopVisible(v: boolean) {
	if (v === visible) return;
	visible = v;
	subs.forEach((f) => f());
}

export function useRailTopVisible(): boolean {
	return useSyncExternalStore(
		(f) => { subs.add(f); return () => subs.delete(f); },
		() => visible,
		() => false,
	);
}

// Whether the docked chat beside the page has a conversation (2026-12-11). The rail's
// top stack fills the rail while the chat is empty and steps back once it isn't.
let chatHasMessages = false;
const chatSubs = new Set<() => void>();

export function setDockedChatHasMessages(v: boolean) {
	if (v === chatHasMessages) return;
	chatHasMessages = v;
	chatSubs.forEach((f) => f());
}

export function useDockedChatHasMessages(): boolean {
	return useSyncExternalStore(
		(f) => { chatSubs.add(f); return () => chatSubs.delete(f); },
		() => chatHasMessages,
		() => false,
	);
}

// The rail panel's tab (2026-12-11, operator: "you may use tabs to organize"): "running"
// or "tile:<key>" (an "ask" kept from before the Ask tab went is ignored) for one of the app's summary tiles (ResearchDashboard draws those
// tabs). Kept in this browser. `summaryShown` says whether the panel is showing a tile now.
const TAB_KEY = "studio-rail:tab";
let railTab: string | null = (() => { try { return localStorage.getItem(TAB_KEY); } catch { return null; } })();
let summaryShown = false;
const tabSubs = new Set<() => void>();
const ping = () => tabSubs.forEach((f) => f());
const subscribeTab = (f: () => void) => { tabSubs.add(f); return () => { tabSubs.delete(f); }; };

export function setRailTab(t: string) {
	if (t === railTab) return;
	railTab = t;
	try { localStorage.setItem(TAB_KEY, t); } catch { /* private mode */ }
	ping();
}
export function useRailTab(): string | null {
	return useSyncExternalStore(subscribeTab, () => railTab, () => null);
}
export function setRailSummaryShown(v: boolean) {
	if (v === summaryShown) return;
	summaryShown = v;
	ping();
}
export function useRailSummaryShown(): boolean {
	return useSyncExternalStore(subscribeTab, () => summaryShown, () => false);
}
