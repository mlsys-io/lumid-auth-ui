// GPU rental words (dedicated vs shared, the low-use rule, the fleet GPU map). Run by scripts/test-workflow.mjs via
// src/workflow/workflow.test.ts.
import { dedicatedRule, dockerSlices, dueIn, policyLine, rentalRows, type GpuMap, gpuDockerLine, gpuUseLine, nodeFree, nodeSplit, rentalSummary, shortCard, sizesForProduct, type GpuMapNode } from "./gpu-rental";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}

check("the dedicated rule says the numbers the site serves", () => {
	eq(dedicatedRule({ enabled: true, avg_pct: 10, window_min: 60 }),
		"The whole card is yours — stopped if its GPU use averages under 10% over an hour.");
	eq(dedicatedRule({ enabled: false, avg_pct: 10, window_min: 60 }), "The whole card is yours for the sandbox's lifetime.");
	eq(dedicatedRule(null), "The whole card is yours for the sandbox's lifetime.");
});

check("GPU use line: measuring, busy, idle with a stop time, idle about to stop", () => {
	const base = { measured_min: 60, window_min: 60, threshold_pct: 10, evict: false, enforced: true };
	eq(gpuUseLine({ ...base, avg_pct: null, stop_at: null }), "GPU use: measuring (no reading yet)");
	eq(gpuUseLine({ ...base, avg_pct: 54.2, stop_at: null }), "GPU use, last hour: 54%");
	eq(gpuUseLine({ ...base, avg_pct: 3, measured_min: 20, stop_at: 10_000 }, 9_000)?.includes("(20 of 60 min measured) — under 10%"), true);
	eq(gpuUseLine({ ...base, avg_pct: 3, stop_at: 9_000, evict: true }, 9_000)?.endsWith("stops at the next check unless use rises"), true);
	eq(gpuUseLine({ ...base, avg_pct: 3, stop_at: 9_000, enforced: false }, 9_000), "GPU use, last hour: 3%");
	eq(gpuUseLine(null), null);
});

const n = (o: Partial<GpuMapNode>): GpuMapNode => ({
	node: "luyao1", product: "NVIDIA GeForce RTX 5090", memory_gb: 32, cards: 2, advertised: 2, hidden: 0,
	whole: { total: 2, taken: 0, kai_shared: 0 }, slices: [], shares: { label: "RTX 5090 share · 8 GB", per_card: 4, total: 8, taken: 0, cards_shared: 0 },
	reslice: null, rentals: [], ...o,
});
check("a machine's split, one phrase per kind", () => {
	eq(nodeSplit(n({ whole: { total: 2, taken: 1, kai_shared: 1 }, shares: { label: "", per_card: 4, total: 8, taken: 3, cards_shared: 1 } })),
		["shared: 3 of 4 shares taken on 1 card", "whole: 1 of 1 card rented"]);
	eq(nodeSplit(n({ product: "NVIDIA H100 NVL", whole: { total: 1, taken: 0, kai_shared: 0 }, shares: null,
		slices: [{ slice: "2g.24gb", label: null, total: 3, taken: 1 }, { slice: "1g.24gb", label: null, total: 1, taken: 0 }] })),
		["MIG: 1 of 4 slices taken", "whole: 0 of 1 card rented"]);
	eq(nodeSplit(n({ cards: 1, advertised: 0, hidden: 1, whole: { total: 0, taken: 0, kai_shared: 0 }, shares: null })),
		["whole: 0 of 0 cards rented", "1 busy outside Kubernetes"]);
});
check("what is free, in words: whole OR shares, never both", () => {
	eq(nodeFree(n({})), "free: 2 whole cards (or 8 ~8 GB shares)");
	eq(nodeFree(n({ whole: { total: 2, taken: 0, kai_shared: 1 }, shares: { label: "", per_card: 4, total: 8, taken: 1, cards_shared: 1 } })),
		"free: 1 whole card (or 4 ~8 GB shares) · 3 shares on cards already shared");
	eq(nodeFree(n({ whole: { total: 2, taken: 1, kai_shared: 1 }, shares: { label: "", per_card: 4, total: 8, taken: 4, cards_shared: 1 } })), "nothing free");
	eq(nodeFree(n({ shares: null, whole: { total: 1, taken: 0, kai_shared: 0 } })), "free: 1 whole card");
});
check("a machine that is down or cordoned says so", () => {
	eq(nodeFree(n({ ready: false })), "offline — nothing can start here");
	eq(nodeFree(n({ cordoned: true, shares: null })), "free: 2 whole cards — not taking new work");
});
check("the form says what it is about to rent", () => {
	const policy = { enabled: true, avg_pct: 10, window_min: 60 };
	eq(rentalSummary({ site: "home", mode: "cpu", cores: 4, memGi: 16, ttlHours: 8 }), "home · 4 cores · 16 GiB · 8 h");
	eq(rentalSummary({ site: "home", mode: "cpu", cores: 2, memGi: 8, ttlHours: 48, docker: true }), "home · 2 cores · 8 GiB · Docker inside · 48 h");
	eq(rentalSummary({ site: "office", mode: "whole", gpus: 1, card: "NVIDIA GeForce RTX 5080", ttlHours: 8, policy }),
		"office · 1 whole RTX 5080 card · 8 h — stopped if GPU use averages under 10% for 60 min");
	eq(rentalSummary({ site: "office", mode: "whole", gpus: 2, card: "NVIDIA RTX 6000 Ada Generation", ttlHours: 4 }), "office · 2 whole RTX 6000 Ada cards · 4 h");
	eq(rentalSummary({ site: "nus", mode: "whole", gpus: 2, ttlHours: 4 }), "nus · 2 whole GPUs · 4 h");
	eq(rentalSummary({ site: "office", mode: "shared", size: "RTX 5080 share · 8 GB", ttlHours: 8 }), "office · RTX 5080 share · 8 GB · 8 h — never stopped for low use");
});
check("a GPU Docker box says how the card is cut", () => {
	eq(dockerSlices({ "2g.24gb": 3, "1g.24gb": 1 }), { text: "3 × 2g.24gb + 1 × 1g.24gb", n: 4 });
	eq(gpuDockerLine({ "2g.24gb": 3, "1g.24gb": 1 }).startsWith("One whole card cut into 4 MIG slices (3 × 2g.24gb + 1 × 1g.24gb)."), true);
	eq(rentalSummary({ site: "nus", mode: "whole", gpus: 1, ttlHours: 4, docker: true, slices: 4 }),
		"nus · 1 card as 4 slices, Docker inside · 4 h — never stopped for low use");
	eq(rentalSummary({ site: "nus", mode: "whole", gpus: 1, ttlHours: 4, docker: true, slices: 4, card: "NVIDIA H200 NVL" }),
		"nus · 1 H200 NVL card as 4 slices, Docker inside · 4 h — never stopped for low use");
});
check("card names read short", () => {
	eq(shortCard("NVIDIA GeForce RTX 5090"), "RTX 5090");
	eq(shortCard("NVIDIA RTX 6000 Ada Generation"), "RTX 6000 Ada");
});
check("shared sizes follow the chosen card (label value vs display name)", () => {
	const sl = [{ slice: "share8@nvidia-geforce-rtx-5090", product: "NVIDIA-GeForce-RTX-5090" }, { slice: "2g.24gb", product: "NVIDIA-H100-NVL" }];
	eq(sizesForProduct(sl, "NVIDIA GeForce RTX 5090").map((s) => s.slice), ["share8@nvidia-geforce-rtx-5090"]);
	eq(sizesForProduct(sl, "").length, 2);
});

const pol = { dedicated_evict: { enabled: true, avg_pct: 10, window_min: 60 }, share_gb: 8 };
const mapOf = (site: string, nodes: Partial<GpuMapNode>[]): GpuMap => ({ site, policy: pol,
	nodes: nodes.map((n) => ({ node: "n", product: "X", cards: 1, memory_gb: 24, whole: { total: 1, taken: 0, kai_shared: 0 },
		slices: [], shares: null, hidden: 0, rentals: [], ...n }) as GpuMapNode) });
check("who has what: one row per rental, due from the server, sorted by site then machine", () => {
	const home = mapOf("home", [
		{ node: "luyaomini3", rentals: [{ kind: "share", user: "minhao", sandbox: "mle-b", what: "share · ~8 GB", gpus: 0, phase: "Running", since: null, expires_at: "1796029728" }] },
		{ node: "luyaomini1", rentals: [{ kind: "share", user: "minhao", sandbox: "mle-a", what: "share · ~8 GB", gpus: 0, phase: "Running", since: null, expires_at: "1796029920" }] },
	]);
	const nus = mapOf("nus", [{ node: "s0", rentals: [{ kind: "dedicated", user: "wux", sandbox: "r1a", what: "1 whole card", gpus: 1, phase: "Running", since: null, gpu_use_avg: 84.4 }] }]);
	const rows = rentalRows([{ site: "nus", map: nus }, { site: "home", map: home }], [], ["home", "office", "nus"]);
	eq(rows.map((r) => `${r.site}/${r.machine}/${r.sandbox}`), ["home/luyaomini1/mle-a", "home/luyaomini3/mle-b", "nus/s0/r1a"]);
	eq(rows[0].due, 1796029920000);
	eq(rows[0].use, "not limited");
	eq(rows[2].use, "84%");
	eq(rows[2].due, null);
});
check("a queued box listed under every machine it may land on is ONE row with no machine", () => {
	const q = { kind: "dedicated" as const, user: "cat", sandbox: "q", what: "1 whole card", gpus: 1, phase: "Queued", since: null };
	const rows = rentalRows([{ site: "office", map: mapOf("office", [{ node: "luyao0", rentals: [q] }, { node: "luyao1", rentals: [q] }]) }]);
	eq(rows.length, 1);
	eq(rows[0].machine, null);
});
check("admin rows add email + a fallback due to GPU rows, and every CPU box as its own row", () => {
	const m = mapOf("home", [{ node: "luyaomini1", rentals: [{ kind: "share", user: "minhao", sandbox: "mle-a", what: "share", gpus: 0, phase: "Running", since: null }] }]);
	const rows = rentalRows([{ site: "home", map: m }], [
		{ site: "home", user: "minhao", name: "mle-a", email: "m@x.io", node: "luyaomini1", phase: "Running", cpu: "4", memory: "16Gi", gpu: 0, expires_at: "1796029920" },
		{ site: "office", user: "amy", name: "dev", email: "a@x.io", node: "luyao2", phase: "Running", cpu: "2", memory: "8Gi", gpu: 0, expires_at: null },
	], ["home", "office"]);
	eq(rows.map((r) => [r.sandbox, r.email, r.kind, r.due]), [["mle-a", "m@x.io", "share", 1796029920000], ["dev", "a@x.io", "cpu", null]]);
	eq(rows[1].what, "2 CPU · 8Gi");
});
check("due in words", () => {
	const now = 1_000_000_000_000;
	eq(dueIn(null, now), "—");
	eq(dueIn(now - 1, now), "overdue");
	eq(dueIn(now + 12 * 60_000, now), "in 12 min");
	eq(dueIn(now + (3 * 60 + 10) * 60_000, now), "in 3 h 10 min");
	eq(dueIn(now + 52 * 3600_000, now), "in 2 d 4 h");
	eq(dueIn(now + 48 * 3600_000, now), "in 2 d");
});
check("the eviction rule is said once for the whole section", () => {
	eq(policyLine([{ map: null }, { map: mapOf("home", []) }]),
		"Dedicated: stopped if its GPU use averages under 10% over an hour. Shares (~8 GB pieces of a card) and MIG slices are never stopped for low use.");
	eq(policyLine([{ map: null }]), "");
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
