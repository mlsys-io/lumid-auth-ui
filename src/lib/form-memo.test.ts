// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { clearFormMemo, clearWorkflowMemos, formMemoKey, readFormMemo, writeFormMemo } from "./form-memo";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** A sessionStorage stand-in for node (the real one is per browser tab). */
function withStore(fn: (store: Map<string, string>) => void) {
	const g = globalThis as { sessionStorage?: unknown };
	const old = g.sessionStorage;
	const store = new Map<string, string>();
	g.sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
	try { fn(store); } finally { g.sessionStorage = old; }
}

check("a kept form reads back, per app and form, until cleared", () => withStore(() => {
	const k = formMemoKey("my-serving-lab", "new:steps");
	eq(k, "lumid:wf-form:my-serving-lab:new:steps");
	writeFormMemo(k, { goalText: "umbrella?", data: [] }, 1_000);
	eq(readFormMemo(k, 2_000), { goalText: "umbrella?", data: [] });
	eq(readFormMemo(formMemoKey("other-app", "new:steps"), 2_000), null, "other app");
	clearFormMemo(k);
	eq(readFormMemo(k, 2_000), null, "after clear");
}));

check("older than a day, or unreadable, is ignored", () => withStore((store) => {
	const k = formMemoKey("a", "new:steps");
	writeFormMemo(k, { x: 1 }, 0);
	eq(readFormMemo(k, 24 * 60 * 60 * 1000 + 1), null, "stale");
	store.set(k, "{not json");
	eq(readFormMemo(k), null, "bad json");
	store.set(k, JSON.stringify({ v: { x: 1 } }));
	eq(readFormMemo(k), null, "no timestamp");
}));

check("an Edit form comes back only over the workflow it was made from (2026-12-09, GPU check)", () => withStore((store) => {
	const k = formMemoKey("my-serving-lab", "edit:gpu_check");
	// Yesterday's GPU check (no inputs), kept in the tab, then deleted and made again under the same id.
	writeFormMemo(k, { rows: [{ inputs: [] }] }, 1_000, JSON.stringify({ id: "gpu_check", inputs: {} }));
	eq(readFormMemo(k, 2_000, JSON.stringify({ id: "gpu_check", inputs: { task: 9.2 } })), null, "another basis");
	eq(store.has(k), false, "and it is removed");
	writeFormMemo(k, { rows: [] }, 1_000, "same");
	eq(readFormMemo(k, 2_000, "same"), { rows: [] }, "same basis");
	// A format-1 form (no fmt, no basis) is never restored.
	store.set(k, JSON.stringify({ at: 1_000, v: { rows: [] } }));
	eq(readFormMemo(k, 2_000), null, "format 1");
	// Deleting the workflow drops its Edit and version forms, not others.
	writeFormMemo(k, 1, 1_000); writeFormMemo(formMemoKey("my-serving-lab", "variant:gpu_check"), 1, 1_000); writeFormMemo(formMemoKey("my-serving-lab", "new:steps"), 1, 1_000);
	clearWorkflowMemos("my-serving-lab", "gpu_check");
	eq([...store.keys()], [formMemoKey("my-serving-lab", "new:steps")], "only the new-workflow form is left");
}));

check("no storage (a private window) never throws", () => {
	const g = globalThis as { sessionStorage?: unknown };
	const old = g.sessionStorage;
	g.sessionStorage = undefined;
	try {
		writeFormMemo("k", 1); clearFormMemo("k");
		eq(readFormMemo("k"), null);
	} finally { g.sessionStorage = old; }
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`✗ form-memo: ${c.name}: ${(e as Error).message}`); }
	}
	return failed;
}
