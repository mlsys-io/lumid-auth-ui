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
