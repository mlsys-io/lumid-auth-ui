// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { parseRoster } from "../api/sbxRoster";
import type { RentalRow } from "./gpu-rental";
import { sbxRunning, siteLegend, totalUsageLine } from "./sbx-roster-view";
import { isSbxBoxName, legacyBySite, oldBoxesNote, oldBoxesTitle, runningParts, splitRentals, whoHasWhatRows, whoHasWhatTitle } from "./sbx-usage";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const rawNode = (o: Record<string, unknown>) => ({ supplier: "onprem-nus", site: "nus", hostname: "rms-onprem-nus-01", host: "luyao-c1", zone: "z", state: "active",
	heartbeat_age_s: 3, runtime: "gvisor", vcpu_total: 32, vcpu_cap: 160, vcpu_used: 4, mem_mib_total: 65536, mem_mib_cap: 65536, mem_mib_used: 8192,
	slots_free: 16, live_sandboxes: 2, gpu: null, ...o });
const nodesOf = (...n: Record<string, unknown>[]) => parseRoster({ v: 1, nodes: n })?.nodes ?? [];
const row = (o: Partial<RentalRow>): RentalRow => ({ key: "k", site: "office", machine: "gx10-548e", user: "someone", email: null, sandbox: "dev",
	kind: "dedicated", what: "4 CPU · 16Gi · 1 GPU", phase: "Running", use: "measuring", useWarn: false, due: null, ...o });

const NODES = nodesOf(
	rawNode({ live_sandboxes: 3 }),
	rawNode({ host: "luyao-c2", hostname: "rms-2", live_sandboxes: 0 }),
	rawNode({ host: "h0", hostname: "rms-h0", live_sandboxes: 1, vcpu_used: 8,
		gpu: { free: 0, driver: "595", slices_total: 7, slices_free: 4, cards: [{ index: 0, memory_mib: 143771, in_use: true, shared: true, healthy: true, product: "NVIDIA H200" }] } }),
);
const RENTALS = [
	row({ key: "office/a/sbx-0123456789abcdef", sandbox: "sbx-0123456789abcdef", user: "u1" }),
	row({ key: "amd/b/sbx-aaaaaaaaaaaaaaaa", site: "amd", machine: "amd-201", sandbox: "sbx-aaaaaaaaaaaaaaaa", user: "u2" }),
	row({ key: "amd/b/sbx-bbbbbbbbbbbbbbbb", site: "amd", machine: "amd-202", sandbox: "sbx-bbbbbbbbbbbbbbbb", user: "u2", phase: "Terminating" }),
	row({ key: "office/q/sbx-cccccccccccccccc", machine: null, sandbox: "sbx-cccccccccccccccc", user: "u6", phase: "Queued" }),
	row({ key: "home/c/dev", site: "home", machine: "mini2", sandbox: "dev", kind: "cpu", what: "2 CPU · 4Gi", user: "u3" }),
	row({ key: "nus/d/work", site: "nus", machine: "s0", sandbox: "work", kind: "cpu", user: "u4" }),
	row({ key: "office/e/sbx-short", sandbox: "sbx-short", user: "u5" }),
];

check("sbx box names: exactly sbx- and 16 base36, nothing looser", () => {
	eq(["sbx-0123456789abcdef", "sbx-short", "sbx-0123456789ABCDEF", "xsbx-0123456789abcdef", "sbx-0123456789abcdefg", "", null].map(isSbxBoxName),
		[true, false, false, false, false, false, false]);
});
check("split: sbx's GB10 / AMD 395 boxes apart from the old SSH boxes", () => {
	const { sbx, old } = splitRentals(RENTALS);
	eq(sbx.map((r) => r.sandbox), ["sbx-0123456789abcdef", "sbx-aaaaaaaaaaaaaaaa", "sbx-bbbbbbbbbbbbbbbb", "sbx-cccccccccccccccc"]);
	eq(old.map((r) => r.sandbox), ["dev", "work", "sbx-short"], "a user's own sbx-ish name is still an old box");
	eq(legacyBySite(sbx), { office: 1, amd: 1 }, "a terminating box, or one still in line, holds nothing");
});
check("who has what: one row per roster server with sandboxes, then each sbx legacy box; old boxes never", () => {
	const { sbx } = splitRentals(RENTALS);
	const rows = whoHasWhatRows(NODES, sbx);
	eq(rows.map((r) => [r.source, r.machine, r.sandbox, r.kind, r.count]), [
		["roster", "luyao-c1", "3 sandboxes", "CPU", 3],
		["roster", "h0", "1 sandbox", "GPU", 1],
		["legacy", "gx10-548e", "sbx-0123456789abcdef", "Whole GB10", 1],
		["legacy", "amd-201", "sbx-aaaaaaaaaaaaaaaa", "Whole AMD 395", 1],
		["legacy", "amd-202", "sbx-bbbbbbbbbbbbbbbb", "Whole AMD 395", 0],
		["legacy", null, "sbx-cccccccccccccccc", "Whole GB10", 0],
	]);
	eq(rows[1].what.startsWith("H200 · 3 of 7 slices in use"), true, rows[1].what);
	eq(rows[0].who, null, "the roster names no one");
	eq(whoHasWhatRows(null, []), []);
});
check("ONE count: Who has what, the summary line, the site legend all add up the same", () => {
	const { sbx } = splitRentals(RENTALS);
	const legacy = legacyBySite(sbx);
	const running = sbxRunning(NODES, legacy);
	const rows = whoHasWhatRows(NODES, sbx);
	eq(rows.reduce((a, r) => a + r.count, 0), running.total, "rows = total");
	eq(running.total, 6);
	const legend = siteLegend(NODES, { running: legacy });
	eq(legend.reduce((a, x) => a + x.running, 0), running.total, "legend = total");
	const line = totalUsageLine(NODES, running.legacy);
	eq(/3 running  \|  GPU .* 1 running  \|  GB10 \/ AMD 395 · 2 running$/.test(line), true, line);
	eq(whoHasWhatTitle(running), "6 sandboxes running (3 CPU · 1 GPU · 2 whole GB10 / AMD 395)");
	eq(whoHasWhatTitle(sbxRunning([])), "none running");
	eq(whoHasWhatTitle(sbxRunning(nodesOf(rawNode({ live_sandboxes: 1 })))), "1 sandbox running", "one kind: no breakdown");
	eq(whoHasWhatTitle(null).startsWith("sbx roster unavailable"), true);
	eq(runningParts(running), "3 CPU · 1 GPU · 2 whole GB10 / AMD 395", "the /code summary bar's line");
	eq(runningParts(sbxRunning(NODES)), "3 CPU · 1 GPU");
});
check("old boxes: titled with their count, said to be outside sbx usage", () => {
	eq(oldBoxesTitle(25), "Old SSH boxes (being retired) — 25");
	eq(oldBoxesNote(true).includes("Not counted as sbx usage"), true);
	eq(oldBoxesNote(false).includes("CPU boxes are listed to admins"), true);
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
