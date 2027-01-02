// The Research tab's top: one sentence on what changed, then three tiles —
// Best results · Needs you · This week. Pure functions only; the words live
// here, tested, never inline (round 9, 2026-11-27: "simple but informative,
// control and inspiring" — show progress, not inventory).

import { checksFailing } from "@/lib/last-result";
import { scheduleProblem } from "@/lib/schedule-problem";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import { rowVersionFailure } from "@/lib/version-failure";
import type { MeExperiment, MeRunRow, MeWorkflowRow } from "@/api/me";
import { bestOf, experimentStatus, humanId, versionLabel, type Tone, experimentLabel} from "@/lib/research-map";
import { fmtMetricValue, humanMetric, isCountKey, isFlagKey } from "@/lib/run-answer";

const WEEK_S = 7 * 86400;

/** A metric value with its unit, the way the run page writes it. */
export function metricText(name: string, v: number): string {
	const h = humanMetric(name);
	// fmtMetricValue writes the unit itself now; adding it again read
	// "75.31 J per request J per request" (2026-11-28).
	return fmtMetricValue(v, h.unit, name);
}

// ── yes/no metrics ────────────────────────────────────────────────────────
// "Util 0.85 wins with Meets constraints yes" (2026-11-28 audit): a 0/1 metric
// is a fact about the version, not a number, so it reads as words.

const YES_NO_NAME = /^(?:(?:calibrated|robust|simulated|measured)_)?(?:meets|passes|passed|is|has|ok)(?:_|$)/;

/** A metric that is a yes/no fact: a flag name (meets_*, passes_*, is_*, ok …),
 *  or — with no unit and not a count or a share — values that are only 0 and 1
 *  (at least two of them, so one lucky round number isn't taken for a flag). */
export function isYesNoMetric(name: string, values: number[] = []): boolean {
	const k = name.trim().replace(/\./g, "_");
	if (!k) return false;
	if (YES_NO_NAME.test(k) || isFlagKey(k)) return true;
	if (humanMetric(k).unit || /(^|_)(rate|ratio|share|accuracy|precision|recall|score)(_|$)/.test(k)) return false;
	if (isCountKey(k)) return false;
	return values.length >= 2 && values.every((v) => v === 0 || v === 1);
}

const NEGATE: Record<string, string> = { meets: "doesn't meet", passes: "doesn't pass", passed: "didn't pass", is: "isn't", has: "doesn't have" };

/** A yes/no metric in words. `tile` is the short form ("meets constraints" /
 *  "doesn't meet constraints"); `sentence` is the headline's ("meets every
 *  constraint"). A mean between 0 and 1 is a share of runs. */
export function yesNoWords(name: string, v: number): { tile: string; sentence: string } {
	const label = humanMetric(name).label.replace(/ \((?:estimated|average)\)$/, "");
	// Lower-case the first letter unless it starts an acronym ("GPU …").
	const phrase0 = /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
	// A flag name says itself ("meets constraints", "same GPU as simulated");
	// one found by its 0/1 values with no verb ("constraint check") reads as passed.
	const k = name.trim().replace(/\./g, "_");
	const phrase = YES_NO_NAME.test(k) || isFlagKey(k) ? phrase0 : `passes ${phrase0}`;
	const [v0, ...rest] = phrase.split(" ");
	const no = NEGATE[v0] ? [NEGATE[v0], ...rest].join(" ") : `not ${phrase}`;
	const every = (p: string) => p.replace(/^(meets|doesn't meet) constraints$/, "$1 every constraint");
	if (v === 1) return { tile: phrase, sentence: every(phrase) };
	if (v === 0) return { tile: no, sentence: every(no) };
	const share = `${phrase} in ${Math.round(v * 100)}% of runs`;
	return { tile: share, sentence: share };
}

export interface BestResult {
	/** Graph id to select ("exp:<id>"). */
	select: string;
	experiment: string;
	/** The leading version's id (the experiment detail read doesn't carry it). */
	version: string;
	leader: string;
	metric: string;
	value: number;
	/** The number with its unit — or, for a yes/no metric, the words
	 *  ("meets constraints"), never "yes". */
	valueText: string;
	/** Set for a yes/no metric: the headline's phrase ("meets every constraint"). */
	yesNo?: string;
	/** "winning" (criteria met) · "leads" · "can't tell apart yet". */
	standing: "winning" | "leads" | "can't tell apart yet" | "didn't pass a step";
	/** The step that stopped the top number (with "didn't pass a step"). */
	stoppedAt?: string;
	n: number;
	higherIsBetter: boolean;
	updatedAt?: string;
}

/** An experiment's leader and its number — only where a ranking is honest
 *  (results exist, the versions were measured alike). */
export function bestResult(e: MeExperiment): BestResult | null {
	const best = bestOf(e);
	if (!best || !e.n_results || e.comparable === false || e.state_stale) return null;
	const v = e.variants?.[best];
	const metric = e.metric?.name || e.metric_name || "";
	if (!v || !metric || !Number.isFinite(v.mean)) return null;
	// A top number a gate stopped is not a lead: it says where it stopped and
	// sorts last (2026-11-28: "Strategy search (Lowvol top)" headed Best results
	// after every version failed Robustness).
	const failed = !!e.best_failed_gate;
	const standing = failed ? "didn't pass a step" : e.criteria_met ? "winning" : e.not_separable_from?.length ? "can't tell apart yet" : "leads";
	const means = Object.values(e.variants ?? {}).map((x) => x.mean).filter(Number.isFinite);
	const yn = isYesNoMetric(metric, means) ? yesNoWords(metric, v.mean) : null;
	return {
		// The version's own title, as the panel names it (versionLabel, one label everywhere).
		select: `exp:${e.id}`, experiment: experimentLabel(e), version: best, leader: versionLabel(e, best), metric: humanMetric(metric).label,
		value: v.mean, valueText: yn ? yn.tile : metricText(metric, v.mean), standing, n: e.n_results,
		...(yn ? { yesNo: yn.sentence } : {}),
		higherIsBetter: e.higher_is_better ?? e.metric?.higher_is_better ?? true, updatedAt: e.updated_at,
		...(failed && e.best_stopped_at ? { stoppedAt: humanId(e.best_stopped_at) } : {}),
	};
}

/** A best result as one phrase after its leader: "Sharpe 1.42", or for a
 *  yes/no metric just the words ("meets constraints"). */
export function bestResultValue(b: Pick<BestResult, "metric" | "valueText" | "yesNo">): string {
	return b.yesNo ? b.valueText : `${b.metric} ${b.valueText}`;
}

/** The Best results tile's two lines under the leader: the metric's name (left
 *  out for a yes/no metric — the words already say it) and the value, per step
 *  when the run page's per-step words are known. */
export function bestTileLines(b: Pick<BestResult, "metric" | "valueText" | "yesNo">, stepWords?: string | null): { metric?: string; value: string } {
	if (b.yesNo) return { value: b.valueText };
	return { metric: b.metric, value: stepWords || b.valueText };
}

/** The experiments worth showing first: settled winners, then leaders with
 *  the most results; newest first among equals. */
export function bestResults(exps: MeExperiment[]): BestResult[] {
	const rank = (b: BestResult) => (b.standing === "winning" ? 0 : b.standing === "leads" ? 1 : b.standing === "can't tell apart yet" ? 2 : 3);
	return exps.map(bestResult).filter((b): b is BestResult => !!b)
		.sort((a, b) => rank(a) - rank(b) || b.n - a.n || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

export interface FailingWorkflow { id: string; label: string; select: string;
	/** Why its latest run failed, in words (plainCause of the run feed's reason) — with the step, for a chain. */
	cause?: string;
	/** It doesn't run at all (lib/schedule-problem), rather than running and failing. */
	off?: true }

/** Workflows whose latest run failed, or found something failing (and aren't running again right now). */
export function failingWorkflows(rows: Map<string, MeWorkflowRow>, label: (id: string) => string,
	/** workflow id → why its latest run failed (groupActivity's failing.cause). */
	causes?: Map<string, string>): FailingWorkflow[] {
	return [...rows.entries()].filter(([, r]) => !r.running && (!!scheduleProblem(r) || !!checksFailing(r) || (r.last_run_ok === false && !rowVersionFailure(r))))
		.map(([id, r]) => {
			const off = scheduleProblem(r);
			const cause = off?.cause ?? checksFailing(r)?.text ?? causes?.get(id);
			return { id, label: label(id), select: `wf:${id}`, ...(off ? { off: true as const } : {}), ...(cause && cause !== "No reason recorded" ? { cause } : {}) };
		});
}

/** "3 ideas to try", or "3 findings" in an app with its own word for them. */
export function ideasWords(k: number, L: AppWords = NORMAL_WORDS): string {
	return L.has("suggested") ? L.n(k, "suggested") : `${L.n(k, "suggested")} to try`;
}

export interface Headline { text: string; tone: Tone; select?: string }

/** One sentence on what matters most right now, in this order: a new best
 *  this week · ideas waiting · results coming in. A failure is NOT repeated
 *  here (2026-12-06, operator: "the top error message bar is not needed"): it
 *  already shows where it is acted on — the Needs you tile, the tree, the rail. */
export function researchHeadline(input: {
	exps: MeExperiment[]; ideas: number;
	/** The first idea's graph id, so the sentence can open it. */
	firstIdea?: string;
	/** experiment id → the leader last seen by this viewer (to say "new"). */
	seen?: Record<string, string>; now?: number;
}, L: AppWords = NORMAL_WORDS): Headline | null {
	const now = input.now ?? Date.now() / 1000;
	const ideas = input.ideas ? ideasWords(input.ideas, L) : "";
	const tail = (s: string) => (ideas && s ? `${s} · ${ideas}` : s || ideas);
	const fresh = bestResults(input.exps).find((b) => {
		const at = b.updatedAt ? Date.parse(b.updatedAt) / 1000 : NaN;
		const recent = Number.isFinite(at) && now - at < WEEK_S;
		const id = b.select.slice(4);
		const changed = input.seen ? input.seen[id] !== undefined && input.seen[id] !== b.leader : false;
		return b.standing !== "can't tell apart yet" && b.standing !== "didn't pass a step" && (changed || (recent && b.standing === "winning"));
	});
	if (fresh) {
		const verb = fresh.standing === "winning" ? "wins" : "now leads";
		return { tone: "ok", select: fresh.select, text: tail(`New best on ${fresh.experiment}: ${fresh.leader} ${verb}${fresh.yesNo ? `: ${fresh.yesNo}` : ` with ${fresh.metric} ${fresh.valueText}`}`) };
	}
	if (ideas) return { tone: "attention", select: input.firstIdea, text: `${ideas[0].toUpperCase()}${ideas.slice(1)} — open one to decide` };
	for (const e of input.exps) {
		const st = experimentStatus(e, L);
		if (st.text.startsWith("Collecting results")) return { tone: "running", select: `exp:${e.id}`, text: `${experimentLabel(e)}: ${st.text[0].toLowerCase()}${st.text.slice(1)}` };
	}
	return null;
}

export interface WeekSummary {
	runs: number; failed: number; running: number;
	/** Newest last, at most 20 — "a dot is a run". */
	dots: Array<{ id: string; state: "done" | "failed" | "running" | "skipped"; loop: string; at: number }>;
	/** The newest failed run of the week, to open from "N failed". */
	lastFailed: string | null;
	/** The newest run of the week, to open from "N runs". */
	lastRun: string | null;
	spendCents: number;
}

/** The app's last seven days of runs, and its spend this month. */
/** A dot's brightness, 0 (light) … 4 (strong), in its status's own tone. Random per run but seeded by the run's id, so
 *  a dot keeps its shade across re-renders and polls (2026-12-13, operator: "this week dot color too uniform — just
 *  put each dot a random brightness in the same tone"; an oldest → newest ramp before that read as one colour). */
export function weekDotShade(id: string): 0 | 1 | 2 | 3 | 4 {
	let h = 0x811c9dc5; // FNV-1a
	for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
	return ((h >>> 0) % 5) as 0 | 1 | 2 | 3 | 4;
}

export function weekSummary(app: string, runs: MeRunRow[] | null, rows: Map<string, MeWorkflowRow>, now = Date.now() / 1000): WeekSummary {
	const mine = (runs || []).filter((r) => (r.app === app || r.workflow_slug.startsWith(`${app}:`)) && now - r.started_at < WEEK_S)
		.sort((a, b) => a.started_at - b.started_at);
	const state = (r: MeRunRow) => (r.state === "running" || r.state === "queued" ? "running" : r.state === "failed" ? "failed" : r.state === "succeeded" ? "done" : "skipped") as WeekSummary["dots"][number]["state"];
	return {
		runs: mine.length,
		failed: mine.filter((r) => r.state === "failed").length,
		running: mine.filter((r) => r.state === "running").length,
		dots: mine.slice(-20).map((r) => ({ id: r.run_id, state: state(r), loop: r.workflow_slug.startsWith(`${app}:`) ? r.workflow_slug.slice(app.length + 1) : r.workflow_slug, at: r.started_at })),
		lastFailed: [...mine].reverse().find((r) => r.state === "failed")?.run_id ?? null,
		lastRun: mine[mine.length - 1]?.run_id ?? null,
		spendCents: [...rows.values()].reduce((s, r) => s + (r.cost_cents_mtd || 0), 0),
	};
}

/** "$4.10" (cents in, plain dollars out). */
export function dollars(cents: number): string {
	return `$${(cents / 100).toFixed(cents >= 100000 ? 0 : 2)}`;
}

/** The best value so far, run by run (what the Best results line draws):
 *  climbs (or falls, for lower-is-better) and never goes back. */
export function bestSoFar(values: number[], higherIsBetter: boolean): number[] {
	const out: number[] = [];
	for (const v of values) {
		if (!Number.isFinite(v)) continue;
		const prev = out.length ? out[out.length - 1] : v;
		out.push(higherIsBetter ? Math.max(prev, v) : Math.min(prev, v));
	}
	return out;
}

/**
 * The phone's one line in place of the three tiles (below 640 px):
 * "112 GPU-min left · 2 need you · 1 failing". The budget part only when the
 * app has a budget; "Nothing needs you" when nothing does.
 */
export function phoneSummary(input: { left?: string | null; needs: number; failing: number }): string {
	const parts: string[] = [];
	if (input.left) parts.push(input.left);
	if (input.needs > 0) parts.push(`${input.needs} ${input.needs === 1 ? "needs" : "need"} you`);
	if (input.failing > 0) parts.push(`${input.failing} failing`);
	if (!input.needs && !input.failing) parts.push("Nothing needs you");
	return parts.join(" · ");
}

// ── the app's goal ───────────────────────────────────────────────────────

/** Where the app stands against its goal: the best result on the goal's metric
 *  across every experiment that measures it (the direction from the goal, else
 *  the experiment's own), and how far that is from the target. Null until the
 *  goal names a metric and some version has a result on it. */
export interface GoalStanding {
	value: number;
	valueText: string;
	/** "Serve 9.2 · 1.7B concurrency 32" — where the best result came from. */
	from: string;
	/** The version alone ("1.7B concurrency 32"). */
	version: string;
	select: string;
	/** Versions with a result on the goal's metric, across experiments. */
	tried: number;
	/** 0..1 toward the target (null without a target); 1 = reached. */
	progress: number | null;
	reached: boolean | null;
}

/** Why a goal has no standing, in words: "no goodput yet" only when nothing has run; when versions HAVE results but none
 *  carries the goal's metric (or they are all over a limit), "none of its results report goodput" — never the raw key
 *  ("goodput_tok_s"), and never "yet" over finished runs (round 15: "no goodput_tok_s yet" beside 136 results). */
export function goalMissingWords(goal: { metric?: string } | null | undefined, exps: MeExperiment[]): string {
	if (!goal?.metric) return "";
	const label = humanMetric(goal.metric).label.toLowerCase();
	const ran = exps.some((e) => Object.values(e.variants ?? {}).some((agg) => !!agg && !!agg.n));
	return ran ? `none of its results report ${label}` : `no ${label} yet`;
}

export function goalStanding(goal: { metric?: string; better?: "higher" | "lower"; target?: number } | null | undefined, exps: MeExperiment[]): GoalStanding | null {
	if (!goal?.metric) return null;
	let best: { v: number; e: MeExperiment; vid: string } | null = null;
	let tried = 0;
	for (const e of exps) {
		const m = e.metric?.name || e.metric_name;
		if (m !== goal.metric) continue;
		const higher = goal.better ? goal.better === "higher" : (e.metric?.higher_is_better ?? e.higher_is_better ?? true);
		// A version over the goal's limits is tried but never the best (the evidence's ranking, `e.ranked.over`, says which);
		// among equal numbers the experiment's own ranked pick (its tie-break) stands, as on the panel.
		const over = new Set(e.ranked?.over ?? []);
		const pick = bestOf(e);
		for (const [vid, agg] of Object.entries(e.variants ?? {})) {
			if (!agg || !agg.n || !Number.isFinite(agg.mean)) continue;
			tried++;
			if (over.has(vid)) continue;
			const better = !best || (higher ? agg.mean > best.v : agg.mean < best.v) || (agg.mean === best.v && vid === pick);
			if (better) best = { v: agg.mean, e, vid };
		}
	}
	if (!best) return null;
	const { unit } = humanMetric(goal.metric);
	const higher = goal.better ? goal.better === "higher" : true;
	const t = goal.target;
	const reached = t == null ? null : higher ? best.v >= t : best.v <= t;
	const progress = t == null || !Number.isFinite(t) || t === 0 ? null
		: Math.max(0, Math.min(1, higher ? best.v / t : t / Math.max(1e-9, best.v)));
	return {
		value: best.v,
		valueText: fmtMetricValue(best.v, unit, goal.metric),
		from: `${experimentLabel(best.e)} · ${versionLabel(best.e, best.vid)}`,
		version: versionLabel(best.e, best.vid),
		select: `exp:${best.e.id}`,
		tried,
		progress,
		reached,
	};
}

/** The goal's terms in one line: "Goodput, higher is better · TTFT p99 ≤ 2,000 ms · aiming for 25 tok/s". */
export function goalTermsWords(goal: { metric?: string; better?: "higher" | "lower"; limits?: Array<{ metric: string; op: string; value: number }>; target?: number }): string {
	const parts: string[] = [];
	if (goal.metric) {
		const { label, unit } = humanMetric(goal.metric);
		parts.push(`${label}${goal.better ? `, ${goal.better} is better` : ""}`);
		if (goal.target != null) parts.push(`aiming for ${fmtMetricValue(goal.target, unit, goal.metric)}`);
	}
	for (const l of goal.limits ?? []) {
		const { label, unit } = humanMetric(l.metric);
		parts.push(`${label} ${l.op === "<=" ? "≤" : l.op === ">=" ? "≥" : l.op} ${fmtMetricValue(l.value, unit, l.metric)}`);
	}
	return parts.join(" · ");
}


/** A workflow node's tag on the map: its goal and its best result, a short line each (2026-12-11, operator:
 *  "Goals and Best results no need to put on right top panel — for each workflow show that in the graph node tag").
 *  goal: the target ("Goal: Goodput ≥ 25 tok/s"), else its first limit ("Goal: TTFT p99 ≤ 700 ms", "+1 more"),
 *  else the direction ("Goal: highest Goodput"), else its statement. best: the best on the goal's metric across the
 *  workflow's experiments ("Best 669.7 ms · max concurrency 16", "· reached" at the target), else the workflow's top
 *  experiment leader ("Best Sharpe 1.42 · lowvol"). Either is left out when there's nothing to say. */
export function workflowTagLines(
	goal: { statement?: string; metric?: string; better?: "higher" | "lower"; limits?: Array<{ metric: string; op: string; value: number }>; target?: number } | null | undefined,
	exps: MeExperiment[],
): { goal?: string; best?: string; reached?: boolean } {
	const out: { goal?: string; best?: string; reached?: boolean } = {};
	const op = (o: string) => (o === "<=" ? "≤" : o === ">=" ? "≥" : o);
	if (goal) {
		const lim = goal.limits ?? [];
		if (goal.metric && goal.target != null && Number.isFinite(goal.target)) {
			const { label, unit } = humanMetric(goal.metric);
			out.goal = `Goal: ${label} ${goal.better === "lower" ? "≤" : "≥"} ${fmtMetricValue(goal.target, unit, goal.metric)}`;
		} else if (lim.length) {
			const { label, unit } = humanMetric(lim[0].metric);
			out.goal = `Goal: ${label} ${op(lim[0].op)} ${fmtMetricValue(lim[0].value, unit, lim[0].metric)}${lim.length > 1 ? ` +${lim.length - 1} more` : ""}`;
		} else if (goal.metric) {
			out.goal = `Goal: ${goal.better === "lower" ? "lowest" : "highest"} ${humanMetric(goal.metric).label}`;
		} else if (goal.statement?.trim()) {
			const t = goal.statement.trim();
			out.goal = `Goal: ${t.length > 48 ? `${t.slice(0, 47)}…` : t}`;
		}
	}
	const st = goalStanding(goal, exps);
	if (st) {
		out.best = `Best ${st.valueText} · ${st.version}${st.reached ? " · reached" : ""}`;
		if (st.reached != null) out.reached = st.reached;
	} else {
		const b = bestResults(exps)[0];
		if (b) out.best = `Best ${bestResultValue(b)} · ${b.leader}`;
	}
	return out;
}


/** The ONE line at the top of the chat rail (2026-12-16, operator, tester item 4: "Goal · Best" visible without
 *  closing the rail; "do B"): the first workflow (in the app's order) that has a goal, else the first with a best, said
 *  as its node tag says it ("Goal: TTFT p99 ≤ 700 ms · Best 669.7 ms · max concurrency 16"). `others` lists the rest,
 *  one line each, for the tooltip. null when no workflow has a goal or a best, so the row is not drawn. */
export function railGoalBest(
	workflows: ReadonlyArray<{ id: string; title?: string; goal?: Parameters<typeof workflowTagLines>[0] }>,
	exps: MeExperiment[],
): { select: string; text: string; reached: boolean; others: string[] } | null {
	const rows = workflows.map((w) => {
		const t = workflowTagLines(w.goal, exps.filter((e) => (e.loops ?? []).includes(w.id)));
		return { w, t, text: [t.goal, t.best].filter(Boolean).join(" · ") };
	}).filter((r) => r.text);
	if (!rows.length) return null;
	const first = rows.find((r) => r.t.goal) ?? rows[0];
	const others = rows.filter((r) => r !== first).map((r) => `${r.w.title || r.w.id}: ${r.text}`);
	return { select: `wf:${first.w.id}`, text: first.text, reached: !!first.t.reached, others };
}
