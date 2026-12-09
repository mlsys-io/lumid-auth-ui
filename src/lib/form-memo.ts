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
// Format 2 (2026-12-09): a kept form says what it was made FROM (`basis`, the
// saved workflow it edits). The operator's GPU check lost its inputs when Edit
// picked up yesterday's form for a GPU check that had been deleted and made
// again under the same id: an Edit form came back over a different workflow
// (and a format-1 form carried no steps, so only its inputs, goal and
// measurement replaced today's). A form from another basis, or an older
// format, is dropped, never restored.
const FORMAT = 2;

export function formMemoKey(app: string, form: string): string {
	return `${PREFIX}${app}:${form}`;
}

/** The kept form, or null. With `basis`, only a form made from that same basis
 *  comes back; any form that can't come back is removed. */
export function readFormMemo<T>(key: string, now = Date.now(), basis?: string): T | null {
	try {
		const raw = sessionStorage.getItem(key);
		if (!raw) return null;
		const o = JSON.parse(raw) as { fmt?: number; at?: number; v?: T; basis?: string };
		const ok = !!o && o.fmt === FORMAT && typeof o.at === "number" && now - o.at <= MAX_AGE_MS && o.v !== undefined
			&& (basis === undefined || o.basis === basis);
		if (!ok) { clearFormMemo(key); return null; }
		return o.v as T;
	} catch {
		return null;
	}
}

export function writeFormMemo<T>(key: string, v: T, now = Date.now(), basis?: string): void {
	try { sessionStorage.setItem(key, JSON.stringify({ fmt: FORMAT, at: now, v, ...(basis === undefined ? {} : { basis }) })); } catch { /* storage off or full */ }
}

export function clearFormMemo(key: string): void {
	try { sessionStorage.removeItem(key); } catch { /* storage off */ }
}

/** A deleted workflow's kept forms (its Edit, a version of it) go with it, so a
 *  new workflow under the same id never picks them up. */
export function clearWorkflowMemos(app: string, id: string): void {
	clearFormMemo(formMemoKey(app, `edit:${id}`));
	clearFormMemo(formMemoKey(app, `variant:${id}`));
}
