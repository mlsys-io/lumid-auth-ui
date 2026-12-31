// run-details — the words and numbers of a run's details, during and after the run (2026-12-11,
// operator: "is there a way to view running details (during and after the run)" → "it must be as
// detailed as possible. see what logs/results/resource usage can be shown").
//
// Sources (all read-only):
//   - identity GET /me/runs/measurements: every measurement the run asked for — each service step as it
//     is asked for, admitted and settled, with what it used (GPU-s, CPU-s, cost, tokens) and whether
//     it was served from an earlier identical one;
//   - identity GET /me/runs/measurements/logs: a measurement's FlowMesh job log (live, then archived);
//   - the run's own record (cycle detail): each stage's start/end and outputs (a GPU measurement
//     writes ~100 numbers: power, energy, VRAM and KV peaks, latencies, the engine it ran),
//     the run's memory peak and limit, its LLM cost by model.

import { dollarWords, notionalPart } from "./spend";

export interface RunMeasurement {
	key: string;
	instrument?: string;
	version?: string;
	service?: string;
	title?: string;
	status: string;
	/** How it was served: fresh / submitted (measured now), joined (one already running), cached. */
	outcome?: string;
	asked_at?: string;
	admitted_at?: string | null;
	settled_at?: string | null;
	gpu_s?: number | null;
	cpu_s?: number | null;
	gpu_type?: string;
	metered?: string;
	cost_usd?: number | null;
	tokens_in?: number | null;
	tokens_out?: number | null;
	error?: string;
	/** Where it stands in its service's line while waiting. */
	words?: string;
	job_site?: string;
	has_log?: boolean;
	/** Where it runs now (identity #298): site and GPU for everyone, the machine for admins. */
	placement?: RunPlacement;
	/** Identity #303 (every executor, not only fleet jobs): when it started, how long it waited and ran (seconds),
	 *  and where it ran in words ("LQT backtest worker · cloud"). A reused one (`reused`, from an earlier identical
	 *  measurement or joined to one) keeps the original's ran_s / where, says when that ran (`measured_at`), waited 0
	 *  and cost this run 0 (`saved_usd` = what the original cost). */
	started_at?: string | null;
	waited_s?: number | null;
	ran_s?: number | null;
	reused?: boolean;
	measured_at?: string | null;
	where?: string;
	saved_usd?: number | null;
}

/** Reused from an earlier identical measurement (or joined to one another request paid for). */
export function measurementReused(m: Pick<RunMeasurement, "outcome" | "reused">): boolean {
	return m.reused === true || m.outcome === "cached";
}

/** Where it ran, in words: identity's `where` (every executor), else the fleet job's GPU and site. */
export function measurementWhere(m: Pick<RunMeasurement, "where" | "gpu_type" | "job_site">): string {
	return m.where?.trim() || [m.gpu_type, m.job_site].filter(Boolean).join(" at ");
}

export interface RunPlacement { site?: string; gpu?: string; gpus?: number; machine?: string }

/**
 * Where a run in flight is, in one line (2026-12-12, operator of the running tile: "on what GPU? on what
 * machine?"): the measurement running now, "Sandbox measurement · RTX 5080 · luyaomini3 · home"; else one
 * still waiting, in its line's words; else "" (the run asked for none yet, or they all came back).
 */
export function liveWhereWords(items: RunMeasurement[] | null | undefined): string {
	const open = (items || []).filter((m) => !m.settled_at);
	const placed = [...open].reverse().find((m) => m.placement);
	if (placed?.placement) {
		const p = placed.placement;
		const gpu = p.gpu ? `${(p.gpus ?? 0) > 1 ? `${p.gpus}× ` : ""}${p.gpu}` : "";
		return [measurementName(placed), gpu, p.machine, p.site].filter(Boolean).join(" · ");
	}
	const waiting = open.find((m) => m.words);
	if (waiting?.words) return `${measurementName(waiting)}: ${waiting.words}`;
	const going = [...open].reverse().find((m) => m.job_site);
	return going ? `${measurementName(going)} · ${going.job_site}` : "";
}

export interface RunLogEntry {
	cursor?: string;
	ts?: string;
	level?: string;
	logger?: string;
	message?: string;
	stream?: string;
	type?: string;
	task_id?: string;
	source?: string;
}

const secs = (iso?: string | null): number | null => {
	if (!iso) return null;
	const t = Date.parse(iso);
	return Number.isFinite(t) ? t / 1000 : null;
};

/** "a3f4…/mlsys-research.simulate" → "Simulate"; a title wins. */
export function measurementName(m: Pick<RunMeasurement, "title" | "instrument" | "service">, titles?: ReadonlyMap<string, string>): string {
	if (m.title) return m.title;
	// A command service of the app itself has no catalog row, so identity sends no title; the app's own listing
	// (GET /me/measure/instruments?app=) has it: onboarding.grade_case → "Consulting case grader".
	for (const k of [m.instrument, m.service]) {
		if (!k) continue;
		const t = titles?.get(k) ?? titles?.get(k.split("/").pop() ?? "");
		if (t) return t;
	}
	const raw = (m.instrument || m.service || "").split("/").pop() || "";
	const tail = raw.includes(".") ? raw.slice(raw.lastIndexOf(".") + 1) : raw;
	const words = tail.replace(/[-_]+/g, " ").trim();
	return words ? words[0].toUpperCase() + words.slice(1) : "A measurement";
}

/** A measurement's version in words: "0.2.35", "v1.4". A command service is versioned `<app>@<app version>`
 *  ("onboarding@0.2.35" read "vonboarding@0.2.35"); the app is the service's own, so only its number is said.
 *  Content hashes are not a version worth showing. */
export function measurementVersionWords(v?: string | null): string {
	if (!v) return "";
	const at = v.lastIndexOf("@");
	const n = (at > 0 ? v.slice(at + 1) : v).trim();
	if (!n || /^(sha256:|[0-9a-f]{16,})/i.test(n)) return "";
	return /^\d/.test(n) ? `v${n}` : n;
}

export type MeasurementState = "waiting" | "running" | "done" | "failed" | "cancelled";

export function measurementState(m: Pick<RunMeasurement, "status" | "admitted_at">): MeasurementState {
	const s = (m.status || "").toLowerCase();
	if (s === "queued") return m.admitted_at ? "running" : "waiting";
	if (s === "running") return "running";
	if (s === "succeeded" || s === "done" || s === "cached") return "done";
	if (s === "cancelled") return "cancelled";
	return "failed";
}

/** How long it waited in line and how long it ran (seconds; null when not known yet). */
export function measurementTimes(m: RunMeasurement, now = Date.now() / 1000): { waited: number | null; ran: number | null } {
	const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, x) : null);
	// A reused one: this run waited for nothing, and the time it shows is the original's (identity #303; an older
	// identity sent neither, and the row says so with dashes).
	if (measurementReused(m)) return { waited: num(m.waited_s), ran: num(m.ran_s) };
	// Settled: identity's own numbers, which know when a non-fleet worker really started and ended.
	if (m.settled_at && (num(m.ran_s) != null || num(m.waited_s) != null)) return { waited: num(m.waited_s), ran: num(m.ran_s) };
	const asked = secs(m.asked_at), admitted = secs(m.started_at) ?? secs(m.admitted_at), settled = secs(m.settled_at);
	const waited = asked != null ? Math.max(0, (admitted ?? (measurementState(m) === "waiting" ? now : settled ?? now)) - asked) : null;
	const ran = admitted != null ? Math.max(0, (settled ?? now) - admitted) : null;
	return { waited: waited != null && waited < 1 && admitted == null && settled != null ? null : waited, ran };
}

/** How it was served, in words. */
export function servedWords(outcome?: string): string {
	switch (outcome) {
		case "cached": return "from an earlier identical measurement";
		case "joined": return "joined an identical one already running";
		case "fresh": case "submitted": return "measured for this run";
		default: return "";
	}
}

/** The part of a measurement's dollars that is device time at the platform's rates (notional: nothing is billed). */
export function measurementNotionalUsd(m: Pick<RunMeasurement, "cost_usd" | "gpu_s" | "cpu_s" | "gpu_type">): number {
	return notionalPart({ cost_usd: m.cost_usd ?? 0, gpu_s: m.gpu_s ?? 0, cpu_s: m.cpu_s ?? 0, gpu_type: m.gpu_type });
}

/** One measurement's cost cell, and whether it was charged (round 15: "$0.02 notional" gave no way to tell):
 *  "free" with "nothing charged" for a reused or zero-cost one; "$0.0200" with "not charged" when all of it is device
 *  time at platform rates; "of it not charged" when part is; "charged (model calls)" only for a measurement that spent
 *  model tokens and has money beyond its device time; no note when the data does not say. */
export function measurementCostWords(m: Pick<RunMeasurement, "cost_usd" | "gpu_s" | "cpu_s" | "gpu_type" | "tokens_in" | "tokens_out" | "outcome" | "reused">): { text: string; note: string } {
	if (measurementReused(m)) return { text: "free", note: "reused, nothing charged" };
	const cost = m.cost_usd ?? null;
	if (cost == null) return { text: "\u2014", note: "" };
	if (!(cost > 0)) return { text: "free", note: "nothing charged" };
	const notional = measurementNotionalUsd(m);
	const billed = cost - notional;
	const text = `$${cost.toFixed(4)}`;
	if (billed < 0.005) return { text, note: "not charged" };
	if (notional >= 0.005) return { text, note: `$${notional.toFixed(2)} of it not charged` };
	return { text, note: (m.tokens_in || m.tokens_out) ? "charged (model calls)" : "" };
}

/** The run's services total in one line: "$0.04 (not charged)" / "$1.52 ($0.03 of it notional)" (spend.dollarWords). */
export function measurementsCostWords(ms: RunMeasurement[]): string {
	const fresh = ms.filter((m) => !measurementReused(m));
	const cost = fresh.reduce((a, m) => a + (m.cost_usd || 0), 0);
	return cost > 0 ? dollarWords(cost, fresh.reduce((a, m) => a + measurementNotionalUsd(m), 0)) : "";
}

export interface UsageTotals { gpu_s: number; cpu_s: number; cost_usd: number; tokens: number; measured: number; cached: number }

export function usageTotals(ms: RunMeasurement[]): UsageTotals {
	const t: UsageTotals = { gpu_s: 0, cpu_s: 0, cost_usd: 0, tokens: 0, measured: 0, cached: 0 };
	for (const m of ms) {
		if (measurementReused(m)) { t.cached++; continue; }
		t.measured++;
		t.gpu_s += m.gpu_s || 0;
		t.cpu_s += m.cpu_s || 0;
		t.cost_usd += m.cost_usd || 0;
		t.tokens += (m.tokens_in || 0) + (m.tokens_out || 0);
	}
	return t;
}

/** A log line as shown: progress bars rewrite themselves with \r, so keep the last frame. */
export function cleanLogMessage(msg?: string): string {
	const s = String(msg ?? "");
	const frames = s.split("\r").map((x) => x.trim()).filter(Boolean);
	const last = frames.length ? frames[frames.length - 1] : s.trim();
	return last.length > 2000 ? `${last.slice(0, 2000)}…` : last;
}

export type LogTone = "error" | "warn" | "info" | "debug";
export function logTone(level?: string): LogTone {
	const l = (level || "").toUpperCase();
	if (l.startsWith("ERR") || l === "CRITICAL" || l === "FATAL") return "error";
	if (l.startsWith("WARN")) return "warn";
	if (l === "DEBUG" || l === "TRACE") return "debug";
	return "info";
}

/** Merge a fresh tail of a log into what is shown: by cursor, oldest first, at most `cap`. */
export function mergeLog(shown: RunLogEntry[], fresh: RunLogEntry[], cap = 2000): RunLogEntry[] {
	const seen = new Set(shown.map((e) => e.cursor).filter(Boolean));
	const out = [...shown];
	for (const e of fresh) if (!e.cursor || !seen.has(e.cursor)) { out.push(e); if (e.cursor) seen.add(e.cursor); }
	return out.length > cap ? out.slice(out.length - cap) : out;
}

// ── the run's own record ──────────────────────────────────────────────────

type Stage = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const stageId = (s: Stage): string => String(s.id ?? s.loop ?? s.use ?? "step");

export interface TimelineBar { id: string; start: number; end: number; status: string }

/** Each stage's start and end, relative to the first start (seconds); none when fewer than two have times. */
export function stageTimeline(stages: unknown): TimelineBar[] {
	if (!Array.isArray(stages)) return [];
	const rows = stages.map((s: Stage) => ({ id: stageId(s), a: num(s.started_at), b: num(s.ended_at), status: String(s.status ?? "") }))
		.filter((r) => r.a != null);
	if (rows.length < 2) return [];
	const t0 = Math.min(...rows.map((r) => r.a!));
	return rows.map((r) => ({ id: r.id, start: r.a! - t0, end: Math.max(r.a!, r.b ?? r.a!) - t0, status: r.status }));
}

export interface Fact { label: string; value: string; step?: string }

const FACTS: Array<[string, string, (v: unknown) => string | null]> = [
	["measured_on", "Measured on", (v) => (typeof v === "string" && v ? v : null)],
	["gpu_requested", "GPU asked for", (v) => (typeof v === "string" && v ? v : null)],
	["power_w_avg", "Power, average", (v) => (num(v) != null ? `${num(v)!.toFixed(1)} W` : null)],
	["power_w_idle", "Power, idle", (v) => (num(v) != null ? `${num(v)!.toFixed(1)} W` : null)],
	["energy_j", "Energy", (v) => (num(v) != null ? `${Math.round(num(v)!)} J` : null)],
	["energy_j_per_tok", "Energy per output token", (v) => (num(v) != null ? `${num(v)!.toFixed(3)} J` : null)],
	["energy_j_per_req", "Energy per request", (v) => (num(v) != null ? `${num(v)!.toFixed(1)} J` : null)],
	["vram_peak_gib", "GPU memory, peak", (v) => (num(v) != null ? `${num(v)!.toFixed(2)} GiB` : null)],
	["kv_peak_gib", "KV cache, peak", (v) => (num(v) != null ? `${num(v)!.toFixed(2)} GiB` : null)],
	["image_tag", "Image", (v) => (typeof v === "string" && v ? v : null)],
	["sandbox_image_tag", "Sandbox image", (v) => (typeof v === "string" && v ? v : null)],
	["simulator_version", "Simulator", (v) => (typeof v === "string" && v ? `v${v}` : null)],
];

/** What a run used and where it ran, from its stages' outputs and its own summary. */
export function runFacts(stages: unknown, summary?: Record<string, unknown> | null): Fact[] {
	const out: Fact[] = [];
	if (summary) {
		const peak = num(summary.peak_rss_gib), limit = num(summary.memory_limit_gib), dur = num(summary.duration_s);
		if (dur != null) out.push({ label: "Ran for", value: dur < 90 ? `${dur.toFixed(1)} s` : `${Math.floor(dur / 60)} min ${Math.round(dur % 60)} s` });
		if (peak != null) out.push({ label: "Run memory, peak", value: `${peak < 1 ? `${Math.round(peak * 1024)} MiB` : `${peak.toFixed(2)} GiB`}${limit != null ? ` of ${limit} GiB` : ""}` });
		const cost = summary.cost as { calls?: number; total_tokens?: number; cost_usd?: number; by_model?: Record<string, { calls: number; input_tokens: number; output_tokens: number }> } | undefined;
		if (cost && (cost.calls || cost.total_tokens)) {
			const models = Object.entries(cost.by_model || {}).map(([m, c]) => `${m}: ${c.calls} call${c.calls === 1 ? "" : "s"}, ${(c.input_tokens + c.output_tokens).toLocaleString()} tokens`);
			out.push({ label: "Model calls", value: models.length ? models.join(" · ") : `${cost.calls ?? 0} calls, ${(cost.total_tokens ?? 0).toLocaleString()} tokens` });
		}
	}
	if (Array.isArray(stages)) {
		for (const s of stages as Stage[]) {
			const o = (s.outputs && typeof s.outputs === "object" ? s.outputs : {}) as Record<string, unknown>;
			const step = stageId(s);
			for (const [k, label, fmt] of FACTS) {
				const v = fmt(o[k]);
				if (v) out.push({ label, value: v, step });
			}
			const ident = o.identity as Record<string, unknown> | undefined;
			if (ident && typeof ident === "object") {
				if (typeof ident.driver === "string") out.push({ label: "GPU driver", value: ident.driver, step });
				if (Array.isArray(ident.engine_args) && ident.engine_args.length) out.push({ label: "Engine arguments", value: ident.engine_args.join(" "), step });
				for (const k of ["engine", "engine_version", "model", "gpu_name", "cuda"]) {
					if (typeof ident[k] === "string" && ident[k]) out.push({ label: k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), value: String(ident[k]), step });
				}
			}
		}
	}
	return out;
}

/** The fleet jobs each stage names (`fleet_jobs: {prepare, measure}`), for their logs. */
export function stageJobs(stages: unknown): Array<{ step: string; role: string; id: string }> {
	if (!Array.isArray(stages)) return [];
	const out: Array<{ step: string; role: string; id: string }> = [];
	for (const s of stages as Stage[]) {
		// A service step names its jobs in its outputs; a model or drawn-graph step on the row itself (LumidOS #237),
		// so later steps never read them.
		for (const fj of [(s.outputs as Record<string, unknown> | undefined)?.fleet_jobs, s.fleet_jobs]) {
			if (!fj || typeof fj !== "object") continue;
			for (const [role, id] of Object.entries(fj as Record<string, unknown>)) {
				if (typeof id !== "string" || !/^[a-z0-9-]+:(fm|ll):[A-Za-z0-9_.-]+$/.test(id)) continue;
				if (!out.some((j) => j.id === id)) out.push({ step: stageId(s), role, id });
			}
		}
	}
	return out;
}

const HIDDEN_KEY = /(secret|password|bearer|api_?key|credential)|(^|_)token$/i;

export interface NumberRow { key: string; value: string; long?: boolean }

/** Every output of every stage, as rows of key and value (objects and lists as JSON). */
export function everyNumber(stages: unknown): Array<{ step: string; rows: NumberRow[] }> {
	if (!Array.isArray(stages)) return [];
	return (stages as Stage[]).map((s) => {
		const o = (s.outputs && typeof s.outputs === "object" ? s.outputs : {}) as Record<string, unknown>;
		const rows: NumberRow[] = [];
		for (const [k, v] of Object.entries(o)) {
			if (HIDDEN_KEY.test(k) || v === null || v === undefined || v === "") continue;
			const value = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
			rows.push({ key: k, value, long: value.length > 140 || value.includes("\n") });
		}
		return { step: stageId(s), rows };
	}).filter((g) => g.rows.length > 0);
}

/** A log reply in any of its shapes (FlowMesh `{entries:[{cursor, event}]}`, identity's trimmed rows,
 *  `{logs: …}`, a bare list) as flat entries, oldest first. */
export function logEntriesOf(raw: unknown): RunLogEntry[] {
	let v: unknown = raw;
	if (v && typeof v === "object" && !Array.isArray(v) && "logs" in (v as object)) v = (v as { logs: unknown }).logs;
	if (v && typeof v === "object" && !Array.isArray(v) && "entries" in (v as object)) v = (v as { entries: unknown }).entries;
	if (!Array.isArray(v)) return [];
	return v.filter((e) => e && typeof e === "object").map((e: Record<string, unknown>) => {
		const ev = (e.event && typeof e.event === "object" ? e.event : e) as Record<string, unknown>;
		const s = (k: string) => (typeof ev[k] === "string" ? (ev[k] as string) : typeof ev[k] === "number" ? String(ev[k]) : undefined);
		return { cursor: typeof e.cursor === "string" ? e.cursor : undefined, ts: s("ts"), level: s("level"), logger: s("logger"),
			message: s("message") ?? s("line") ?? s("msg"), stream: s("stream"), type: s("type"), task_id: s("task_id"), source: s("source") };
	});
}

/** A cycle id ("20261211T074641Z") in unix seconds; null when it isn't one. */
export function cycleSeconds(ts?: string | null): number | null {
	const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(ts || "");
	return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : null;
}

/** The finished run a run-in-flight became: a run in flight is listed at the time Run now was pressed;
 *  the run itself is stamped a moment later. The earliest finished run at or after it, within 10 min. */
export function finishedRunFor(pressed: string, cycles: Array<{ ts: string; in_flight?: boolean; running?: boolean; queued?: boolean }>): string | null {
	const p = cycleSeconds(pressed);
	if (p == null) return null;
	let best: { ts: string; t: number } | null = null;
	for (const c of cycles) {
		if (c.in_flight || c.running || c.queued) continue;
		const t = cycleSeconds(c.ts);
		if (t == null || t < p || t - p > 600) continue;
		if (!best || t < best.t) best = { ts: c.ts, t };
	}
	return best?.ts ?? null;
}

/** The run in flight a running tile meant: the queue's time and the runs list's differ by seconds, so the
 *  in-flight or running run nearest `ts`, within 15 min. */
export function liveRunNear(ts: string, cycles: Array<{ ts: string; in_flight?: boolean; running?: boolean }>): string | null {
	const p = cycleSeconds(ts);
	if (p == null) return null;
	let best: { ts: string; d: number } | null = null;
	for (const c of cycles) {
		if (!c.in_flight && !c.running) continue;
		const t = cycleSeconds(c.ts);
		if (t == null) continue;
		const d = Math.abs(t - p);
		if (d <= 900 && (!best || d < best.d)) best = { ts: c.ts, d };
	}
	return best?.ts ?? null;
}

/** What a run address opens on the map's run panel (2026-12-13, operator: "make [the run page] a pop up panel on
 *  the graph"). An address may name a run's own id, or the time Run now was pressed (the running tiles and the
 *  in-flight card link to the press): that press is a run in flight until the run lands, a moment later, under its
 *  own id. Never "Skipped" for a press, never a skeleton that never ends.
 *   - reading:  the runs list hasn't come yet
 *   - run:      a run with a record (finished, or running with its folder)
 *   - live:     pressed, not finished, no record yet (the in-flight row)
 *   - starting: pressed a moment ago and not listed yet — keep reading the list
 *   - lookup:   not in the list (older than it, or mistyped): read the run itself, which answers 404 when there's none */
export type RunResolution =
	| { kind: "reading" }
	| { kind: "run"; ts: string }
	| { kind: "live"; ts: string }
	| { kind: "starting" }
	| { kind: "lookup"; ts: string };

export const PRESS_STARTING_S = 30 * 60;

export function resolveRun(
	ts: string,
	allCycles: Array<{ ts: string; in_flight?: boolean; running?: boolean; queued?: boolean; branch_label?: string | null; intent_id?: string }> | null,
	nowSec: number,
	/** The version the address is about. A batch of runs is pressed in one second, so a time alone names all of
	 *  them (12 cards opened whichever run was listed first); with a version, only that version's runs are
	 *  candidates, and until one is listed the press is "starting", never another version's run. */
	version?: string | null,
	/** What lum.id said about THIS press: the run request's id (Run's answer, `?intent=`) and, once the runner has
	 *  named it, the run's own id (/me/runs/measurements `run_id` → its ts). Followed before any guess by time:
	 *  the press time is the browser's or identity's clock, and the runner names the run seconds later
	 *  (053019Z pressed, 053022Z made; the page read 053019Z and said "Couldn't read this run's steps"). */
	follow?: { intent?: string | null; runTs?: string | null },
): RunResolution {
	if (allCycles === null) return { kind: "reading" };
	if (follow?.runTs) {
		const own = allCycles.find((c) => c.ts === follow.runTs);
		if (own) return own.in_flight || own.queued ? { kind: "live", ts: own.ts } : { kind: "run", ts: own.ts };
	}
	if (follow?.intent) {
		const own = allCycles.find((c) => (c as { intent_id?: string }).intent_id === follow.intent);
		if (own) return own.in_flight || own.queued || own.running ? { kind: "live", ts: own.ts } : { kind: "run", ts: own.ts };
	}
	const cycles = version ? allCycles.filter((c) => c.branch_label === version) : allCycles;
	if (version && !cycles.length) {
		const p0 = cycleSeconds(ts);
		return p0 != null && nowSec - p0 >= 0 && nowSec - p0 < PRESS_STARTING_S ? { kind: "starting" } : { kind: "lookup", ts };
	}
	const exact = cycles.find((c) => c.ts === ts);
	if (exact) return exact.in_flight || exact.queued ? { kind: "live", ts } : { kind: "run", ts };
	const p = cycleSeconds(ts);
	if (p == null) return { kind: "lookup", ts };
	// The in-flight row of this press: listed at the press, a few seconds off the tile's time.
	let near: { ts: string; d: number } | null = null;
	for (const c of cycles) {
		if (!c.in_flight && !c.queued) continue;
		const t = cycleSeconds(c.ts);
		if (t == null) continue;
		const d = Math.abs(t - p);
		if (d <= 120 && (!near || d < near.d)) near = { ts: c.ts, d };
	}
	if (near) return { kind: "live", ts: near.ts };
	// The run it became: the earliest finished one at or after the press.
	const done = finishedRunFor(ts, cycles);
	if (done) return { kind: "run", ts: done };
	// Still going under its own id (a running row has its folder).
	const running = liveRunNear(ts, cycles.filter((c) => c.running && !c.in_flight));
	if (running) return { kind: "run", ts: running };
	if (nowSec - p >= 0 && nowSec - p < PRESS_STARTING_S) return { kind: "starting" };
	return { kind: "lookup", ts };
}

/** The run's folder name (its ts) from a full run id: "scheduled:onboarding:solve_case:20261220T053022Z" →
 *  "20261220T053022Z". Null for anything else (an intent uuid, a command's "cmd:<key>"). */
export function runIdTs(runId: string | null | undefined): string | null {
	const m = /^scheduled:[^:]+:[^:]*:(\d{8}T\d{6}Z(?:-\d+)?)$/.exec((runId || "").trim());
	return m ? m[1] : null;
}

// ── live step progress (LumidOS run_progress.py → identity → /me/runs/measurements `steps`) ─────────

export type LiveStepStatus = "pending" | "running" | "done" | "failed" | "skipped" | "filtered" | "held" | "reused";
export interface LiveStep {
	id: string;
	status: LiveStepStatus;
	started_at?: number;
	ended_at?: number;
	duration_s?: number;
	attempts?: number;
	kind?: string;
	service?: string;
	measured_on?: string;
	reason?: string;
	said?: string;
	metrics?: Record<string, number>;
	/** How far the RUNNING step is (LumidOS step_progress, the fleet/measurement waits, a nested workflow's steps). */
	progress?: StepProgress;
}

export interface StepProgress {
	done?: number;
	total?: number;
	/** "steps" means a nested workflow's own steps: "Step done+1 of total". */
	unit?: string;
	text?: string;
	/** When it was said (unix seconds). */
	at?: number;
}

const fmtN = (v: number) => (Number.isInteger(v) ? String(v) : String(+v.toFixed(2)));

/** The GPU an open measurement of this run is placed on, as a person says it ("RTX 5080", "2× H200"); "" when none is. */
export function liveGpuOf(items: RunMeasurement[] | null | undefined): string {
	const placed = [...(items || []).filter((m) => !m.settled_at)].reverse().find((m) => m.placement?.gpu);
	const p = placed?.placement;
	return p?.gpu ? `${(p.gpus ?? 0) > 1 ? `${p.gpus}× ` : ""}${p.gpu}` : "";
}

/** LumidOS words a request "Asked <owner-id>/<app>.<service> to measure" (round 15: the owner's uuid showed on the
 *  panel). Said as what is happening: "Measuring on RTX 5080" when the GPU is known, else "Measuring with <service>"
 *  (its name from the reference's last part, "gpu_run" → "gpu run"); never an owner id, a uuid or a dotted id. Any
 *  other text is left alone. */
export function measuringWords(text: string, gpu = ""): string {
	const m = /^Asked\s+(\S+)\s+to measure$/i.exec(text.trim());
	if (!m) return text;
	if (gpu) return `Measuring on ${gpu}`;
	const tail = m[1].slice(m[1].lastIndexOf("/") + 1);
	const raw = tail.slice(tail.lastIndexOf(".") + 1);
	const name = raw.replace(/[_-]+/g, " ").trim();
	return name && !/^[0-9a-f-]{8,}$/i.test(raw) ? `Measuring with ${name}` : "Measuring";
}

/** A step's progress in words — "12 of 40 inputs · about 5 min left", "Step 2 of 5 · propose", "#2 in line for Fleet GPU". */
export function stepProgressWords(p: StepProgress | null | undefined, opts: { gpu?: string } = {}): string {
	if (!p) return "";
	const d = typeof p.done === "number" && Number.isFinite(p.done) ? p.done : null;
	const t = typeof p.total === "number" && Number.isFinite(p.total) && p.total > 0 ? p.total : null;
	const unit = typeof p.unit === "string" ? p.unit : "";
	let count = "";
	if (unit === "steps" && d != null && t != null) count = `Step ${Math.min(Math.floor(d) + 1, Math.floor(t))} of ${Math.floor(t)}`;
	else if (d != null && t != null) count = `${fmtN(d)} of ${fmtN(t)}${unit ? ` ${unit}` : ""}`;
	else if (d != null) count = `${fmtN(d)}${unit ? ` ${unit}` : ""}`;
	const text = typeof p.text === "string" ? measuringWords(p.text.trim(), opts.gpu) : "";
	return [count, text].filter(Boolean).join(" · ");
}

/** done / total, 0–1; null when the step gave no total (a bar would mean nothing). */
export function stepProgressFraction(p: StepProgress | null | undefined): number | null {
	if (!p || typeof p.done !== "number" || typeof p.total !== "number" || !(p.total > 0)) return null;
	if (!Number.isFinite(p.done)) return null;
	return Math.max(0, Math.min(1, p.done / p.total));
}

/** Seconds since the running step last said how far it is (null when it never did). */
export function stepProgressAge(p: StepProgress | null | undefined, now = Date.now() / 1000): number | null {
	return p && typeof p.at === "number" && Number.isFinite(p.at) ? Math.max(0, now - p.at) : null;
}

const STEP_WORDS: Record<LiveStepStatus, string> = {
	pending: "Not started", running: "Running", done: "Done", failed: "Failed", skipped: "Skipped",
	filtered: "Stopped by its gate", held: "Held", reused: "Reused an identical earlier result",
};
export const liveStepWord = (s: LiveStepStatus): string => STEP_WORDS[s] ?? s;

/** How long a step ran, or has been running (seconds); null when it hasn't started. */
export function liveStepSeconds(s: LiveStep, now = Date.now() / 1000): number | null {
	if (s.status === "running") return s.started_at != null ? Math.max(0, now - s.started_at) : null;
	if (s.duration_s != null) return s.duration_s;
	if (s.started_at != null && s.ended_at != null) return Math.max(0, s.ended_at - s.started_at);
	return null;
}

/** A wait in words for a live line: "45 s", "7 min 30 s", "1 h 5 min". */
export function liveWaitWords(sec: number): string {
	const s = Math.max(0, Math.round(sec));
	if (s < 60) return `${s} s`;
	if (s < 3600) { const m = Math.floor(s / 60), r = s % 60; return r && m < 10 ? `${m} min ${r} s` : `${m} min`; }
	const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
	return m ? `${h} h ${m} min` : `${h} h`;
}

/** One line for where the run is: "Step 3 of 6 · gpu, running · 12 of 40 inputs" / "5 of 6 steps done" / "" without steps.
 *  With `now`, the running step says how long it has run, and a progress line older than a minute says when it was
 *  said: "Step 3 of 4 · act, running 7 min 30 s · asking lum.id for a GPU sandbox (said 7 min ago)" (2026-12-20,
 *  onboarding pass #7: the same words sat for 7.5 min with no time, so nobody could tell a wait from a hang). */
export function liveStepsLine(steps: LiveStep[] | null | undefined, opts: { finished?: boolean; gpu?: string; now?: number } = {}): string {
	if (!steps?.length) return "";
	const n = steps.length;
	const i = steps.findIndex((s) => s.status === "running");
	if (i >= 0) {
		const st = steps[i];
		const how = stepProgressWords(st.progress, { gpu: opts.gpu });
		const ran = opts.now != null ? liveStepSeconds(st, opts.now) : null;
		const age = opts.now != null ? stepProgressAge(st.progress, opts.now) : null;
		const said = how && age != null && age >= 60 ? ` (said ${liveWaitWords(age)} ago)` : "";
		return `Step ${i + 1} of ${n} · ${st.id}, running${ran != null ? ` ${liveWaitWords(ran)}` : ""}${how ? ` · ${how}${said}` : ""}`;
	}
	const failed = steps.find((s) => s.status === "failed");
	if (failed) return `${failed.id} failed`;
	const done = steps.filter((s) => s.status === "done" || s.status === "reused" || s.status === "filtered").length;
	// Every step reports done while the run is still in flight (a GPU job it submitted runs on): not "All 4 steps
	// done" (R15 bug 6). Only a finished run says that.
	if (done === n) return opts.finished ? `All ${n} steps done` : `All ${n} steps reported done — the run is still finishing`;
	return `${done} of ${n} steps done`;
}

/** The steps as the run page reads them: unknown statuses dropped, at most 60. */
export function asLiveSteps(raw: unknown): LiveStep[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter((s): s is LiveStep => !!s && typeof s === "object" && typeof (s as LiveStep).id === "string"
		&& (s as LiveStep).status in STEP_WORDS).slice(0, 60);
}
