// Is a Studio form holding edits that nothing has saved yet?
//
// Asked by useAppGit before it refreshes a page from a git push: a form with
// unsaved edits is never overwritten (CLAUDE-CODE.md plan G). Two sources:
//   1. a form says so explicitly with useReportDirty(true);
//   2. a user's own keystroke in a field inside a <form> or a pop-up dialog is noticed
//      here, and counts for as long as that field is on the page. (The chat composer and
//      the browser's search boxes are not forms; they are skipped.)

import { useEffect, useId } from "react";

const explicit = new Set<string>();
const typed = new Set<Element>();
let listening = false;

function listen() {
	if (listening || typeof document === "undefined") return;
	listening = true;
	document.addEventListener("input", (e) => {
		if (!e.isTrusted) return;
		const t = e.target as Element | null;
		if (!t?.closest) return;
		if (t.closest("[data-studio-chat],[data-no-dirty]")) return;
		if (t.closest("form,[role=dialog]")) typed.add(t);
	}, true);
	// A saved or closed form leaves the page; forget fields that are gone.
	document.addEventListener("submit", () => typed.clear(), true);
}

/** True while any form has unsaved edits. */
export function isFormDirty(): boolean {
	if (explicit.size > 0) return true;
	for (const el of [...typed]) {
		if (!el.isConnected) typed.delete(el);
	}
	return typed.size > 0;
}

/** A form with its own idea of "dirty" reports it here. */
export function useReportDirty(dirty: boolean): void {
	const id = useId();
	useEffect(() => {
		listen();
		if (dirty) explicit.add(id); else explicit.delete(id);
		return () => { explicit.delete(id); };
	}, [dirty, id]);
}

/** Start noticing keystrokes (idempotent). useAppGit calls it. */
export function trackFormEdits(): void { listen(); }
