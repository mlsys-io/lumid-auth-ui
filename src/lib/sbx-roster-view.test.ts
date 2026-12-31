// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { parseRoster } from "../api/sbxRoster";
import { ROSTER_FIXTURE, ROSTER_FIXTURE_RAW } from "./sbx-roster.fixtures";
import { engineUse, cardModel, flatServers, sliceCounts, cpuPools, fleetWorkLine, serverCountWords, rosterHosts, runningWords, sbxRunning, siteLegend, siteSlot, cardChips, cardsText, fleetTotals, gpuServers, totalUsageLine, gpuTotalLine, groupBySite, heldGpuText, serverView, siteUsage, stateWord, totalLine, unavailableNote } from "./sbx-roster-view";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const node = (host: string) => {
	const n = ROSTER_FIXTURE.find((x) => x.hostname === host);
	if (!n) throw new Error(`no fixture node ${host}`);
	return n;
};

check("parse: wire names map once, junk is refused", () => {
	eq(ROSTER_FIXTURE.length, 7);
	eq(node("mini4").gpu?.cards[1], { index: 1, memoryMib: 24576, inUse: false, shared: false, healthy: true, product: "", units: 0, sliceCap: 0 });
	eq(parseRoster({ v: 2, nodes: [] }), null, "wrong version");
	eq(parseRoster(null), null, "null");
	eq(parseRoster({ v: 1, nodes: [], sessions: { total: 9, last_30d: 4, gpu_total: 3, gpu_last_30d: 2 } })?.sessions, { total: 9, last30d: 4, gpuTotal: 3, gpuLast30d: 2 });
	eq(parseRoster({ v: 1, nodes: [] })?.sessions, undefined);
	eq(parseRoster({ v: 1, nodes: [{ hostname: "" }, { hostname: "a", site: "Home" }] })?.nodes.map((n) => [n.hostname, n.site, n.gpu]), [["a", "home", null]], "empty hostname dropped, site lower-cased");
	eq(parseRoster(ROSTER_FIXTURE_RAW)?.nodes.length, 7);
});

check("sites: Home, Office, NUS, Cloud in that order, hostnames sorted", () => {
	const g = groupBySite(ROSTER_FIXTURE);
	eq(g.map((x) => x.label), ["Home", "Office", "NUS", "Cloud"]);
	eq(g[0].servers.map((s) => s.hostname), ["mini2", "mini4"]);
	const odd = groupBySite([{ ...node("c1"), site: "zeta" }, { ...node("c1"), site: "cloud", hostname: "b" }, { ...node("c1"), site: "alpha", hostname: "a" }]);
	eq(odd.map((x) => x.site), ["cloud", "alpha", "zeta"], "unknown sites follow, by name");
});

check("site summary: slots and cards free count only servers taking work", () => {
	const g = groupBySite(ROSTER_FIXTURE);
	eq(g[0].summary, "2 servers · 4 of 9 slots free · 1 of 2 GPU cards free");
	eq(g[1].summary, "2 servers · 6 of 19 slots free · 2 of 4 GPU cards free", "cordoned luyao2 offers none");
	eq(g[2].summary, "2 servers · 5 of 10 slots free · 0 of 1 GPU card free", "lost s0 offers none, unhealthy card not counted");
	eq(g[3].summary, "1 server · 0 of 6 slots free");
});

check("total line", () => {
	eq(totalLine(ROSTER_FIXTURE), "7 servers at 4 sites · 15 of 44 slots free · 3 of 7 GPU cards free · 19 sandboxes running");
	eq(totalLine([node("c1")]), "1 server at 1 site · 5 of 7 slots free · 2 sandboxes running");
	eq(totalLine([]), "No sandbox servers reported.");
});

check("server row: slots, bars, live sandboxes", () => {
	const v = serverView(node("mini2"));
	eq([v.kind, v.runtime, v.slotsText, v.vcpuPct, v.vcpuText, v.memPct, v.memText, v.liveText],
		["CPU", "Firecracker", "4 of 5 in use · 1 free", 75, "9 of 12 vCPU in use", 63, "20 of 32 GB in use", "4 sandboxes running"]);
	eq(serverView(node("luyao2")).liveText, "no sandboxes");
	eq(serverView(node("luyao2")).slotsText, "0 of 8 in use", "a cordoned server does not advertise free slots");
	eq(serverView(node("s0")).runtime, "", "unknown runtime is left out");
	eq(serverView({ ...node("c1"), vcpuTotal: 0, vcpuCap: 0 }).vcpuPct, 0, "no divide by zero");
});

check("states in plain words", () => {
	eq(stateWord("active"), { word: "taking work", tone: "ok" });
	eq(stateWord("cordoned"), { word: "not taking new work", tone: "warn" });
	eq(stateWord("lost"), { word: "not answering", tone: "bad" });
});

check("GPU cards: chips and counts", () => {
	eq(cardChips(node("luyao4")).map((c) => c.kind), ["slice", "slice", "slice", "whole"]);
	eq(cardChips(node("mini4")).map((c) => c.kind), ["whole", "free"]);
	eq(cardChips(node("s0")).map((c) => c.kind), ["free", "down"]);
	eq(cardsText(node("mini4")), "1 of 2 cards free");
	eq(cardsText(node("luyao4")), "0 of 1 card free · 2 of 3 slices free");
	eq(cardsText(node("s0")), "0 of 1 card free · 1 set aside", "a lost server has nothing free");
	eq(cardsText(node("c1")), "", "CPU server has no cards");
});

check("unavailable note says what it is", () => {
	eq(unavailableNote("not-ready").includes("isn't available right now"), true);
	eq(unavailableNote("forbidden").includes("admins"), true);
});

// ---- 12-20: host names, CPU quota per site, GPU slices ----
const rawNode = (o: Record<string, unknown>) => ({ supplier: "onprem-nus", site: "nus", hostname: "rms-onprem-nus-01ma6x", host: "luyao-c1", zone: "z", state: "active",
	heartbeat_age_s: 3, runtime: "gvisor", vcpu_total: 32, vcpu_committed: 8, mem_mib_total: 49152, mem_mib_committed: 8192, slots_free: 16, live_sandboxes: 2, gpu: null, ...o });
const nodesOf = (...n: Record<string, unknown>[]) => parseRoster({ v: 1, nodes: n })?.nodes ?? [];
const bigCard = (i: number, in_use = false, shared = false) => ({ index: i, memory_mib: 49140, in_use, shared, healthy: true });

check("host: the operator's name is shown, the machine id is kept apart; a broker without host falls back", () => {
	const [a, b] = nodesOf(rawNode({}), rawNode({ host: undefined, hostname: "mini9" }));
	eq(a.host, "luyao-c1"); eq(a.hostname, "rms-onprem-nus-01ma6x"); eq(serverView(a).hostname, "luyao-c1"); eq(b.host, "mini9");
});
check("c-fleet: 19 servers sort luyao-c1..c19 by number, not text", () => {
	const ns = nodesOf(...[10, 2, 19, 1, 3].map((i) => rawNode({ host: `luyao-c${i}`, hostname: `rms-${i}` })));
	eq(groupBySite(ns)[0].servers.map((s) => s.hostname), ["luyao-c1", "luyao-c2", "luyao-c3", "luyao-c10", "luyao-c19"]);
});
check("gpu-office reads as office", () => { eq(nodesOf(rawNode({ supplier: "onprem-gpu-office", site: "gpu-office" }))[0].site, "office"); });
check("gb10 reads as office", () => { eq(nodesOf(rawNode({ supplier: "onprem-gb10", site: "gb10" }))[0].site, "office"); });
check("a GPU the agent does not offer: named from the site's map with who has it, never plain CPU", () => {
	const n = nodesOf(rawNode({ supplier: "onprem-gb10", site: "gb10", host: "gx10-bed5", gpu: null }))[0];
	const m = (taken: number, cards = 1) => ({ product: "NVIDIA GB10", cards, whole: { total: 1, taken, kai_shared: 0 } });
	eq(heldGpuText(n, m(1))?.text, "1 × GB10 · in use");
	eq(heldGpuText(n, m(0))?.text, "1 × GB10 · not offered");
	eq(heldGpuText(n, undefined), null);
	eq(heldGpuText(n, m(0, 0)), null);
	eq(heldGpuText({ ...n, gpu: ROSTER_FIXTURE.find((x) => x.gpu)!.gpu }, m(1)), null, "the agent offers it");
});
check("siteUsage: cap and use over active servers only (use = running sandboxes, cap = cores x overbook), room = warm + headroom", () => {
	const ns = nodesOf(rawNode({ vcpu_total: 32, vcpu_cap: 160, vcpu_used: 8, vcpu_committed: 100, mem_mib_total: 49152, mem_mib_cap: 49152, mem_mib_used: 8192, mem_mib_committed: 20480, slots_free: 16 }),
		rawNode({ host: "c2", vcpu_total: 16, vcpu_cap: 80, vcpu_used: 0, vcpu_committed: 0, mem_mib_total: 16384, mem_mib_cap: 16384, mem_mib_used: 0, mem_mib_committed: 0, slots_free: 0 }),
		rawNode({ host: "c19", state: "draining", vcpu_total: 32, vcpu_cap: 160 }));
	const u = siteUsage(ns)[0];
	eq([u.servers, u.active, u.vcpuTotal, u.vcpuCommitted, u.vcpuPct], [3, 2, 240, 8, 3]);
	eq(u.vcpuText, "8 of 240 vCPU in use"); eq(u.memText, "8 of 64 GB in use"); eq(u.live, 6);
	eq(u.room, (16 + Math.min(30, 7)) + (0 + Math.min(40, 4)), "16 warm + min((160-100)/2, 28672/4096=7), then min(80/2, 16384/4096=4)");
});
check("siteUsage: a broker without cap/use fields falls back to total and reserved", () => {
	const u = siteUsage(nodesOf(rawNode({ vcpu_total: 4, vcpu_committed: 4, slots_free: 0 })))[0];
	eq(u.vcpuText, "4 of 4 vCPU in use"); eq(u.room, 0); eq(u.roomText, "no room for a new one");
});
check("siteUsage: a site of GPU servers only points at the GPU table, not 'no room'", () => {
	const u = siteUsage(nodesOf(rawNode({ host: "mini1", gpu: { free: 1, driver: "615", cards: [bigCard(0)] } })))[0];
	eq(u.roomText, "GPU servers only (see GPU machines)");
});
check("fleetTotals: CPU cap/use over CPU servers taking work; GPU slices and cards over GPU servers", () => {
	const ns = nodesOf(rawNode({ vcpu_total: 32, vcpu_cap: 160, vcpu_used: 6, mem_mib_cap: 65536, mem_mib_used: 4096, live_sandboxes: 3 }),
		rawNode({ host: "luyao0", site: "office", live_sandboxes: 2, gpu: { free: 1, driver: "615", slices_total: 12, slices_free: 9, cards: [bigCard(0, true, true), bigCard(1)] } }));
	const t = fleetTotals(ns); // a GPU server's cores are in the CPU pool too (2026-12-22)
	eq([t.cpu.servers, t.cpu.capCores, t.cpu.usedCores, t.cpu.running, t.cpu.coresText], [2, 192, 14, 3, "14 of 192 vCPU in use"]);
	eq(t.gpu?.slicesText, "3 of 12 slices in use"); eq(t.gpu?.cardsText, "1 of 2 cards touched (whole or sliced)"); eq(t.gpu?.running, 2);
	eq(fleetTotals(nodesOf(rawNode({}))).gpu, null);
});
check("totalUsageLine: one line, CPU then GPU", () => {
	const ns = nodesOf(rawNode({ vcpu_cap: 160, vcpu_used: 6, mem_mib_cap: 65536, mem_mib_used: 4096, live_sandboxes: 3 }),
		rawNode({ host: "luyao0", site: "office", gpu: { free: 1, driver: "615", slices_total: 12, slices_free: 9, cards: [bigCard(0, true, true), bigCard(1)] } }));
	eq(totalUsageLine(ns), "In use: CPU 14 of 192 vCPU · memory 12 of 112 GB · GPU 3 of 12 slices");
	eq(totalUsageLine(nodesOf(rawNode({ vcpu_cap: 10, vcpu_used: 1 }))).includes("GPU"), false);
	eq(totalUsageLine([]), "No sandbox servers reported.");
});
check("gpu slices: luyao0 = 2 cards x 6 slices, the broker's own free count is drawn", () => {
	const ns = nodesOf(rawNode({ site: "office", supplier: "onprem-gpu-office", host: "luyao0", vcpu_total: 22, vcpu_committed: 4,
		gpu: { free: 1, driver: "615", slices_total: 12, slices_free: 9, cards: [bigCard(0, true, true), bigCard(1)] } }));
	const v = gpuServers(ns)[0];
	eq([v.host, v.cardsText, v.slicesTotal, v.slicesFree, v.slicesText], ["luyao0", "2 × GPU · 48 GB", 12, 9, "9 of 12 slices free"]);
	eq(gpuServers(ns, new Map([["luyao0", "RTX 6000 Ada"]]))[0].cardsText, "2 × RTX 6000 Ada · 48 GB", "the model, when the GPU map knows it");
	eq([v.coresText, v.coresUseText], ["22 vCPU", "4 in use"]);
	eq(v.cells.length, 12); eq(v.cells.filter((c) => c.kind === "taken").length, 3); eq(v.cells.slice(6).every((c) => c.kind === "free"), true);
	eq(v.splitText, "6 slices of 8 GB per card, or a whole card"); eq(v.wholeText, "1 of 2 cards free whole");
	eq(gpuTotalLine([v]), "9 of 12 slices free · 1 of 2 whole cards free");
});
check("gpu slices: a whole-rented card is all taken; a broker without slice counts is worked out from the cards", () => {
	const ns = nodesOf(rawNode({ gpu: { free: 1, driver: "615", cards: [{ index: 0, memory_mib: 24467, in_use: true, shared: false, healthy: true }, { index: 1, memory_mib: 24467, in_use: false, shared: false, healthy: true }] } }));
	const v = gpuServers(ns)[0];
	eq([v.slicesTotal, v.slicesFree], [6, 3]); eq(v.cells.map((c) => c.kind), ["taken", "taken", "taken", "free", "free", "free"]);
});
check("gpu slices: a server not taking work offers none", () => {
	const v = gpuServers(nodesOf(rawNode({ state: "draining", gpu: { free: 2, driver: "615", slices_total: 12, slices_free: 12, cards: [bigCard(0), bigCard(1)] } })))[0];
	eq([v.slicesFree, v.wholeFree], [0, 0]); eq(v.cells.every((c) => c.kind === "down"), true);
});

check("card model: the roster's own product first, then the k8s map, else GPU", () => {
	const own = nodesOf(rawNode({ host: "h0", gpu: { free: 1, driver: "595", slices_total: 7, slices_free: 7, cards: [{ ...bigCard(0), product: "NVIDIA H200" }] } }))[0];
	eq(cardModel(own), "H200"); eq(cardModel(own, "RTX 5090"), "H200", "the roster wins over the map");
	eq(gpuServers([own])[0].cardsText, "1 × H200 · 48 GB");
	const bare = nodesOf(rawNode({ gpu: { free: 1, driver: "615", cards: [bigCard(0)] } }))[0];
	eq([cardModel(bare), cardModel(bare, "RTX 5090")], ["GPU", "RTX 5090"]);
});
check("sbxRunning: ONE count, CPU + GPU servers + whole GB10 / AMD 395 boxes, per site too", () => {
	const ns = nodesOf(rawNode({ live_sandboxes: 3 }), rawNode({ host: "luyao0", site: "office", live_sandboxes: 2, gpu: { free: 1, driver: "615", cards: [bigCard(0)] } }));
	const r = sbxRunning(ns, { office: 1, amd: 2 });
	eq([r.cpu, r.gpu, r.legacy, r.total], [3, 2, 3, 8]);
	eq(r.bySite, { nus: 3, office: 3, amd: 2 });
	// A CPU sandbox on a GPU server counts as CPU (operator 2026-12-23: the bar said "0 CPU · 1 GPU").
	const g = ns.find((n) => n.gpu)!;
	const held = (id: string, gpu: unknown) => ({ id, accountId: "a", name: id, state: "running", vcpu: 2, memMib: 4096, gpu }) as never;
	const m = sbxRunning([{ ...g, liveSandboxes: 2, sandboxes: [held("c", null), held("g", { slices: 1, memMib: 8192 })] }]);
	eq([m.cpu, m.gpu, m.total], [1, 1, 2]);
	eq(sbxRunning([]).total, 0);
	eq([runningWords(0), runningWords(1), runningWords(4)], ["none running", "1 sandbox running", "4 sandboxes running"]);
});
check("slice units: the broker's per-card count wins (H200 NVL 17, H100 NVL 11); without it, the nearest 8 GB", () => {
	const nvl = (mib: number, units?: number) => nodesOf(rawNode({ host: "h0", gpu: { free: 1, driver: "595",
		cards: [{ index: 0, memory_mib: mib, in_use: false, shared: false, healthy: true, ...(units ? { units } : {}) }] } }))[0];
	const h200 = gpuServers([nvl(143771, 17)])[0], h100 = gpuServers([nvl(95830, 11)])[0];
	eq([h200.slicesTotal, h200.cells.length, h200.splitText], [17, 17, "17 slices of 8 GB per card, or a whole card"]);
	eq([h100.slicesTotal, h100.cells.length, h100.splitText], [11, 11, "11 slices of 8 GB per card, or a whole card"]);
	eq(sliceCounts(nvl(143771, 17)), { total: 17, free: 17 });
	eq([gpuServers([nvl(143771)])[0].cells.length, gpuServers([nvl(95830)])[0].cells.length], [18, 12], "no units sent: today's rule");
	eq(gpuServers([nvl(49140)])[0].splitText, "6 slices of 8 GB per card, or a whole card", "home / office cards unchanged");
	eq(nodesOf(rawNode({ gpu: { free: 1, driver: "x", cards: [{ ...bigCard(0), units: 5 }] } }))[0].gpu?.cards[0].units, 5, "parsed");
});
check("true capacity: slices at the host's cap; room from what the placer has open, split by who may use it", () => {
	const s0 = rawNode({ host: "s0", vcpu_open: 1200, mem_mib_open: 2030592, open_to_all: false, gpu: { free: 4, driver: "595", slices_total: 32, slices_free: 32,
		cards: Array.from({ length: 4 }, (_, index) => ({ index, memory_mib: 143771, in_use: false, shared: false, healthy: true, units: 17, slice_cap: 8 })) } });
	const c1 = rawNode({ host: "luyao-c1", runtime: "firecracker", vcpu_cap: 80, vcpu_used: 4, mem_mib_cap: 45476, mem_mib_used: 4096, vcpu_open: 48, mem_mib_open: 12708, open_to_all: false, slots_free: 16 });
	const mini = rawNode({ host: "mini1", site: "home", supplier: "onprem-home", vcpu_cap: 75, mem_mib_cap: 22784, vcpu_open: 63, mem_mib_open: 4352, open_to_all: true });
	const ns = nodesOf(s0, c1, mini);
	const v = gpuServers(ns)[0];
	eq([v.slicesTotal, v.cells.length, v.splitText], [32, 32, "8 slices of 8 GB per card, or a whole card"]);
	eq(fleetWorkLine(ns), "room for 1 more (2 vCPU · 4 GB each), plus 498 at NUS for listed accounts", "2 GB warm slots are not room for 4 GB");
	eq(fleetWorkLine(nodesOf(c1)).endsWith("at NUS, for listed accounts only"), true, "nothing open to everyone: no 0 is said");
	eq(serverCountWords(ns, 9), "3 servers, all taking work, and 9 GB10 / AMD 395 machines that rent only whole");
	const pools = cpuPools(ns);
	eq(pools.map((p) => [p.kind, p.servers]), [["gvisor", 2], ["microvm", 1]]);
	eq([pools[1].vcpuText, pools[1].memText, pools[1].pct], ["4 of 80 vCPU", "4 of 44.4 GB", 5]);
	eq(cpuPools(nodesOf(mini)).length, 1, "one kind only: one bar");
	eq(cpuPools(nodesOf(rawNode({ runtime: "firecracker", state: "draining" }))).length, 0);
});
check("a server's CPU bar: each kind it runs with its own use, over all of the server's vCPUs", () => {
	const use = (n: Record<string, unknown>) => engineUse(nodesOf(rawNode(n))[0]).map((e) => [e.kind, e.used, Math.round(e.pct), e.sandboxes]);
	const both = { runtime: "gvisor", vcpu_cap: 1200, vcpu_used: 131, mem_mib_used: 720896, runtimes: [
		{ runtime: "gvisor", vcpu_used: 99, mem_mib_used: 589824, sandboxes: 11 }, { runtime: "firecracker", vcpu_used: 32, mem_mib_used: 131072, sandboxes: 1 }] };
	eq(use(both), [["gvisor", 99, 8, 11], ["microvm", 32, 3, 1]], "s0 on 2026-12-27");
	eq(use({ ...both, vcpu_used: 0, runtimes: both.runtimes.map((r) => ({ ...r, vcpu_used: 0, sandboxes: 0 })) }), [["gvisor", 0, 0, 0], ["microvm", 0, 0, 0]], "idle: both kinds still named");
	eq(use({ runtime: "firecracker", vcpu_cap: 80, vcpu_used: 4, live_sandboxes: 1 }), [["microvm", 4, 5, 1]], "a broker without the split: the one kind has it all");
	eq(use({ runtime: "unknown" }), [], "not reported: no split is guessed");
	const pools = cpuPools(nodesOf(rawNode(both), rawNode({ host: "c1", runtime: "firecracker", vcpu_cap: 80, vcpu_used: 4 })));
	eq(pools.map((p) => [p.kind, p.servers, p.vcpuText]), [["gvisor", 1, "99 of 1200 vCPU"], ["microvm", 2, "36 of 1280 vCPU"]], "a server with both kinds counts in both");
});
check("slice dots: s0's 4 x 17 wrap to two lines of two cards; h0, an office box and one big card stay one plain row", () => {
	const box = (host: string, n: number, mib: number, units: number, state = "active") => gpuServers(nodesOf(rawNode({ host, state, gpu: { free: n, driver: "615",
		cards: Array.from({ length: n }, (_, i) => ({ index: i, memory_mib: mib, in_use: i === 1, shared: false, healthy: true, product: "NVIDIA H200 NVL", units })) } })))[0];
	const s0 = box("s0", 4, 143771, 17);
	eq([s0.layout.grouped, s0.layout.lines, s0.layout.perLine], [true, 2, 2], "s0: two lines, two cards each");
	eq(s0.layout.cards.map((c) => [c.card, c.cells.length]), [[0, 17], [1, 17], [2, 17], [3, 17]], "each card's dots stay together");
	eq(s0.layout.cards.flatMap((c) => c.cells), s0.cells, "the same dots, in the same order");
	eq(s0.layout.cards[1].cells.every((c) => c.kind === "taken"), true, "a whole card in use is its own group, all taken");
	const capped = box("s0", 4, 143771, 8);
	eq([capped.cells.length, capped.layout.lines, capped.layout.perLine], [32, 2, 2], "s0 at 8 a card: still two lines, not one row of slivers");
	const h0 = box("h0", 2, 95830, 11, "cordoned");
	eq([h0.layout.grouped, h0.layout.lines, h0.cells.length], [false, 1, 22], "h0: one plain row, as before");
	eq([box("luyao0", 2, 49140, 6).layout.grouped, box("gx", 1, 131072, 16).layout.grouped], [false, false], "office box, one big card: unchanged");
	const eight = box("h100x8", 8, 81559, 10).layout;
	eq([eight.grouped, eight.lines, eight.perLine], [true, 3, 3], "8 x 10 dots: 3 cards a line");
	const three = box("h200x3", 3, 143771, 17).layout;
	eq([three.lines, three.perLine], [2, 2], "3 x 17: 2 + 1 (17 dots twice is all a line holds)");
});
check("rosterHosts: both names, lower case (a machine in the roster is drawn once)", () => {
	const h = rosterHosts(nodesOf(rawNode({ host: "H0", hostname: "rms-onprem-nus-h0" })));
	eq([...h].sort(), ["h0", "rms-onprem-nus-h0"]);
});
check("flat list: one list, sites in order then hostname; same count as the nodes", () => {
	const f = flatServers(ROSTER_FIXTURE);
	eq(f.length, ROSTER_FIXTURE.length);
	const sites = f.map((x) => x.site);
	const order = ["home", "office", "nus", "cloud"];
	const rank = sites.map((s) => { const i = order.indexOf(s); return i < 0 ? 9 : i; });
	eq(rank, [...rank].sort((a, b) => a - b), "site order");
	eq(f.every((x) => x.view.hostname === x.node.hostname || x.view.key === x.node.hostname || !!x.view.key), true);
});
check("site colour: fixed for known sites, stable and in range for any other, case-insensitive", () => {
	eq([siteSlot("home"), siteSlot("office"), siteSlot("nus"), siteSlot("cloud")], [0, 1, 2, 3]);
	eq(siteSlot("Home"), siteSlot("home"));
	eq(siteSlot("lab-x"), siteSlot("lab-x"));
	for (const s of ["a", "lab-x", "zzz", "", "weird site"]) eq(siteSlot(s) >= 0 && siteSlot(s) < 8, true, s);
});
check("legend: one chip per site, tooltip carries the per-site numbers; summary adds servers taking work", () => {
	const l = siteLegend(ROSTER_FIXTURE);
	eq(l.map((x) => x.site), groupBySite(ROSTER_FIXTURE).map((g) => g.site));
	for (const x of l) eq(/taking work/.test(x.title) && /vCPU/.test(x.title) && /GB/.test(x.title) && /running/.test(x.title), true, x.site);
	eq(/^\d+ servers, \d+ taking work$/.test(serverCountWords(ROSTER_FIXTURE, 0)), true, "some are not");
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
