// GPU rentals in words: dedicated cards vs shared pieces, the low-use rule, and the fleet GPU map (2026-11-29).
// Tested by gpu-rental.test.ts (run through src/workflow/workflow.test.ts). No request is made from here.

/** The site's rule for dedicated cards, as sandbox-control serves it (`gpu_evict` in the list envelope). */
export interface GpuEvictPolicy {
	enabled: boolean;
	avg_pct: number;
	window_min: number;
	applies_to?: string;
}

/** A dedicated box's last-hour GPU use (`gpu_use` on a sandbox row). `stop_at` is epoch seconds. */
export interface GpuUse {
	avg_pct: number | null;
	measured_min: number;
	window_min: number;
	threshold_pct: number;
	evict: boolean;
	stop_at: number | null;
	enforced?: boolean;
}

/** One sentence under the Dedicated checkbox. */
export function dedicatedRule(p: GpuEvictPolicy | null | undefined): string {
	if (!p || !p.enabled) return "The whole card is yours for the sandbox's lifetime.";
	return `The whole card is yours — stopped if its GPU use averages under ${p.avg_pct}% over ${minutes(p.window_min)}.`;
}

/** One sentence for the shared choice. */
export function sharedRule(): string {
	return "A piece of a card, shared with others. Never stopped for low use; it ends with the sandbox's lifetime.";
}

function minutes(m: number): string {
	return m % 60 === 0 ? `${m / 60 === 1 ? "an hour" : `${m / 60} hours`}` : `${m} min`;
}

function clock(epochSec: number): string {
	const d = new Date(epochSec * 1000);
	return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * The line under a dedicated box's state. Honest about what is not known yet: before an hour is
 * measured it says how much has been, and a stop time is shown only while use is under the line.
 */
export function gpuUseLine(u: GpuUse | null | undefined, nowSec: number = Date.now() / 1000): string | null {
	if (!u) return null;
	if (u.avg_pct === null) return "GPU use: measuring (no reading yet)";
	const pct = `${Math.round(u.avg_pct)}%`;
	const of = u.measured_min < u.window_min ? ` (${u.measured_min} of ${u.window_min} min measured)` : "";
	if (u.stop_at === null || u.enforced === false) return `GPU use, last hour: ${pct}${of}`;
	const when = u.stop_at <= nowSec + 150 ? "at the next check" : `at ${clock(u.stop_at)}`;
	return `GPU use, last hour: ${pct}${of} — under ${u.threshold_pct}%, so it stops ${when} unless use rises`;
}

/** The fleet GPU map (`GET /api/gpu-map`). */
export interface GpuMapRental {
	kind: "dedicated" | "slice" | "share" | "system";
	user: string | null;
	sandbox: string;
	what: string;
	gpus: number;
	phase: string;
	since: string | null;
	gpu_use_avg?: number | null;
	stop_at?: number | null;
}
export interface GpuMapNode {
	node: string;
	/** false = the machine is down (its labels and cards still show); absent on servers before 2026-11-29. */
	ready?: boolean;
	/** Cordoned: running work continues, nothing new starts. */
	cordoned?: boolean;
	product: string | null;
	memory_gb: number | null;
	cards: number;
	advertised: number;
	hidden: number;
	whole: { total: number; taken: number; kai_shared: number };
	slices: { slice: string; label: string | null; total: number; taken: number }[];
	shares: { label: string; per_card: number; total: number; taken: number; cards_shared: number } | null;
	reslice: { sliced_cards: string[] | null; changing: boolean } | null;
	rentals: GpuMapRental[];
}
export interface GpuMap {
	site: string | null;
	nodes: GpuMapNode[];
	policy: { dedicated_evict: GpuEvictPolicy; share_gb: number | null };
}

export const RENTAL_KIND_WORD: Record<GpuMapRental["kind"], string> = {
	dedicated: "Dedicated", slice: "MIG slice", share: "Shared", system: "System",
};

/** "NVIDIA GeForce RTX 5090" -> "RTX 5090". */
export function shortCard(p: string | null | undefined): string {
	return String(p ?? "GPU").replace(/^NVIDIA\s+/i, "").replace(/^GeForce\s+/i, "").replace(/\s+Generation$/i, "");
}

/** How a machine's cards are split right now, one short phrase per kind — what a glance at the map should say. */
export function nodeSplit(n: GpuMapNode): string[] {
	const out: string[] = [];
	const mig = n.slices.reduce((a, s) => a + s.total, 0);
	if (mig) out.push(`MIG: ${n.slices.reduce((a, s) => a + s.taken, 0)} of ${mig} slices taken`);
	if (n.shares && n.whole.kai_shared) {
		out.push(`shared: ${n.shares.taken} of ${n.whole.kai_shared * n.shares.per_card} shares taken on ` +
			`${n.whole.kai_shared} card${n.whole.kai_shared === 1 ? "" : "s"}`);
	}
	const plainTotal = n.whole.total - n.whole.kai_shared;
	if (plainTotal > 0 || !out.length) {
		out.push(`whole: ${n.whole.taken} of ${plainTotal} card${plainTotal === 1 ? "" : "s"} rented`);
	}
	if (n.hidden) out.push(`${n.hidden} busy outside Kubernetes`);
	return out;
}

/**
 * Free capacity in one phrase: what someone deciding where to rent wants to know. A free card can be rented whole
 * OR cut into shares, never both, so the two are said as alternatives; shares left on cards KAI is already sharing
 * are extra. A machine that is down offers nothing, whatever its labels still say.
 */
export function nodeFree(n: GpuMapNode): string {
	if (n.ready === false) return "offline — nothing can start here";
	const freeWhole = Math.max(0, n.whole.total - n.whole.kai_shared - n.whole.taken);
	const parts: string[] = [];
	const cards = (k: number) => `${k} whole card${k === 1 ? "" : "s"}`;
	if (n.shares) {
		const gb = Math.round((n.memory_gb ?? 0) / n.shares.per_card);
		const onShared = Math.max(0, n.whole.kai_shared * n.shares.per_card - n.shares.taken);
		if (freeWhole) parts.push(`${cards(freeWhole)} (or ${freeWhole * n.shares.per_card} ~${gb} GB shares)`);
		if (onShared) parts.push(`${onShared} share${onShared === 1 ? "" : "s"} on cards already shared`);
	} else if (freeWhole) {
		parts.push(cards(freeWhole));
	}
	const freeMig = n.slices.reduce((a, s) => a + Math.max(0, s.total - s.taken), 0);
	if (freeMig) parts.push(`${freeMig} MIG slice${freeMig === 1 ? "" : "s"}`);
	const out = parts.length ? `free: ${parts.join(" · ")}` : "nothing free";
	return n.cordoned ? `${out} — not taking new work` : out;
}

/**
 * Which shared sizes go with a chosen card model. Slices name their product as a label value
 * ("NVIDIA-H100-NVL"), products as a display name ("NVIDIA H100 NVL") — compare folded.
 */
export function sizesForProduct<T extends { product?: string | null }>(slices: T[], product: string): T[] {
	if (!product) return slices;
	const f = (s: string | null | undefined) => String(s ?? "").replace(/-/g, " ").toLowerCase().trim();
	return slices.filter((s) => f(s.product) === f(product));
}

/** "3 × 2g.24gb + 1 × 1g.24gb" and the total, for a GPU Docker box. */
export function dockerSlices(s: Record<string, number> | null | undefined): { text: string; n: number } {
	const e = Object.entries(s ?? {});
	return { text: e.map(([p, k]) => `${k} × ${p}`).join(" + "), n: e.reduce((a, [, k]) => a + k, 0) };
}

/** The line under the "Docker inside" choice of a whole GPU. */
export function gpuDockerLine(s: Record<string, number> | null | undefined): string {
	const d = dockerSlices(s);
	return `One whole card cut into ${d.n} MIG slices (${d.text}). Run Docker inside and give each container a slice: ` +
		"docker run --device nvidia.com/gpu=0 … Never stopped for low use.";
}

/** What the New sandbox form is about to rent, in one line above the Create button. */
export function rentalSummary(o: {
	site: string; mode: "cpu" | "whole" | "shared"; cores?: number; memGi?: number | null; gpus?: number;
	card?: string | null; size?: string | null; ttlHours: number; docker?: boolean; slices?: number; policy?: GpuEvictPolicy | null;
}): string {
	const life = `${o.ttlHours} h`;
	if (o.mode === "cpu") {
		const box = `${o.cores ?? "?"} ${o.cores === 1 ? "core" : "cores"}${o.memGi ? ` · ${o.memGi} GiB` : ""}`;
		return `${o.site} · ${box}${o.docker ? " · Docker inside" : ""} · ${life}`;
	}
	if (o.mode === "shared") return `${o.site} · ${o.size ?? "a shared GPU"} · ${life} — never stopped for low use`;
	if (o.docker) return `${o.site} · 1 ${o.card ? `${shortCard(o.card)} ` : ""}card as ${o.slices ?? "MIG"} slices, Docker inside · ${life} — never stopped for low use`;
	const n = o.gpus ?? 1;
	const card = o.card ? shortCard(o.card) : null;
	const what = card ? `${n} whole ${card} card${n > 1 ? "s" : ""}` : `${n} whole GPU${n > 1 ? "s" : ""}`;
	const rule = o.policy?.enabled ? ` — stopped if GPU use averages under ${o.policy.avg_pct}% for ${o.policy.window_min} min` : "";
	return `${o.site} · ${what} · ${life}${rule}`;
}
