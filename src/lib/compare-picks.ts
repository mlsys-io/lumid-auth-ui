// compare-picks — the ticked versions of an experiment (or of the List) outlive the panel that drew them.
//
// A tick is local to its panel, and the panel is keyed by its experiment: opening a run or a version, picking
// another node, or coming back from a run page unmounted it, and the ticks went with it (R16 Tao UI/UX 10: "Compare
// selections are lost when returning"). An address (?pick=) still wins on arrival from Compare's back link; this
// keeps the rest for the browser tab. Pure but for sessionStorage, which may throw or be absent: the same words are
// then kept in memory for the page's life. Tested in compare-picks.test.ts.

const mem = new Map<string, string[]>();
const keyOf = (app: string, scope: string) => `compare-picks:${app}:${scope}`;

function clean(v: unknown): string[] {
	return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

/** What was ticked under `scope` (an experiment id, or "list") in this app; empty when nothing was kept. */
export function loadPicks(app: string, scope: string): string[] {
	const k = keyOf(app, scope);
	try {
		const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(k) : null;
		if (raw) return clean(JSON.parse(raw));
	} catch { /* private window, blocked site data, bad JSON: fall through to memory */ }
	return mem.get(k) ?? [];
}

/** Keep the ticks; an empty list forgets them. */
export function savePicks(app: string, scope: string, ids: readonly string[]): void {
	const k = keyOf(app, scope);
	const v = clean([...ids]);
	if (v.length) mem.set(k, v); else mem.delete(k);
	try {
		if (typeof sessionStorage === "undefined") return;
		if (v.length) sessionStorage.setItem(k, JSON.stringify(v)); else sessionStorage.removeItem(k);
	} catch { /* memory still has it */ }
}

/** The ticks to start a panel with: the address's when it names any, else the ones kept, only those still there. */
export function startPicks(app: string, scope: string, fromAddress: readonly string[] | undefined, exists: (id: string) => boolean, max: number): string[] {
	const asked = (fromAddress ?? []).filter(Boolean);
	const base = asked.length ? asked : loadPicks(app, scope).filter(exists);
	return base.slice(0, max);
}
