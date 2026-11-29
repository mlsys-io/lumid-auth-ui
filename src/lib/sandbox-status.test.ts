// Sandbox status card on /code. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { siteStatus, boxLine, gpuLine, machineNotes, boxProblems } from "./sandbox-status";
import type { AdminSandbox } from "../api/sandboxes";
import type { GpuMap, GpuMapNode } from "./gpu-rental";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
const box = (o: Partial<AdminSandbox>): AdminSandbox => ({
	name: "a", pod: "dev-x-a", phase: "Running", gpu: 0, namespace: "dev-x", user: "x", email: null, cpu: "4", memory: "16Gi", ...o,
});
const node = (o: Partial<GpuMapNode>): GpuMapNode => ({
	node: "n", ready: true, cordoned: false, product: "H200", memory_gb: 141, cards: 4, advertised: 4, hidden: 0,
	whole: { total: 4, taken: 1, kai_shared: 0 }, slices: [], shares: null, reslice: null, rentals: [], ...o,
});
const map = (nodes: GpuMapNode[]): GpuMap => ({ site: "x", nodes, policy: { dedicated_evict: { enabled: false } as never, share_gb: null } });

check("counts: running, starting, queued, not working, people", () => {
	const s = siteStatus("home", [
		box({ name: "a" }), box({ name: "b", user: "y" }),
		box({ name: "c", phase: "Pending" }), box({ name: "d", phase: "Queued", waiting_for: "1 GPU" }),
		box({ name: "e", phase: "Pending", reason: "ImagePullBackOff" }),
	], null);
	eq(boxLine(s), "2 running · 1 starting · 1 queued · 1 not working · 2 people");
	eq(s.tone, "failing");
	eq(boxLine(siteStatus("home", [], null)), "0 running");
	eq(siteStatus("home", [box({})], null).tone, "ok");
});
check("GPUs: whole, MIG, shares; closed machines count as not free", () => {
	eq(gpuLine(map([node({})])), "3 of 4 whole GPUs free");
	eq(gpuLine(map([node({ whole: { total: 3, taken: 0, kai_shared: 0 }, slices: [{ slice: "2g.35gb", label: null, total: 3, taken: 1 }, { slice: "1g.35gb", label: null, total: 1, taken: 0 }] })])),
		"3 of 3 whole GPUs free · 3 of 4 MIG slices free");
	eq(gpuLine(map([node({ whole: { total: 2, taken: 1, kai_shared: 1 }, shares: { label: "~8 GB", per_card: 3, total: 3, taken: 2, cards_shared: 1 } })])),
		"0 of 1 whole GPU free · 1 of 3 shares free");
	eq(gpuLine(map([node({ cordoned: true })])), "0 of 4 whole GPUs free");
	eq(gpuLine(null), "");
});
check("machines: down, closed, re-splitting; tone follows", () => {
	eq(machineNotes(map([node({ node: "s0", cordoned: true, reslice: { sliced_cards: ["3"], changing: true } }), node({ node: "h0", ready: false })])),
		["s0 is closed to new boxes", "s0 is re-splitting its GPUs", "h0 is down"]);
	eq(siteStatus("nus", [box({})], map([node({ cordoned: true })])).tone, "attention");
	eq(siteStatus("nus", [box({})], map([node({ ready: false })])).tone, "failing");
	eq(siteStatus("nus", null, null, "HTTP 502").tone, "failing");
	eq(siteStatus("nus", null, map([node({})]), "boxes: Not allowed (HTTP 403)").tone, "attention");
	eq(boxLine(siteStatus("nus", null, map([node({})]), "x")), "boxes unknown");
});
check("problems: not working first (hint over reason), then queued", () => {
	eq(boxProblems({
		home: [box({ name: "q", phase: "Queued", waiting_for: "2 GPUs on one machine" }), box({ name: "ok" })],
		nus: [box({ name: "p", user: "z", phase: "Pending", reason: "ImagePullBackOff", hint: "the image could not be downloaded" })],
		office: null,
	}), [
		{ site: "nus", user: "z", name: "p", why: "the image could not be downloaded" },
		{ site: "home", user: "x", name: "q", why: "queued — 2 GPUs on one machine" },
	]);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
