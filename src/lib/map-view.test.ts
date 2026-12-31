import { addressOf, loadView, saveView, startView, viewFromAddress, type KV } from "./map-view";

// Run by scripts/test-workflow.mjs via src/lib/r15-ui.test.ts.
type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const memStore = (init: Record<string, string> = {}): KV & { data: Record<string, string> } => {
	const data = { ...init };
	return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; } };
};

check("?view=tree is still a link: it opens the Graph, Flat", () => {
	eq(viewFromAddress("tree"), { show: "graph", flat: true });
});
check("?view=graph is the tilted Graph, ?view=list the List, anything else says nothing", () => {
	eq(viewFromAddress("graph"), { show: "graph", flat: false });
	eq(viewFromAddress("list"), { show: "list", flat: false });
	eq(viewFromAddress("pipeline"), null);
	eq(viewFromAddress(null), null);
});
check("the address a view writes: nothing for the tilted Graph, tree for Flat (old links keep their meaning), list for the List", () => {
	eq(addressOf({ show: "graph", flat: false }), undefined);
	eq(addressOf({ show: "graph", flat: true }), "tree");
	eq(addressOf({ show: "list", flat: true }), "list");
	for (const v of [{ show: "graph", flat: false }, { show: "graph", flat: true }, { show: "list", flat: false }] as const) {
		const a = addressOf(v);
		eq(a === undefined ? { show: "graph", flat: false } : viewFromAddress(a), v, "round trip");
	}
});
check("a kept 'tree' (the old third option) becomes Graph + Flat and is rewritten in the new form", () => {
	const s = memStore({ "research-view": "tree" });
	eq(loadView(s), { show: "graph", flat: true });
	eq(s.data, { "research-view": "graph", "research-camera": "flat" });
	eq(loadView(s), { show: "graph", flat: true }, "second read");
});
check("a kept Flat or Tilted camera comes back; nothing kept is the tilted Graph", () => {
	eq(loadView(memStore()), { show: "graph", flat: false });
	const s = memStore();
	saveView(s, { show: "graph", flat: true });
	eq(loadView(s), { show: "graph", flat: true });
	saveView(s, { show: "list", flat: true });
	eq(loadView(s), { show: "list", flat: true }, "the camera is kept while the List shows");
	saveView(s, { show: "graph", flat: false });
	eq(loadView(s), { show: "graph", flat: false });
});
check("the address wins over what was kept", () => {
	const s = memStore({ "research-view": "list", "research-camera": "flat" });
	eq(startView("graph", s), { show: "graph", flat: false });
	eq(startView(null, s), { show: "list", flat: true });
});
check("blocked or absent storage: the defaults, and saving does not throw", () => {
	const blocked: KV = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
	eq(loadView(blocked), { show: "graph", flat: false });
	saveView(blocked, { show: "graph", flat: true });
	eq(loadView(null), { show: "graph", flat: false });
	saveView(undefined, { show: "list", flat: false });
	eq(startView("tree", blocked), { show: "graph", flat: true }, "an address still works with no storage");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ map-view: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
