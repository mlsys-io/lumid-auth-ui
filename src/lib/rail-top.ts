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

// The guide's place in the chat rail (2026-12-20, operator: "the guide rail can go top to the chatbox like in the
// running job panel, not another side panel"). The guide keeps running in the shell (GuideHost), so its reads and
// its Spotlight survive moving between pages; a visible chat rail lends it this slot at the top of its column, above
// Running. With no slot (no rail on the page, or the rail hidden) the guide folds to a small bar instead.
let guideSlot: HTMLElement | null = null;
const slotSubs = new Set<() => void>();
export function setGuideSlot(el: HTMLElement | null) {
	if (el === guideSlot) return;
	guideSlot = el;
	slotSubs.forEach((f) => f());
}
export function useGuideSlot(): HTMLElement | null {
	return useSyncExternalStore(
		(f) => { slotSubs.add(f); return () => slotSubs.delete(f); },
		() => guideSlot,
		() => null,
	);
}

// How many chat rails are mounted, shown or hidden: the guide's bar opens the rail when this page has one.
let rails = 0;
const railSubs = new Set<() => void>();
export function markRailPresent(): () => void {
	rails += 1;
	railSubs.forEach((f) => f());
	return () => { rails = Math.max(0, rails - 1); railSubs.forEach((f) => f()); };
}
export function useRailPresent(): boolean {
	return useSyncExternalStore(
		(f) => { railSubs.add(f); return () => railSubs.delete(f); },
		() => rails > 0,
		() => false,
	);
}

/** Ask the page's chat rail to show itself (the guide was started, resumed, or its bar pressed). */
export const GUIDE_OPEN_CHAT = "lumid:guide-open-chat";
/** On a phone the rail covers the page: Show me asks it to step aside so the ring can be seen. */
export const GUIDE_STEP_ASIDE = "lumid:guide-step-aside";

// The guide's own column, for a desktop page with no chat rail (an app's own page, Manage, Account). Its open
// floating card covered the page's table (Manage → This app's data, 2026-12-20): unfolded, the guide docks here as
// a column beside the page (StudioShell renders the slot after the main column), so it takes width instead of
// covering; folded, it is a small bar, and the page leaves room under its last line (useGuideBarShown).
let guideDock: HTMLElement | null = null;
const dockSubs = new Set<() => void>();
export function setGuideDock(el: HTMLElement | null) {
	if (el === guideDock) return;
	guideDock = el;
	dockSubs.forEach((f) => f());
}
export function useGuideDock(): HTMLElement | null {
	return useSyncExternalStore(
		(f) => { dockSubs.add(f); return () => { dockSubs.delete(f); }; },
		() => guideDock,
		() => null,
	);
}
let guideBar = false;
const barSubs = new Set<() => void>();
/** The guide's folded bar is floating over the page's bottom right: the page keeps room for it under its content. */
export function setGuideBarShown(v: boolean) {
	if (v === guideBar) return;
	guideBar = v;
	barSubs.forEach((f) => f());
}
export function useGuideBarShown(): boolean {
	return useSyncExternalStore(
		(f) => { barSubs.add(f); return () => { barSubs.delete(f); }; },
		() => guideBar,
		() => false,
	);
}
let guideSheetTop: number | null = null;
const sheetSubs = new Set<() => void>();
/** A phone's guide sheet: the viewport y where it starts (null when there is no sheet). A graph frames its dots
 *  above it, never under it (2026-12-21 fresh-user pass, p02: the open sheet covered every node). */
export function setGuideSheetTop(v: number | null) {
	const r = v == null ? null : Math.round(v);
	if (r === guideSheetTop) return;
	guideSheetTop = r;
	sheetSubs.forEach((f) => f());
}
export function useGuideSheetTop(): number | null {
	return useSyncExternalStore(
		(f) => { sheetSubs.add(f); return () => { sheetSubs.delete(f); }; },
		() => guideSheetTop,
		() => null,
	);
}
