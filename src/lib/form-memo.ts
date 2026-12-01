// form-memo — an unsaved workflow form survives a refresh (2026-12-01, operator:
// "in the workflow creation page, refresh, then page goes back to graph.
// progress lost").
//
// Per browser tab (sessionStorage), per app and form: New workflow, a variant of
// X, Edit X. Written as you type; cleared when the form is created, saved or
// cancelled. Older than a day is ignored. Storage can be missing or full (a
// private window): every call is best-effort and never throws.

const PREFIX = "lumid:wf-form:";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function formMemoKey(app: string, form: string): string {
	return `${PREFIX}${app}:${form}`;
}

export function readFormMemo<T>(key: string, now = Date.now()): T | null {
	try {
		const raw = sessionStorage.getItem(key);
		if (!raw) return null;
		const o = JSON.parse(raw) as { at?: number; v?: T };
		if (!o || typeof o.at !== "number" || now - o.at > MAX_AGE_MS || o.v === undefined) return null;
		return o.v;
	} catch {
		return null;
	}
}

export function writeFormMemo<T>(key: string, v: T, now = Date.now()): void {
	try { sessionStorage.setItem(key, JSON.stringify({ at: now, v })); } catch { /* storage off or full */ }
}

export function clearFormMemo(key: string): void {
	try { sessionStorage.removeItem(key); } catch { /* storage off */ }
}
