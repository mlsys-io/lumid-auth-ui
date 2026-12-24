// Run through src/workflow/workflow.test.ts (the repo has no standalone test runner).
import { cardWords, listView, nextSort, NO_QUERY, type ListQuery, type ListRow } from "./sandbox-list";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown) {
	if (actual !== expected) throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const row = (key: string, o: Partial<ListRow> = {}): ListRow => ({
	key, site: "home", name: key, state: "Running", type: "CPU", gpuText: "", connect: null, owner: null, expiresAt: null, more: [], ...o,
});
const rows = [
	row("b", { expiresAt: 20 }),
	row("a", { site: "nus", type: "GPU", gpuText: "1 × H200", state: "RUNNING", more: ["node-s0"] }),
	row("c", { type: null, state: "Failed", expiresAt: 10, owner: "u-9" }),
	row("d", { expiresAt: 20 }),
];
const keys = (q: Partial<ListQuery>) => listView(rows, { ...NO_QUERY, ...q }).map((i) => rows[i].key).join("");

check("no query keeps the page's order", () => eq(keys({}), "bacd"));
check("filters and search", () => {
	eq(keys({ type: "GPU" }), "a");
	eq(keys({ type: "CPU" }), "bd");
	eq(keys({ state: "running" }), "bad");
	eq(keys({ site: "nus" }), "a");
	eq(keys({ q: " H200" }), "a");
	eq(keys({ q: "node-S0" }), "a");
	eq(keys({ q: "u-9" }), "c");
	eq(keys({ q: "h200", site: "home" }), "");
});
check("sort: a missing value is last both ways, ties by key", () => {
	eq(keys({ sort: "expires" }), "cbda");
	eq(keys({ sort: "expires", dir: "desc" }), "bdca");
	eq(keys({ sort: "type" }), "bdac");
	eq(keys({ sort: "type", dir: "desc" }), "abdc");
});
check("a header cycles ascending, descending, own order", () => {
	const a = nextSort(NO_QUERY, "site");
	eq(`${a.sort} ${a.dir}`, "site asc");
	const b = nextSort(a, "site");
	eq(`${b.sort} ${b.dir}`, "site desc");
	eq(nextSort(b, "site").sort, null);
});
check("cards in words", () => {
	eq(cardWords(2, "NVIDIA GeForce RTX 5090"), "2 × RTX 5090");
	eq(cardWords(0.5, ""), "0.50 card");
	eq(cardWords(3, ""), "3 cards");
	eq(cardWords(0.9999, "H100"), "1 × H100");
	eq(cardWords(0, ""), "");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try {
			c.run();
		} catch (e) {
			failed++;
			console.error(`✗ sandbox list: ${c.name}: ${(e as Error).message}`);
		}
	}
	return failed;
}
