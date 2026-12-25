// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { parseRoster } from "../api/sbxRoster";
import type { AdminBoxLike, GpuMap, GpuMapNode, GpuMapRental, RentalRow } from "./gpu-rental";
import type { SbxSandbox } from "./legacy-gpu";
import { mineLoader, ownedRead, viewerStore } from "./owned-read";
import { sbxRunning, siteLegend } from "./sbx-roster-view";
import {
	isSbxBoxName, legacyBySite, legendCount, oldBoxesNote, oldBoxesTitle, rowsBySite, runningParts, sbxUsage, serverSectionCount, splitRentals,
	heldBy, summaryBarCount, whoHasWhatCount, whoHasWhatRows, whoHasWhatTitle, type SbxUsageInput,
	olderRunningWords,
} from "./sbx-usage";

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
check("who has what names the holder: one row per sandbox, and the count is still the roster's", () => {
	const uid = "0a823538-c677-4a18-a5e0-44a319ddd76a", acct = "acct_0a823538c6774a18a5e044a319ddd76a";
	const n = nodesOf(rawNode({ host: "s0", live_sandboxes: 3, gpu: { free: 3, driver: "580", cards: [{ index: 0, memory_mib: 143771, healthy: true, product: "NVIDIA H200" }] }, sandboxes: [
		{ id: "sbx_1", account_id: acct, name: "dev", state: "running", vcpu: 4, mem_mib: 16384, gpu: { slices: 2, mem_mib: 16384 }, end_at: "2026-12-24T00:00:00Z" },
		{ id: "sbx_2", account_id: "acct_lumid_chatbox", lumid_sub: uid, app: "chat-sim", state: "paused", vcpu: 2, mem_mib: 4096, gpu: null },
		{ id: "sbx_3", account_id: "acct_lumid_sessions", lumid_sub: "sim-0", app: "onboarding", state: "running", vcpu: 2, mem_mib: 4096 },
	] }));
	const rows = whoHasWhatRows(n, []);
	eq(rows.map((r) => [r.who, r.via, r.sandbox, r.kind, r.state, r.count]), [
		[uid, null, "dev", "GPU", "Running", 1], [uid, "Lumid chat", "sbx_2", "CPU", "Paused", 1], ["Lumid tutorial sessions", "onboarding", "sbx_3", "CPU", "Running", 1]]);
	eq([rows[0].due, rows[0].what.startsWith("16 GB of "), rows[1].what], [Date.parse("2026-12-24T00:00:00Z"), true, "2 vCPU · 4 GB"]);
	eq(rows.reduce((a, r) => a + r.count, 0), sbxRunning(n).total);
	eq(heldBy({ accountId: "acct_dogfood_bench_a", lumidSub: "", app: "" }), { who: "dogfood bench a", via: null });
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
	eq(whoHasWhatTitle(running), "6 sandboxes running (3 CPU · 1 GPU · 2 whole GB10 / AMD 395)");
	eq(whoHasWhatTitle(sbxRunning([])), "none running");
	eq(whoHasWhatTitle(sbxRunning(nodesOf(rawNode({ live_sandboxes: 1 })))), "1 sandbox running", "one kind: no breakdown");
	eq(whoHasWhatTitle(null), "Only admins see everyone's running sandboxes");
	eq(runningParts(running), "3 CPU · 1 GPU · 2 whole GB10 / AMD 395", "the /code summary bar's line");
	eq(runningParts(sbxRunning(NODES)), "3 CPU · 1 GPU");
});

// ---- ONE fixture through the ONE selector: every view's number is the same ----
const rent = (o: Partial<GpuMapRental>): GpuMapRental => ({ kind: "dedicated", user: "someone", sandbox: "x", what: "whole machine", gpus: 1, phase: "Running", since: null, ...o });
const mapNode = (node: string, product: string, rentals: GpuMapRental[]): GpuMapNode => ({
	node, ready: true, cordoned: false, product, memory_gb: 128, cards: 1, advertised: 1, hidden: 0,
	whole: { total: 1, taken: rentals.length ? 1 : 0, kai_shared: 0 }, slices: [], shares: null, reslice: null, rentals,
});
const gpuMap = (site: string, nodes: GpuMapNode[]): GpuMap => ({ site, nodes, policy: { dedicated_evict: { enabled: false, avg_pct: 0, window_min: 0 }, share_gb: null } });
const admin = (o: Partial<AdminBoxLike>): AdminBoxLike => ({ site: "home", user: "u", name: "x", email: null, node: null, phase: "Running", cpu: "2", memory: "4Gi", gpu: 0, ...o });
const FIXTURE: SbxUsageInput = {
	nodes: NODES, // roster: 3 CPU on luyao-c1, 1 GPU on h0 (site nus)
	maps: [
		{ site: "home", map: gpuMap("home", [mapNode("mini2", "NVIDIA GeForce RTX 3090", [rent({ sandbox: "dev", user: "u3" })])]) },
		{ site: "office", map: gpuMap("office", [mapNode("gx10-548e", "NVIDIA GB10", [rent({ sandbox: "sbx-0123456789abcdef", user: "u1" })])]) },
		{ site: "nus", map: null },
		{ site: "amd", map: gpuMap("amd", [mapNode("amd-201", "AMD Radeon 8060S", [rent({ sandbox: "sbx-aaaaaaaaaaaaaaaa", user: "u2" })])]) },
	],
	admin: [
		// The review's case (gpus-tab.tsx:141 vs :222): an sbx- box ONLY the admin list carries.
		admin({ site: "office", user: "u7", name: "sbx-dddddddddddddddd", node: "gx10-548e", email: "u7@example.test" }),
		// The same GB10 box the map lists: one row, the email added.
		admin({ site: "office", user: "u1", name: "sbx-0123456789abcdef", email: "u1@example.test", gpu: 1 }),
		// Old SSH boxes: listed apart, never counted.
		admin({ site: "home", user: "u3", name: "dev" }), admin({ site: "nus", user: "u4", name: "work", node: "s0" }),
	],
	mine: [
		{ id: "n1", state: "running", metadata: { "lumid.ssh.name": "dev", "lumid.ssh.user": "alice" } }, // on a roster server: already in its count
		{ id: "l1", state: "running", ssh: { site: "amd", name: "sbx-eeeeeeeeeeeeeeee" } }, // yours, not listed by any site yet
		{ id: "l2", state: "running", ssh: { site: "amd", name: "sbx-aaaaaaaaaaaaaaaa" } }, // the map's: never twice
		{ id: "k1", state: "killed", ssh: { site: "amd", name: "sbx-ffffffffffffffff" } }, // gone: not counted
	] as SbxSandbox[],
	me: "alice",
};
check("one selector, one fixture: summary bar = server section = legend = Who has what, in total and per site", () => {
	const u = sbxUsage(FIXTURE);
	const views = { summaryBar: summaryBarCount(u), serverSection: serverSectionCount(u), legend: legendCount(u), whoHasWhat: whoHasWhatCount(u) };
	eq(views, { summaryBar: 8, serverSection: 8, legend: 8, whoHasWhat: 8 }, "every view");
	eq(u.running, { cpu: 3, gpu: 1, legacy: 4, total: 8, bySite: { nus: 4, office: 2, amd: 2 } });
	const sorted = (o: Record<string, number> | undefined) => Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => a.localeCompare(b)));
	eq(sorted(Object.fromEntries(u.legend.map((l) => [l.site, l.running]))), sorted(u.running?.bySite), "legend per site = running per site");
	eq(sorted(rowsBySite(u)), sorted(u.running?.bySite), "Who has what per site = running per site");
	eq(u.rows.filter((r) => r.source === "roster").map((r) => [r.machine, r.count]), [["luyao-c1", 3], ["h0", 1]], "per server = the roster's own count");
	eq(u.byUser, { u1: 1, u7: 1, u2: 1, alice: 1 }, "per user, where the owner is known");
	eq(u.old.map((r) => r.sandbox), ["dev", "work"], "old SSH boxes apart");
	eq(olderRunningWords(u), "+ 2 older SSH boxes running");
	eq(olderRunningWords({ ...u, old: [] }), "");
	eq(u.mine, { native: 1, legacy: 2, total: 3 });
	eq(u.wholeMachines.map((x) => x.n.node), ["gx10-548e", "amd-201"]);
	eq(u.outside.map((x) => x.n.node), ["mini2"]);
	eq(u.rows.find((r) => r.sandbox === "sbx-0123456789abcdef")?.email, "u1@example.test");
});
check("the review's case: an sbx- box only the admin list carries is in the bar AND the section (they read the same input)", () => {
	const u = sbxUsage(FIXTURE);
	eq(u.rows.some((r) => r.sandbox === "sbx-dddddddddddddddd" && r.count === 1), true);
	eq(summaryBarCount(u), whoHasWhatCount(u));
	// Without the admin list (a non-admin's page) every view loses it TOGETHER: still equal, one fewer.
	const pub = sbxUsage({ ...FIXTURE, admin: null });
	eq([summaryBarCount(pub), serverSectionCount(pub), legendCount(pub), whoHasWhatCount(pub)], [7, 7, 7, 7]);
	eq(pub.old.map((r) => r.sandbox), ["dev"], "a GPU map's old box is still listed apart");
});
check("your unlisted GB10 / AMD box says its own state: paused or starting is never \"Running\", and still counts", () => {
	const mine = (state: string) => sbxUsage({ ...FIXTURE, mine: [{ id: "l1", state, ssh: { site: "amd", name: "sbx-eeeeeeeeeeeeeeee" } }] as SbxSandbox[] });
	const phase = (state: string) => mine(state).rows.find((r) => r.sandbox === "sbx-eeeeeeeeeeeeeeee")?.state;
	eq([phase("running"), phase("paused"), phase("creating"), phase("pending")], ["Running", "Paused", "Pending", "Pending"]);
	eq(summaryBarCount(mine("paused")), summaryBarCount(mine("running")), "it holds its machine either way");
	eq(whoHasWhatCount(mine("pending")), summaryBarCount(mine("pending")));
});
check("no roster: no running count anywhere, and Who has what still lists the boxes with known owners", () => {
	const u = sbxUsage({ ...FIXTURE, nodes: null });
	eq([summaryBarCount(u), serverSectionCount(u), legendCount(u)], [null, null, 0]);
	eq(u.rows.every((r) => r.source === "legacy"), true);
});

check("old boxes: titled with their count, said to be outside sbx usage", () => {
	eq(oldBoxesTitle(25), "Old SSH boxes (being retired) — 25");
	eq(oldBoxesNote(true).includes("Not counted in the numbers above"), true);
	eq(oldBoxesNote(false).includes("CPU boxes are listed to admins"), true);
	const end = Date.UTC(2026, 11, 25) / 1000;
	eq(oldBoxesNote(true, [{ site: "home", endAt: end }, { site: "office", endAt: null }, { site: "nus", endAt: end }])
		.endsWith(" Boxes at home and NUS end by 25 Dec 2026, 00:00 UTC, and cannot be extended past that."), true);
	eq(oldBoxesNote(true, [{ site: "office", endAt: null }]), oldBoxesNote(true), "a site with no end date says nothing");
});

// ---- the shared reads are per person (lib/owned-read; admin/fm/sbx-data builds on it) ----
const tick = () => new Promise((r) => setTimeout(r, 0));
const asyncChecks: { name: string; run: () => Promise<void> }[] = [];
asyncChecks.push({ name: "per person: B never sees A's answer; an answer that lands after the switch is dropped", run: async () => {
	const v = viewerStore();
	let who = "A";
	let release: (() => void) | null = null;
	const r = ownedRead(v, async () => { const asked = who; if (asked === "slow") await new Promise<void>((ok) => { release = ok; }); return `${asked}'s boxes`; }, undefined, () => 1);
	v.take("A");
	await r.reload();
	eq([r.current(), r.snap().owner], ["A's boxes", "A"]);
	v.take("A");
	eq(r.current(), "A's boxes", "the same person again keeps the answer");
	v.take("B");
	eq([r.current(), r.snap().data, r.snap().owner], [null, null, "B"], "another person: emptied before anything is drawn");
	who = "B"; await r.reload();
	eq(r.current(), "B's boxes");
	// A slow read asked for B, then B signs out and C signs in: B's answer must not land as C's.
	who = "slow"; const p = r.reload(); await tick();
	v.clear(null); v.take("C");
	release!(); await p;
	eq([r.current(), r.snap().owner], [null, "C"], "the late answer is dropped");
	v.clear(null);
	eq([r.current(), r.snap().data], [null, null], "sign-out empties it");
} });
asyncChecks.push({ name: "your list: a failed read re-serves only your own last list, and asks your username again", run: async () => {
	const v = viewerStore();
	const lists: Record<string, SbxSandbox[]> = { A: [{ id: "sbx_a", state: "running" }], B: [{ id: "sbx_b", state: "running" }] };
	let fail = false;
	let names = 0;
	const m = mineLoader(v, {
		username: async () => { names++; return `${v.get()}-name`; },
		list: async () => { if (fail) throw Object.assign(new Error("x"), { status: 503 }); return lists[v.get() ?? ""] ?? []; },
		statusOf: (e) => (e as { status?: number }).status ?? null,
	});
	const r = ownedRead(v, m.load, m.clear);
	v.take("A"); await r.reload();
	eq(r.current(), { list: lists.A, error: null, me: "A-name" });
	fail = true; await r.reload();
	eq(r.current(), { list: lists.A, error: { status: 503 }, me: "A-name" }, "A's failed read keeps A's list");
	v.take("B"); await r.reload();
	eq(r.current(), { list: [], error: { status: 503 }, me: "B-name" }, "B's failed read never re-serves A's list");
	eq(names, 2, "the username is read again for B");
	fail = false; await r.reload();
	eq(r.current()?.list, lists.B);
} });

export async function run(): Promise<number> {
	let failed = 0;
	for (const c of asyncChecks) {
		try { await c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length + asyncChecks.length;
