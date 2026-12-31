import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
// compute — the words behind the Compute panel: what machines exist, how many
// are in use, and where this app's waiting runs stand. Pure and tested.
//
// Generic on purpose: every research app sends experiments to compute and gets
// feedback; compute is limited, so runs queue. Which machines an app's runs
// need is app-specific, so the panel shows the fleet as it is and the app's
// own queue — it never guesses which machine a run will get.

export interface ComputeCapacity { site: string; kind: string; total: number; busy: number; idle: number }
export interface QueueRow {
	req_id: string; loop: string; experiment_id?: string | null; state: string;
	remaining?: number; ran?: number; priority?: number;
	submitted_at?: number | string; updated_at?: number | string;
	last_error?: string | null; branch_label?: string | null; variant_id?: string | null; position?: number | null;
}

/** "NVIDIA GeForce RTX 5080" → "RTX 5080"; "NVIDIA RTX PRO 4000 Blackwell SFF Edition" → "RTX PRO 4000". */
export function shortKind(kind: string): string {
	if (/^cpu$/i.test(kind.trim())) return "CPU";
	let k = kind.replace(/^NVIDIA\s+/i, "").replace(/^GeForce\s+/i, "").replace(/\s+(Generation|Edition|SFF|Blackwell)\b.*$/i, "");
	k = k.replace(/\s+Ada$/i, " Ada").trim();
	return k || kind;
}

export interface CapacityRow { kind: string; label: string; gpu: boolean; total: number; busy: number; sites: string[] }

/** Machines by kind across sites; GPUs first (largest first), CPU last. */
export function capacityRows(cap: ComputeCapacity[]): CapacityRow[] {
	const by = new Map<string, CapacityRow>();
	for (const c of cap) {
		const label = shortKind(c.kind);
		const row = by.get(label) ?? { kind: c.kind, label, gpu: label !== "CPU", total: 0, busy: 0, sites: [] };
		row.total += c.total;
		row.busy += c.busy;
		if (!row.sites.includes(c.site)) row.sites.push(c.site);
		by.set(label, row);
	}
	return [...by.values()].filter((r) => r.total > 0).sort((a, b) => Number(b.gpu) - Number(a.gpu) || b.total - a.total || a.label.localeCompare(b.label));
}

export function capacityLine(r: CapacityRow): string {
	if (r.busy >= r.total) return `all ${r.total} in use`;
	if (r.busy === 0) return `${r.total} free`;
	return `${r.busy} of ${r.total} in use`;
}

/** All machines in one line: "GPUs 3 of 14 busy · CPUs 0 of 22 busy" — the
 *  breakdown by kind goes in the tooltip (capacityRows). */
export function machinesLine(rows: CapacityRow[]): string {
	const sum = (gpu: boolean) => rows.filter((r) => r.gpu === gpu).reduce((a, r) => ({ busy: a.busy + r.busy, total: a.total + r.total }), { busy: 0, total: 0 });
	const g = sum(true), c = sum(false);
	const part = (word: string, x: { busy: number; total: number }) => (x.total ? `${word} ${x.busy} of ${x.total} busy` : "");
	return [part("GPUs", g), part("CPUs", c)].filter(Boolean).join(" · ");
}


export interface QueueItem { key: string; loop: string; version: string | null; state: "waiting" | "running" | "done" | "failed" | "cancelled"; line: string; position: number | null }

/** Queue rows in words: waiting ones in drain order with their place in line. */
export function queueItems(rows: QueueRow[]): { waiting: QueueItem[]; running: QueueItem[] } {
	const waiting: QueueItem[] = [], running: QueueItem[] = [];
	for (const r of rows) {
		const version = r.variant_id || r.branch_label || null;
		const left = Math.max(0, r.remaining ?? 0), ran = Math.max(0, r.ran ?? 0);
		const runsWord = (n: number) => `${n} run${n === 1 ? "" : "s"}`;
		if (r.state === "queued") {
			const pos = r.position ?? null;
			const parts = [pos ? (pos === 1 ? "next in line" : `#${pos} in line`) : "waiting"];
			if (left > 1) parts.push(`${runsWord(left)} to go`);
			if (r.last_error) parts.push("retrying after an error");
			waiting.push({ key: r.req_id, loop: r.loop, version, state: "waiting", line: parts.join(" · "), position: pos });
		} else if (r.state === "running") {
			running.push({ key: r.req_id, loop: r.loop, version, state: "running", line: left > 0 ? `${ran} done, ${runsWord(left)} to go` : "running", position: null });
		}
	}
	waiting.sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9));
	return { waiting, running };
}

/** A version's name on a run card. A decimal and a hyphen before a digit are part of the name
 *  (R15 bug 14: llm-0.6b read "Llm 0 6b", 0.7 read "0 7"): "llm_0_6b" → "Llm 0.6B", "gb10_0_7" → "Gb10 0.7",
 *  "llm-0.6b" stays "Llm-0.6B". A name with spaces already is words and is left alone. */
export function versionName(v: string): string {
	if (/\s/.test(v)) return v;
	const dec = v
		.replace(/(^|[_-])0_(\d+)(?![0-9])/g, "$10.$2")
		.replace(/(^|[_-])(\d)_(\d+[kmbt])(?![a-z0-9])/gi, "$1$2.$3");
	const words = dec.replace(/_+/g, " ").replace(/-(?!\d)/g, " ").replace(/\s+/g, " ").trim()
		.replace(/\b(\d+(?:\.\d+)?)b\b/g, "$1B");
	return words.replace(/^\w/, (c) => c.toUpperCase());
}
export const versionLabel = (v: string | null) => (v ? versionName(v) : null);

/** Each experiment's runs at work right now, from the app's queue: versions running and waiting (2026-12-12,
 *  operator: "when job running, the experiment node appearance should look different"). */
export interface ExperimentWork { running: number; waiting: number }
export function experimentsAtWork(rows: readonly QueueRow[] | null | undefined): Map<string, ExperimentWork> {
	const out = new Map<string, ExperimentWork>();
	for (const r of rows ?? []) {
		if (!r.experiment_id) continue;
		const kind = r.state === "running" ? "running" : r.state === "queued" ? "waiting" : null;
		if (!kind) continue;
		const w = out.get(r.experiment_id) ?? { running: 0, waiting: 0 };
		w[kind]++;
		out.set(r.experiment_id, w);
	}
	return out;
}

/** "Running now · 2 versions · 3 waiting", "3 versions waiting to run", or "" when nothing is at work. */
export function experimentWorkWords(w: ExperimentWork | undefined, L: AppWords = NORMAL_WORDS): string {
	if (!w || (w.running === 0 && w.waiting === 0)) return "";
	const v = (n: number) => L.n(n, "version");
	if (w.running > 0) return `Running now · ${v(w.running)}${w.waiting ? ` · ${w.waiting} waiting` : ""}`;
	return `${v(w.waiting)} waiting to run`;
}
