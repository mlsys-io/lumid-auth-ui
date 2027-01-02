// The app's Research map, as data: what the app is exploring (experiments),
// which versions each one tries, and what it suggests trying next.
//
// Pure functions over /me/apps/:app/experiments and the app's proposals,
// checked against lum.id on 2026-11-24. Every status is a sentence a reader
// understands without knowing the engine: "Can't compare yet — the versions
// were measured 18 different ways", not "comparable: false, instruments: 18".
// No created_at / forked_from is served yet, so the tree is app → experiments
// → versions, with suggestions as dashed branches off the app.

import { checksFailing } from "@/lib/last-result";
import { scheduleProblem } from "@/lib/schedule-problem";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import { rowVersionFailure } from "@/lib/version-failure";
import type { MeExperiment, MeWorkflowRow } from "@/api/me";
import { fmtAgo, plainCause } from "@/lib/activity";
import { humanMetric, fmtMetricValue } from "@/lib/run-answer";
import { gridPairs, gridValues, inSentenceName } from "@/lib/setup-grid";

export type Tone = "ok" | "running" | "failing" | "attention" | "idle";

/** "kol_alpha" → "KOL alpha", "musk_llm_scored" → "Musk LLM scored". */
/** A metric label inside a sentence: "Goodput" → "goodput", but an acronym
 *  keeps its capitals ("OOS sharpe", not "oos sharpe" — 2026-11-28 re-audit). */
export function inSentence(label: string): string {
	const first = label.split(" ")[0];
	return /^[A-Z0-9]{2,}$/.test(first) || /[A-Z].*[A-Z]/.test(first) ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

export function humanId(id: string): string {
	// A decimal written in an id reads as one: "0_<digits>" (util_0_95 → 0.95,
	// v_0_5) or "<digit>_<digits><size>" (llm_1_7b → 1.7b) — not "LLM 1 7b"
	// (MLSys Research, 2026-11-28). Anything else stays apart: mom_6_1 is
	// 6-1 momentum and run_2026_11_28 a date.
	// humanMetric reads "." as a path separator, so the point travels as a
	// private-use placeholder and is restored after.
	const P = "\uE000";
	const decimals = id
		.replace(/(^|_)0_(\d+)(?![0-9])/g, `$10${P}$2`)
		.replace(/(^|_)(\d)_(\d+[kmbt])(?![a-z0-9])/gi, `$1$2${P}$3`);
	// A model size reads in capitals: "LLM 0.6B", "Qwen3 8B", not "0.6b".
	// A word said twice in a row is said once ("gpu_gpu_serving" → "GPU serving").
	return humanMetric(decimals).label.split(P).join(".").replace(/\b(\d+(?:\.\d+)?)b\b/g, "$1B").replace(/\b([A-Za-z]+)( \1\b)+/gi, "$1");
}

/** An idea's cost line. An idea that names no versions can't run yet, so its
 *  planner's estimate is what it would cost once it has them — not a promise
 *  (round 11: four ideas said "about 40 runs" with no versions at all). */
export function ideaCostWords(estRuns: number | undefined, nVersions: number, of = "", L: AppWords = NORMAL_WORDS): string {
	const runs = estRuns ? `about ${estRuns} ${L.many("run")}${of ? ` of ${of}` : ""}` : "not estimated";
	if (nVersions > 0) return runs;
	return estRuns ? `${runs}, once it has ${L.many("version")} — it names none yet` : `not estimated — it names no ${L.many("version")} yet`;
}

export interface Proposal {
	id: string;
	/** What it is called, when its writer named it. For a finding of a check: what should be true. */
	title?: string;
	hypothesis?: string;
	kind?: string;
	dispatch_loop?: string;
	dispatch?: { loop?: string };
	est_runs?: number;
	success_criteria?: string;
	min_samples?: number;
	metric?: { name: string; higher_is_better?: boolean };
	metric_name?: string;
	dataset_id?: string;
	baseline?: unknown;
	arms?: Array<Record<string, unknown>>;
	compare_within?: string[];
	/** The planners' pre-flight check: would it actually record results?
	 *  will_collect | will_be_invisible | unchecked (with the reason). */
	verdict?: string;
	verdict_reason?: string;
	/** Which planner proposed it (advocate / adversary / economist). */
	seat?: string;
	/** The shared instrument that will measure it (identity /me/measure), e.g.
	 *  mlsys-simulator — normally its workflow's feedback `service`. */
	instrument?: string;
}

/** What a finding is measured on: its own check. Lumid refuses an experiment that names neither data nor cases. */
export function proposalCases(p: Pick<Proposal, "id" | "seat" | "dataset_id">): string[] | undefined {
	return p.seat === "triage" && !p.dataset_id ? [p.id] : undefined;
}

/** A suggestion by name: its own title, else its id in words. A finding made by a failed check (the Workspace app's triage:
 *  metric `fail_<check>`) is titled with what should be true, "The last run succeeds", so it is said that it isn't. */
export function proposalLabel(p: Pick<Proposal, "id" | "title" | "seat" | "metric_name">): string {
	const title = typeof p.title === "string" ? p.title.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ").trim().replace(/\.$/, "") : "";
	if (!title) return humanId(p.id);
	return p.seat === "triage" && p.metric_name?.startsWith("fail_") ? `Fails: ${title}` : title;
}

/** The pre-flight check, in words: would this suggestion record results if
 *  run? (quant-research's planners check the metric, criteria and instrument
 *  against the app's own commands before suggesting.) null = no check made. */
export function proposalCheck(p: Proposal): { tone: Tone; text: string; why?: string } | null {
	const v = (p.verdict || "").toLowerCase();
	if (!v) return null;
	if (v === "will_collect") return { tone: "ok", text: "Checked — nothing would stop it recording results." };
	if (v === "will_be_invisible") return { tone: "failing", text: `It would run but record nothing${p.verdict_reason ? `: ${p.verdict_reason}` : "."}`, why: p.verdict_reason };
	return { tone: "idle", text: "Not checked yet whether it would record results.", why: p.verdict_reason };
}

// ── an experiment, in words ─────────────────────────────────────────────

const baselineArm = (e: MeExperiment): string | undefined => {
	const b = e.baseline as { arm?: string } | string | undefined;
	return typeof b === "string" ? b : b?.arm;
};

/** "screen failed its last 5 run(s): HTTP 401…" (identity markStarved) →
 *  "Stuck — Screen failed its last 5 runs: Not signed in (HTTP 401)". Was the
 *  same sentence for every cause ("the workflow that runs it is failing"),
 *  which hid WHICH workflow and WHY (2026-11-28, MBB student round). */
export function stuckWords(reason: string, L: AppWords = NORMAL_WORDS): string {
	const m = /^\s*(\S+) failed its last (\d+) run\(s\)(?::\s*([\s\S]*))?$/.exec(reason);
	if (!m) return `Stuck — the ${L.one("workflow")} that runs it is failing`;
	const n = Number(m[2]);
	const runs = n === 1 ? `its last ${L.one("run")}` : `its last ${n} ${L.many("run")}`;
	const why = m[3] && m[3].trim() ? `: ${plainCause(m[3])}` : "";
	return `Stuck — ${humanId(m[1])} failed ${runs}${why}`;
}

/** The best version of an experiment by the ONE rule (R15 bug 7): the evidence's
 *  answer when it is laid over (`ranked`, lib/rankings: over-limit never best, a
 *  tie is no best), else the server's `best_variant`. */
export function bestOf(e: Pick<MeExperiment, "best_variant" | "ranked">): string | null {
	if (e.ranked) return e.ranked.tied.length > 1 ? null : e.ranked.best;
	return e.best_variant ?? null;
}

/** Versions the evidence ties for best (two or more), else []. */
export function tiedOf(e: Pick<MeExperiment, "ranked">): string[] {
	return e.ranked && e.ranked.tied.length > 1 ? e.ranked.tied : [];
}

/** The declared version with the best mean (higher or lower is better, as the metric says); null with fewer than two
 *  versions counted, or a tie at the top. */
export function topByMean(e: MeExperiment): string | null {
	const declared = new Set((e.arms || []).map((a) => String(a.id)));
	const vs = Object.entries(e.variants || {}).filter(([k, v]) => v && v.n > 0 && Number.isFinite(v.mean) && (!declared.size || declared.has(k)));
	if (vs.length < 2) return null;
	const hib = !(e.higher_is_better === false || e.metric?.higher_is_better === false);
	vs.sort((a, b) => (hib ? b[1].mean - a[1].mean : a[1].mean - b[1].mean));
	return vs[0][1].mean === vs[1][1].mean ? null : vs[0][0];
}

/** Versions sharing the top mean (two or more = a tie), from the state's means. */
export function tiedAtTop(e: MeExperiment): string[] {
	const vs = Object.entries(e.variants || {}).filter(([, v]) => v && v.n > 0 && Number.isFinite(v.mean));
	if (vs.length < 2) return [];
	const hib = e.metric?.higher_is_better !== false;
	const best = (hib ? Math.max : Math.min)(...vs.map(([, v]) => v.mean));
	const eps = 1e-9 * Math.max(1, Math.abs(best));
	const top = vs.filter(([, v]) => Math.abs(v.mean - best) <= eps).map(([k]) => k);
	return top.length >= 2 ? top : [];
}

/** A gated round is over when every version has run and a gate stopped each
 *  one. The procedure then is new versions, not the same ones again: a re-run
 *  of a stopped version is another trial against the same data (it inflates
 *  the multiple-testing count), and "Run each version once more" sat as the
 *  main button under "This round is over… add new versions" (2026-11-28). */
export function roundOver(e: MeExperiment): boolean {
	const g = e.gate_progress || {};
	const all = [...new Set([...(e.arms || []).map((a) => String(a.id)), ...Object.keys(g)])];
	return all.length > 0 && all.every((k) => g[k] && !g[k].passed);
}

/** Where a gated experiment's versions stand: passed every step / stopped / held. */
function gateTally(e: MeExperiment) {
	const g = e.gate_progress || {};
	const ids = Object.keys(g);
	const stopped = ids.filter((k) => !g[k].passed);
	const ok = ids.filter((k) => g[k].passed);
	const furthest = stopped.reduce<{ k: string; i: number } | null>((m, k) => (!m || g[k].index > m.i ? { k, i: g[k].index } : m), null);
	return { ids, stopped, ok, furthestStop: furthest ? g[furthest.k].reached : "" };
}

/** Put to sleep: its notes and branch are kept, and it can be woken. */
export const isArchived = (e: Pick<MeExperiment, "status">): boolean => e.status === "archived";

export function experimentStatus(e: MeExperiment, L: AppWords = NORMAL_WORDS): { tone: Tone; text: string } {
	if (e.status && /concluded|done|archived|closed/i.test(e.status)) {
		if (e.work_status && isArchived(e)) return { tone: "idle", text: "Archived" };
		const won = bestOf(e);
		if (e.work_status && !won) return { tone: "idle", text: "Done" };
		return won && e.criteria_met
			? { tone: "ok", text: `Done — ${versionLabel(e, won)} won` }
			: { tone: "idle", text: "Done — no clear winner" };
	}
	// A gated chain where the best number comes from a step its version failed:
	// nothing "leads" (2026-11-28 audit: "Quality roe lowlev leads" with every
	// version stopped at Robustness).
	if (e.best_failed_gate) {
		const t = gateTally(e);
		const where = humanId(e.best_stopped_at || t.furthestStop);
		// Another version may have passed where the top number failed: say so
		// rather than "no version passed" (2026-11-28 self-review).
		const g = e.gate_progress || {};
		const at = e.best_stopped_at || "";
		const atIdx = at && e.best_variant && g[e.best_variant] ? g[e.best_variant].index : -1;
		const passedThere = Object.values(g).filter((p) => p.passed && atIdx >= 0 && p.index >= atIdx).length;
		return passedThere
			? { tone: "running", text: `The top result didn't pass ${where} — ${passedThere} other ${L.of(passedThere, "version")} did` }
			: { tone: "attention", text: `No ${L.one("version")} passed every step — the furthest stopped at ${where}` };
	}
	if (!e.n_results && e.gate_progress && Object.keys(e.gate_progress).length) {
		const t = gateTally(e);
		if (t.ids.length && !t.ok.length) {
			return { tone: "attention", text: `No ${L.one("version")} passed every step — all ${t.ids.length} stopped (the furthest at ${humanId(t.furthestStop)})` };
		}
	}
	// Only where it would otherwise say "X leads": the server ranked one of a
	// tie first (MLSys: C16 "leads" at 22.4 = 22.4 tok/s).
	const tie = tiedAtTop(e);
	if (!e.ranked && tie.length >= 2 && !e.criteria_met && !!e.best_variant && tie.includes(e.best_variant)) {
		return { tone: "running", text: `Tied — ${tie.length} ${L.many("version")} score the same so far` };
	}
	// The evidence's own tie (lib/rankings): the same words on every surface.
	if (tiedOf(e).length && !e.not_separable_from?.length) return { tone: "running", text: `Tied — ${tiedOf(e).length} ${L.many("version")} score the same so far` };
	if (!e.n_results) {
		if (e.work_status) return e.work_status;
		if (e.unfed) return { tone: "attention", text: `Can't start — no ${L.one("workflow")} runs it` };
		// Rows exist, none with the experiment's own metric yet: a chained
		// experiment whose versions so far stopped at, or wait for, the step
		// that scores it. Was "Not started yet — none of its versions has run"
		// over a grid of 16 results (2026-11-28, Quant Research round 5).
		const rows = e.n_rows_total ?? 0;
		if (rows > 0) {
			const m = e.metric?.name || e.metric_name;
			const what = m ? `${inSentence(humanMetric(m).label)}` : `the ${L.one("experiment")}'s own number`;
			return { tone: "running", text: `Under way — ${rows} result${rows === 1 ? "" : "s"} so far, none with ${what} yet` };
		}
		// `starved` covers three cases (identity markStarved/markUndispatched):
		// its workflow never ran, it waits to be dispatched, or the workflow
		// failed its recent runs. Only the last is "failing" — a brand-new
		// experiment read "Stuck" in red (2026-11-27, Quant Research 0.8.0).
		if (e.starved) {
			return /\bfailed\b/i.test(e.starved_reason || "")
				? { tone: "failing", text: stuckWords(e.starved_reason || "", L) }
				: { tone: "idle", text: `Not started yet — none of its ${L.many("version")} has run` };
		}
		// The workflow ran, but never AS one of these versions (runs started by
		// hand) — so the honest next step is to run the versions, not to debug.
		if (e.unrecorded && (e.arms?.length ?? 0) > 0 && !Object.keys(e.variants || {}).length) return { tone: "idle", text: `None of its ${L.many("version")} has run yet` };
		if (e.unrecorded) return { tone: "attention", text: `Its ${L.one("workflow")} runs but records no results` };
		return { tone: "idle", text: "Not started yet" };
	}
	if (e.comparable === false) {
		const k = e.instruments && e.instruments > 1 ? `${e.instruments} different setups` : "different setups";
		return { tone: "attention", text: `Can't compare yet — the ${L.many("version")} ran under ${k}` };
	}
	const bv = bestOf(e);
	// Counted from its runs (lib/experiment-verdict servedExperiment): no comparison was made, so neither "too close to
	// call" nor "collecting" — the top mean is ahead, and that is all that is known (the panel's verdict says the same).
	if (e.counted_from_runs && !bv) {
		const top = topByMean(e);
		if (top) return { tone: "running", text: `${versionLabel(e, top)} is ahead so far — not compared yet` };
	}
	if (e.ranked && !bv && !tiedOf(e).length && e.ranked.over.length) return { tone: "attention", text: `No ${L.one("version")} is within the limit yet` };
	if (bv && e.criteria_met) return { tone: "ok", text: `Winning: ${versionLabel(e, bv)}` };
	if (bv && e.not_separable_from?.length) return { tone: "running", text: `${versionLabel(e, bv)} leads, but can't be told apart yet` };
	if (bv) return { tone: "running", text: `${versionLabel(e, bv)} leads — not confirmed yet` };
	// Every version has the results it needs, yet nothing leads: the averages
	// are too close for the rule to call. (Was "Collecting results: 209 of 24".)
	const vs = Object.values(e.variants || {});
	const declared = Math.max(1, e.arms?.length || vs.length || 1);
	const min = e.min_samples || 0;
	if (min && vs.length >= declared && vs.every((v) => v.n >= min)) return { tone: "idle", text: "Enough results — too close to call so far" };
	const need = min * declared;
	return { tone: "running", text: need ? `Collecting results: ${Math.min(e.n_results, need)} of ${need}` : `Collecting results: ${e.n_results} so far` };
}

/**
 * What to do next with an experiment, as one sentence — the research procedure
 * made explicit for ANY app with a gated chain (steps in run order). The
 * buttons below it do the work; this says which one is the next move and why.
 *   passed every step → compare them, then take the best further
 *   passed a step, the next one held → run them through it
 *   untried versions → run them (the cheap steps first)
 *   all stopped → the round is over: add new versions (each is another try)
 */
export function nextStepWords(e: MeExperiment, steps: string[],
	/** Versions with a ledger row at any step (triedVersions). Without it a
	 *  version that ran but scored nothing read as "untried" while the Run
	 *  button beside it said "once more" (2026-11-28 re-audit). */
	tried: string[] = [],
	/** Versions whose latest run failed before recording anything (the runs feed). */
	failedRuns: string[] = [],
	/** The answer table itself offers "Compare" (the experiment panel): no sentence telling you to. */
	opts: { compareInline?: boolean; words?: AppWords } = {}): string {
	const L = opts.words ?? NORMAL_WORDS;
	const g = e.gate_progress || {};
	// A version saved a moment ago (lib/pending-versions) is not a next step yet: the panel says when it can run.
	const declared = (e.arms || []).map((a) => a.id).filter((id) => !(e.pending_arms || []).includes(String(id)));
	const all = [...new Set([...declared, ...Object.keys(g), ...Object.keys(e.variants || {})])];
	if (!steps.length || !all.length) return "";
	const last = steps[steps.length - 1];
	const plural = (n: number, kind = "") => `${n} ${kind}${L.of(n, "version")}`;
	const done = all.filter((k) => g[k]?.passed && g[k].reached === last);
	const held = all.filter((k) => g[k]?.passed && g[k].reached !== last);
	const unscored = all.filter((k) => !g[k] && !(e.variants?.[k]?.n));
	const untried = unscored.filter((k) => !tried.includes(k));
	const noScore = unscored.filter((k) => tried.includes(k));
	const stopped = all.filter((k) => g[k] && !g[k].passed);
	if (done.length) {
		// "Compare them" needs two (2026-12-09: one version passed, the other's
		// run was refused, and the panel said "1 version passed… compare them").
		// Any version that didn't get through and whose latest run failed — it may
		// have passed earlier steps (the refused run had passed Ask).
		const broke = all.filter((k) => !done.includes(k) && failedRuns.includes(k));
		const waiting = untried.filter((k) => !failedRuns.includes(k));
		const it = (n: number) => (n === 1 ? "it" : "them");
		if (broke.length) return `${plural(done.length)} passed every step; ${plural(broke.length)} failed to run — the table says why. Next: change or remove ${it(broke.length)}${done.length > 1 ? ", then compare the rest" : ""}.`;
		if (done.length === 1) return waiting.length
			? `${L.n(1, "version")} passed every step. Next: run the ${plural(waiting.length, "untried ")}, so there is something to compare it with.`
			: `${L.n(1, "version")} passed every step. Next: add ${L.many("version")} to compare it with, or take it further — a forward or real-world test.`;
		if (opts.compareInline) return "";
		return `${plural(done.length)} passed every step. Next: compare them, then take the best one further — a forward or real-world test.`;
	}
	if (held.length) {
		const at = g[held[0]].reached;
		const nxt = steps[steps.indexOf(at) + 1];
		return `Next: ${plural(held.length)} passed ${humanId(at)}${nxt ? ` — run ${held.length === 1 ? "it" : "them"} through ${humanId(nxt)}` : ""}.`;
	}
	if (untried.length) return `Next: run the ${plural(untried.length, "untried ")} — the cheap steps first.`;
	if (noScore.length) {
		const m = e.metric?.name || e.metric_name;
		const what = m ? inSentence(humanMetric(m).label) : "score";
		const one = noScore.length === 1;
		return `Next: ${plural(noScore.length)} ran but recorded no ${what} — open ${one ? "it" : "one"} to see why before running ${one ? "it" : "them"} again.`;
	}
	if (stopped.length) return `This round is over: none of the ${plural(stopped.length)} passed every step. Next: add new ${L.many("version")} — each one counts as another try.`;
	return "";
}

/** What a workflow's main button should do, and the words under it. A plain
 *  run of a workflow that feeds experiments carries no version, and the engine
 *  records no result for a run that doesn't say which version it measured — so
 *  "Run" was the one press whose result could never count, and Summary then
 *  said "Its latest run recorded no results" (2026-11-28 audit). */
export function workflowPress(exps: Array<Pick<MeExperiment, "id"> & { title?: string | null }>, L: AppWords = NORMAL_WORDS): {
	versions: boolean; label: string; plainLabel: string; plainTitle: string; found: string;
} {
	if (!exps.length) return { versions: false, label: "Run", plainLabel: "Run", plainTitle: `Starts one ${L.one("run")} now`, found: `Its latest ${L.one("run")} recorded no results.` };
	const names = exps.slice(0, 3).map(experimentLabel).join(", ") + (exps.length > 3 ? ` and ${exps.length - 3} more` : "");
	return {
		versions: true,
		label: "Run",
		plainLabel: "Run once",
		plainTitle: `One ${L.one("run")} now, as it is. It isn't counted in ${L.a("experiment")}.`,
		found: `Results land in ${`its ${L.of(exps.length, "experiment")}`} (${names}): ${L.a("run")} counts only as one of their ${L.many("version")}.`,
	};
}

/** The same status in a few words, for a label on the map (the full
 *  sentence is in the card and the panel): "Can't compare yet", "musk leads". */
export function shortStatus(e: MeExperiment, L: AppWords = NORMAL_WORDS): { tone: Tone; text: string } {
	const st = experimentStatus(e, L);
	const done = /^Done — (.+) won$/.exec(st.text);
	if (done) return { ...st, text: `${done[1]} won` };
	return { ...st, text: st.text.split(" — ")[0].split(", but")[0] };
}

/** The workflow an experiment's runs come from: its declared dispatch loop
 *  when that loop is attached, else the first attached loop. */
export function experimentLoop(e: MeExperiment): string {
	const hinted = e.dispatch?.loop;
	return (hinted && e.loops?.includes(hinted) ? hinted : e.loops?.[0]) || "";
}

/** Versions with a ledger row at any step (the detail's `results`). A version a
 *  gate stopped at its first step never records the experiment's metric, so
 *  `variants` alone called it untried and the panel kept offering to run it
 *  (Quant Research, 2026-11-28). */
export function triedVersions(rows: Array<{ variant_id?: string }> | null | undefined): string[] {
	const out = new Set<string>();
	for (const r of rows || []) if (r?.variant_id) out.add(String(r.variant_id));
	return [...out];
}

/** The versions a "Run" button should start: the untried ones, or — when
 *  every version has run — all of them once more. */
export function versionsToRun(e: MeExperiment, tried?: Iterable<string>): { ids: string[]; untried: boolean } {
	// A shared experiment is measured once, centrally, for every install
	// (sharedLine: "nothing you need to run") — offering "Run each version once
	// more" beside that sentence contradicted it (2026-11-28).
	if (e.shared) return { ids: [], untried: false };
	// A version saved a moment ago that the installed app doesn't have yet (lib/pending-versions) can't run yet.
	const waiting = new Set(e.pending_arms || []);
	const declared = (e.arms || []).map((a) => String(a.id)).filter((id) => !waiting.has(id));
	const ran = new Set(Object.keys(e.variants || {}).filter((k) => (e.variants?.[k]?.n ?? 0) > 0));
	for (const t of tried || []) ran.add(t);
	const untried = declared.filter((id) => !ran.has(id));
	return untried.length ? { ids: untried, untried: true } : { ids: declared, untried: false };
}

/** versionsToRun, less the versions already queued or running for this
 *  experiment (`going`, from the app's queue — evidence.runningVersions). After
 *  a reload the button forgot its batch and offered "Run the 3 untried versions"
 *  while all of them waited in line; a press then queued each a second time
 *  (2026-12-15). `going` says how many of the would-be runs are in flight. */
export function versionsToPress(e: MeExperiment, tried: Iterable<string> | undefined, going: ReadonlySet<string>): { ids: string[]; untried: boolean; going: number } {
	const base = versionsToRun(e, tried);
	const ids = base.ids.filter((id) => !going.has(id));
	return { ids, untried: base.untried, going: base.ids.length - ids.length };
}

/** One batch of runs the Run button queued, read back from the app's queue:
 *  each run's state, and the batch in words. Rows are matched by the intent
 *  ids the enqueue returned (a queue row's req_id is "<intent>:<n>"). */
export type BatchRunState = "waiting" | "running" | "done" | "failed" | "cancelled";
export interface BatchProgress {
	runs: Array<{ label: string; state: BatchRunState }>;
	waiting: number; running: number; done: number; failed: number; cancelled: number;
	finished: boolean; lastError: string | null; text: string;
}
/** How far a run has got: a state never goes back to an earlier rank (a row that drops out of the queue
 *  between polls read as "waiting" again and the count slid from 10 done back to 9). */
const RANK: Record<BatchRunState, number> = { waiting: 0, running: 1, done: 2, failed: 2, cancelled: 2 };
export function batchProgress(
	rows: Array<{ req_id: string; state: string; branch_label?: string | null; last_error?: string | null; experiment_id?: string | null; variant_id?: string | null; submitted_at?: number | string }>,
	intents: string[], labels: string[],
	/** How to find a run when the queue's own id (eq_…) isn't the intent id it
	 *  was asked under: by experiment, version and time sent (2026-11-27: the
	 *  batch never matched, so progress sat at "queued" until a reload).
	 *  `before` = the queue's req_ids already there when the batch was sent: those are earlier batches' rows and
	 *  never this one's (Run again right after a finish matched the LAST batch's finished rows and said
	 *  "All 12 runs finished" in 3 s). */
	by?: { experiment: string; versions: string[]; sentAt: number; before?: ReadonlySet<string> | readonly string[] },
	/** The states this batch showed at the last read; none goes back. */
	prev?: readonly BatchRunState[],
	L: AppWords = NORMAL_WORDS,
): BatchProgress {
	const taken = new Set<string>();
	const before = new Set(by?.before ?? []);
	const sec = (v: number | string | undefined) => (typeof v === "number" ? v : v ? Date.parse(v) / 1000 : NaN);
	const runs = intents.map((id, i) => {
		let row = rows.find((r) => r.req_id === id || r.req_id.startsWith(`${id}:`));
		if (!row && by) {
			const v = by.versions[i];
			row = rows.find((r) => !taken.has(r.req_id) && !before.has(r.req_id) && r.experiment_id === by.experiment && (r.branch_label === v || r.variant_id === v)
				// Clock slack only: a row older than this was asked for before the press.
				&& !(sec(r.submitted_at) < by.sentAt - 15));
		}
		if (row) taken.add(row.req_id);
		const st = (row?.state || "").toLowerCase();
		let state: BatchRunState = /^(done|succeeded|success|completed)$/.test(st) ? "done"
			: /^(cancelled|canceled)$/.test(st) ? "cancelled"
			: /^(failed|error|dead)$/.test(st) ? "failed"
			: /^(running|claimed|dispatched|started|in_progress)$/.test(st) ? "running" : "waiting";
		// A queue row that finished but carries an error is a failed run, not a finished one.
		if (state === "done" && row?.last_error) state = "failed";
		const was = prev?.[i];
		if (was && RANK[was] > RANK[state]) state = was;
		return { label: labels[i] ?? row?.branch_label ?? id, state, err: row?.last_error || null };
	});
	const n = (s: BatchRunState) => runs.filter((r) => r.state === s).length;
	const waiting = n("waiting"), running = n("running"), done = n("done"), failed = n("failed"), cancelled = n("cancelled");
	const total = runs.length;
	const finished = total > 0 && waiting + running === 0;
	const lastError = runs.find((r) => r.state === "failed" && r.err)?.err ?? null;
	const runsWord = (k: number) => L.n(k, "run");
	const err = lastError ? `: ${lastError}` : ".";
	const text = finished
		? failed === 0 && cancelled === 0 ? `All ${runsWord(total)} finished — results added.`
			: done === 0 && cancelled === 0 ? `${failed === 1 ? `The ${L.one("run")}` : `All ${runsWord(failed)}`} failed${err}`
			: done === 0 && failed === 0 ? `${cancelled === 1 ? `The ${L.one("run")} was` : `All ${runsWord(cancelled)} were`} cancelled.`
			: `${[done ? `${done} finished` : "", failed ? `${failed} failed` : "", cancelled ? `${cancelled} cancelled` : ""].filter(Boolean).join(", ")}${failed ? err : "."}`
		: running > 0 ? `Running ${running} of ${total}${waiting ? ` · ${waiting} waiting` : ""}${done ? ` · ${done} done` : ""}${failed ? ` · ${failed} failed` : ""}${cancelled ? ` · ${cancelled} cancelled` : ""}`
		: done + failed + cancelled > 0 ? `${done + failed + cancelled} of ${total} done · ${waiting} waiting for a free machine`
		: `${runsWord(total)} queued — waiting for a free machine`;
	return { runs: runs.map(({ label, state }) => ({ label, state })), waiting, running, done, failed, cancelled, finished, lastError, text };
}

// ── a version (arm), in words ───────────────────────────────────────────

export interface VersionInfo {
	id: string;
	label: string;
	/** "winning" | "leading" | "current" | "not run yet" | "done" | "can't tell apart". A version with a result and nothing
	 *  more to say is "done" (R15: it read "trying" beside its own number); a run going now is said by the List ("running now"). */
	tag: string;
	tone: Tone;
	/** "357 results · avg 121,610.6 ticks" */
	line: string;
	/** The mean on the experiment's metric, formatted ("22.4 tok/s"); absent until it has results. */
	value?: string;
	n: number;
	/** 0..1 toward the result target, null when there is none. */
	progress: number | null;
	description?: string;
}

/** An experiment by name: its own `title` (spec) when it declares one, else the
 *  humanised id — an id can't say whether serve_9_2 is 9.2 (round 10). */
export function experimentLabel(e: Pick<MeExperiment, "id"> & { title?: string | null }): string {
	return (typeof e.title === "string" && e.title.trim()) || humanId(e.id);
}

/** An experiment's arms by id, built once per experiment object: a 588-version grid looked each one up by scanning
 *  all of them, per version, and froze the phone list view for minutes (2026-12-14, My Serving Lab). The API's
 *  objects are replaced on refetch, never mutated, so a WeakMap keyed by the object stays right. */
const armIndex = new WeakMap<MeExperiment, Map<string, NonNullable<MeExperiment["arms"]>[number]>>();
function armOf(e: MeExperiment, id: string) {
	let m = armIndex.get(e);
	if (!m) { m = new Map((e.arms || []).map((a) => [a.id, a])); armIndex.set(e, m); }
	return m.get(id);
}

/** One label for a version everywhere (panel, table, dashboard, banner): its
 *  spec `title`, else "Current version" for a current/baseline arm, else the
 *  humanised id. */
export function versionLabel(e: MeExperiment, id: string): string {
	const base = baselineArm(e);
	return titleOf(e, id) || setupWords(e, id) || (id === base && /^(current|baseline)$/i.test(id) ? `Current ${e.version_word ?? "version"}` : humanId(id));
}

/** An app's own word on the one label the page writes itself: "Current version" → "Current attempt" (`versionLabel`).
 *  A field of its own, never a title on the arm: an arm's fields are sent with a run. */
export function withVersionWords(exps: MeExperiment[], L: AppWords): MeExperiment[] {
	if (!L.has("version")) return exps;
	return exps.map((e) => ({ ...e, version_word: L.one("version") }));
}

/** An app that names its experiments (`ui.labels.experiment`) uses them to track Claude Code work: one with no results
 *  stands where its terminal and pull requests stand, not where its workflow's runs do. The server's reasons for the
 *  zero ("no workflow runs it", "records no results") are about measuring, so they go too. One with results or rows of
 *  its own keeps its own words. */
export function withWorkStatus(exps: MeExperiment[], L: AppWords, statusOf: (id: string) => NonNullable<MeExperiment["work_status"]>): MeExperiment[] {
	if (!L.has("experiment")) return exps;
	return exps.map((e) => (e.n_results || (e.n_rows_total ?? 0) > 0 ? e
		: { ...e, work_status: statusOf(e.id), unfed: false, starved: false, unrecorded: false, n_zero_reason: undefined }));
}

/** The words New experiment wrote for a version, "protocol-v1.21 · GPU" (written "GPU = protocol-v1.21"; value first since
 *  2026-12-18) — not "Profile protocol v1 21" from its id (2026-12-07). Only that short form; a grid
 *  version ("Max concurrency = 8 · Model = llm-0.6b", 2026-12-14) reads "Max concurrency 8 · model llm-0.6b". */
function setupWords(e: MeExperiment, id: string): string {
	const d = armOf(e, id)?.description;
	if (typeof d !== "string") return "";
	const grid = gridPairs(d);
	// Only what changed (round 15, tester: "max_conc… ×3 can't be told apart"): "4 · llm-0.6b"; the setting names are on the experiment (`experimentSettings`).
	if (grid) return gridValues(grid);
	// One setting, "GPU memory share = 0.5": the VALUE first ("0.5 · GPU memory share"). Versions of one experiment share the
	// setting's name, so a cell that cut the label at its width read "GPU memory share…" for every row (R16 Tao UI/UX 5).
	const one = d.length <= 48 ? /^([^=\n]{1,32}) = ([^\n]+)$/.exec(d.trim()) : null;
	return one ? `${one[2].trim()} \u00b7 ${one[1].trim()}` : "";
}

function titleOf(e: MeExperiment, id: string): string {
	const a = armOf(e, id) as Record<string, unknown> | undefined;
	return typeof a?.title === "string" ? a.title.trim() : "";
}

/** "What it changes", one row per setting: an object input (a strategy spec,
 *  serving overrides) becomes one "key: value" row per field instead of a JSON
 *  blob; lists join; long text stays whole (the cell truncates, the title shows
 *  it). Meta fields (id, description, about, title, arm) are not settings. */
/** A setting key in words, unit kept: "half_spread_bps" → "half spread (bps)". */
export function settingName(k: string): string {
	if (k.includes(".")) return k; // a dotted override path is the user's own address for it
	const m = humanMetric(k);
	const label = inSentence(m.label);
	return m.unit ? `${label} (${m.unit})` : label;
}

export function settingRows(arm: Record<string, unknown> | undefined): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	const show = (v: unknown): string => (Array.isArray(v) ? v.map(show).join(", ") : v && typeof v === "object" ? JSON.stringify(v) : String(v));
	for (const [k, v] of Object.entries(arm || {})) {
		if (["id", "description", "about", "title", "arm", "label"].includes(k)) continue;
		if (v && typeof v === "object" && !Array.isArray(v)) {
			for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
				if (v2 && typeof v2 === "object" && !Array.isArray(v2)) {
					// one more level (a strategy's costs: {bps, half_spread_bps})
					for (const [k3, v3] of Object.entries(v2 as Record<string, unknown>)) out.push([`${humanId(k2)} · ${settingName(k3)}`, show(v3)]);
				} else out.push([`${humanId(k)} · ${settingName(k2)}`, show(v2)]);
			}
		} else out.push([humanId(k), show(v)]);
	}
	return out;
}

/** An experiment's runs among its workflow's: a run that names an experiment (`args.study`) belongs to that one; a
 *  run that names none belongs here when it ran one of its versions (`branch_label`). The same rule as a version's
 *  runs. Runs of the workflow outside any experiment are left out (2026-12-13, operator: "workflow panel don't show
 *  runs, but move them to the experiment panel"). */
export function runsOfExperiment<T extends { branch_label?: string | null; args?: Record<string, unknown> | null }>(runs: T[], e: MeExperiment, siblings: MeExperiment[] = []): T[] {
	const ids = new Set(versionsOf(e).map((v) => v.id));
	// Version names are only unique inside an experiment: a run that names no experiment is this one's only when no
	// other experiment of the workflow has a version of that name (round 16: a new experiment that copied "c4 · llm-0.6b"
	// listed every older run of it).
	const loop = experimentLoop(e);
	const shared = new Set<string>();
	for (const o of siblings) {
		if (o.id === e.id || experimentLoop(o) !== loop) continue;
		for (const v of versionsOf(o)) if (ids.has(v.id)) shared.add(v.id);
	}
	return runs.filter((r) => {
		const study = typeof r.args?.study === "string" ? r.args.study : "";
		return study ? study === e.id : !!r.branch_label && ids.has(r.branch_label) && !shared.has(r.branch_label);
	});
}

/** `versionsOf` per experiment object (no `tried`): the list view asked for it once per row. */
const versionsCache = new WeakMap<MeExperiment, VersionInfo[]>();

export function versionsOf(e: MeExperiment, tried: string[] = []): VersionInfo[] {
	if (!tried.length) {
		const hit = versionsCache.get(e);
		if (hit) return hit;
		const out = versionsOfUncached(e, tried);
		versionsCache.set(e, out);
		return out;
	}
	return versionsOfUncached(e, tried);
}

function versionsOfUncached(e: MeExperiment, tried: string[]): VersionInfo[] {
	const declared = (e.arms || []).map((a) => a.id);
	const declaredSet = new Set(declared);
	const triedSet = new Set(tried);
	const observed = [...new Set([...Object.keys(e.variants || {}), ...Object.keys(e.gate_progress || {})])];
	const ids = [...declared, ...observed.filter((o) => !declaredSet.has(o))];
	const base = baselineArm(e);
	const metric = e.metric?.name || e.metric_name || "";
	const { unit } = metric ? humanMetric(metric) : { unit: "" };
	const tied = new Set(e.not_separable_from || []);
	const topTie = tiedAtTop(e);
	return ids.map((id) => {
		const v = e.variants?.[id];
		const n = v?.n ?? 0;
		const gp = e.gate_progress?.[id];
		let tag = "done", tone: Tone = "idle";
		// A gated chain says where the version stands before any ranking does:
		// "stopped at Robustness" is final; "passed X" invites another run.
		if (gp && !gp.passed) { tag = `stopped at ${humanId(gp.reached)}`; tone = "idle"; }
		else if (!v || n === 0) { tag = gp ? `passed ${humanId(gp.reached)}` : triedSet.has(id) ? "ran, no score" : "not run yet"; tone = gp ? "running" : "idle"; }
		else if (e.ranked ? tiedOf(e).includes(id) : topTie.includes(id)) { tag = "tied"; tone = "running"; }
		else if (e.ranked?.over.includes(id)) { tag = "over limit"; tone = "failing"; }
		else if (bestOf(e) === id && e.criteria_met && e.comparable !== false) { tag = "winning"; tone = "ok"; }
		else if (bestOf(e) === id && e.comparable !== false) { tag = "leading"; tone = "ok"; }
		else if (tied.has(id)) { tag = "can't tell apart"; tone = "running"; }
		else if (id === base) { tag = "current"; tone = "idle"; }
		const avg = v && n ? ` · avg ${fmtMetricValue(v.mean, unit, metric)}` : "";
		const desc = armOf(e, id)?.description;
		return {
			// A version's own `title` (spec) wins over the humanised id: an id
			// can't say whether serve_9_2 is 9.2 or mom_6_1 is "6-1".
			id, label: versionLabel(e, id),
			tag, tone, n,
			line: n ? `${n.toLocaleString()} result${n === 1 ? "" : "s"}${avg}` : "no results yet",
			value: v && n ? fmtMetricValue(v.mean, unit, metric) : undefined,
			progress: e.min_samples ? Math.min(1, n / e.min_samples) : null,
			description: typeof desc === "string" ? desc : undefined,
		};
	});
}

// ── "Done when", in words ────────────────────────────────────────────────

/** "best_n >= 20 and baseline_n >= 20 and delta_pp > 10" →
 *  "the best and the current version each have 20+ results, and the best is ahead by more than 10 points". */
export function criteriaInWords(expr?: string): string {
	const s = (expr || "").trim();
	if (!s) return "";
	const parts = s.split(/\s+and\s+/i).map((p) => p.trim());
	const out: string[] = [];
	const nBest = parts.map((p) => p.match(/^best_n\s*>=?\s*(\d+)$/)).find(Boolean)?.[1];
	const nBase = parts.map((p) => p.match(/^baseline_n\s*>=?\s*(\d+)$/)).find(Boolean)?.[1];
	const nAny = parts.map((p) => p.match(/^n\s*>=?\s*(\d+)$/)).find(Boolean)?.[1];
	if (nBest && nBase && nBest === nBase) out.push(`the best and the current version each have ${nBest}+ results`);
	else {
		if (nBest) out.push(`the best version has ${nBest}+ results`);
		if (nBase) out.push(`the current version has ${nBase}+ results`);
	}
	if (nAny) out.push(`there are ${nAny}+ results`);
	for (const p of parts) {
		const d = p.match(/^delta(_pp)?\s*(>=?|<=?)\s*(-?[\d.]+)$/);
		if (!d) continue;
		// delta_pp is in PERCENTAGE points — "10 points" left a reader asking "of what?".
		const pts = d[1] ? " percentage points" : "";
		const v = Number(d[3]);
		if (d[2].startsWith(">")) out.push(v === 0 ? (d[2] === ">=" ? "the best is at least as good as the current one" : "the best beats the current one") : `the best is ahead by more than ${v}${pts}`);
		else out.push(`the gap is under ${v}${pts}`);
	}
	const known = parts.every((p) => /^(best_n|baseline_n|n|delta(_pp)?)\s*[<>]=?\s*-?[\d.]+$/.test(p));
	if (!known || !out.length) return s; // say the rule as written rather than guess
	const txt = out.length > 1 ? `${out.slice(0, -1).join(", ")}, and ${out[out.length - 1]}` : out[0];
	return txt.charAt(0).toUpperCase() + txt.slice(1);
}

// ── the tree ─────────────────────────────────────────────────────────────

/** "family": versions that differ in one setting, drawn as one node (lib/version-families.ts). */
/** "add": the "+" leaf the map grows under the selected node (withAddLeaf) — not
 *  part of the app; clicking it makes something there. */
export type MapNodeKind = "app" | "experiment" | "version" | "family" | "suggested" | "workflow" | "node" | "add" | "repo";
export interface MapNode { id: string; kind: MapNodeKind; depth: number; ref: string; parent?: string }
export interface MapEdge { id: string; source: string; target: string; dashed?: boolean; label?: string; /** A second home, drawn across the tree: it takes no part in the layout. */ cross?: boolean; /** Leads to a repository without work: a thin line. */ quiet?: boolean }

/** Repositories nobody works on now. They stand on a shelf of their own (lib/space3d), and the map opens on the rest. */
export function idleRepos(nodes: ReadonlyArray<MapNode>): Set<string> {
	const busy = new Set(nodes.map((n) => n.parent));
	return new Set(nodes.filter((n) => n.kind === "repo" && !busy.has(n.id)).map((n) => n.id));
}

/** The experiment a suggestion extends: the one that runs through the same
 *  workflow and dataset (and metric). Two of the three must match, or it
 *  hangs off the app — a guessed parent would draw a false derivation. */
export function suggestionParent(p: Proposal, exps: MeExperiment[]): string | null {
	const loop = p.dispatch_loop || p.dispatch?.loop;
	const metric = p.metric?.name || p.metric_name;
	let best: string | null = null, bestScore = 1;
	for (const e of exps) {
		const eLoops = [e.dispatch?.loop, ...(e.loops || [])].filter(Boolean);
		const score = (loop && eLoops.includes(loop) ? 1 : 0)
			+ (p.dataset_id && p.dataset_id === e.dataset_id ? 1 : 0)
			+ (metric && metric === (e.metric?.name || e.metric_name) ? 1 : 0);
		if (score > bestScore) { best = e.id; bestScore = score; }
	}
	return best;
}

/** The workflows the graph draws, with what it needs from each. */
export interface GraphWorkflow { id: string; parent?: string; node?: string; helper?: boolean }
export interface GraphNode { id: string; title: string; parent: string }

/** The id of the group node that holds parentless housekeeping workflows. */
export const OTHER_NODE = "__other";

/** One dot size (px) per kind, everywhere a research node is drawn: the 3D
 *  space, the list and the panel. The step between kinds says how much a node
 *  holds; depth may move a dot ~5% at most (2026-11-27: "some dots are too
 *  big, some too small"). */
export const DOT_SIZE = { app: 16, workflow: 12, repo: 11, variant: 11, node: 11, experiment: 9, suggested: 8, family: 8, version: 7, add: 16 } as const;

/** Where a session hangs until it is known which repository it works in. Not a possible id of one. */
export const NO_REPO = "_none";

/** The id of the "+" leaf under `parent`. */
export const addLeafId = (parent: string) => `add:${parent}`;

/**
 * The tree with a "+" leaf one layer under `parent` (2026-12-03, operator: "the
 * '+' should be on an extended leaf node, one layer down, connecting to the
 * selected node"). It is the parent's LAST child, so the rows above it don't
 * move, and its edge is dashed: it is a place to make something, not a thing.
 * Returns the tree unchanged when `parent` isn't in it.
 */
export function withAddLeaf<T extends { nodes: MapNode[]; edges: MapEdge[] }>(tree: T, parent: string | null): T {
	if (!parent) return tree;
	const p = tree.nodes.find((n) => n.id === parent);
	if (!p || p.kind === "add") return tree;
	const id = addLeafId(parent);
	// Siblings are laid out in list order, so appending makes it the last child.
	const nodes = [...tree.nodes, { id, kind: "add" as const, depth: p.depth + 1, ref: parent, parent }];
	return { ...tree, nodes, edges: [...tree.edges, { id: `${parent}->${id}`, source: parent, target: id, dashed: true }] };
}

/**
 * The research graph (2026-11-25): the app → its WORKFLOWS (first ring) →
 * under each workflow its EXPERIMENTS (runs of that workflow with different
 * setups → versions), its VARIANTS (workflows with `parent` = it) and the child
 * NODES a user made (named groups; members are moved in with `node`). Nodes and
 * variants nest. Housekeeping workflows (`helper`) are not drawn: they fold
 * into the workflow they serve (its panel lists them); parentless ones gather
 * in one "Other workflows" node. Suggestions hang off the workflow they would
 * run. A cycle or an unknown parent falls back to the app — never a false link.
 */
export function buildResearchTree(
	app: string,
	exps: MeExperiment[],
	proposals: Proposal[],
	workflows: GraphWorkflow[] = [],
	groups: GraphNode[] = [],
	/** otherNode: gather parentless housekeeping workflows in an "Other
	 *  workflows" folder (default). The graph turns it off (2026-12-03: folders
	 *  appear only when you make one) and leaves them to the list.
	 *  versions: a leaf per version under its experiment — the list's rows only;
	 *  the graph draws an experiment as one node (2026-12-06).
	 *  repos: by repository instead. The app holds its repositories, each experiment hangs under its main one, and
	 *  cross edges go to the others it works in. Those with work come first. */
	opts: { otherNode?: boolean; versions?: boolean; repos?: string[]; reposOf?: (experiment: string) => string[] } = {},
): { nodes: MapNode[]; edges: MapEdge[] } {
	const root = `app:${app}`;
	const wfIds = new Set(workflows.map((w) => w.id));
	const groupIds = new Set(groups.map((g) => g.id));
	const drawn = workflows.filter((w) => !w.helper);
	const otherHelpers = workflows.filter((w) => w.helper && !(w.parent && wfIds.has(w.parent)));
	// Where each thing hangs, before depth is known.
	const parentOf = new Map<string, string>();
	const kindOf = new Map<string, MapNodeKind>();
	const refOf = new Map<string, string>();
	const order: string[] = [];
	const put = (id: string, kind: MapNodeKind, ref: string, parent: string) => { kindOf.set(id, kind); refOf.set(id, ref); parentOf.set(id, parent); order.push(id); };
	const placeOf = (node?: string, parent?: string): string => {
		if (node && groupIds.has(node)) return `node:${node}`;
		if (parent && wfIds.has(parent)) return `wf:${parent}`;
		return root;
	};
	for (const g of groups) put(`node:${g.id}`, "node", g.id, groupIds.has(g.parent) ? `node:${g.parent}` : wfIds.has(g.parent) ? `wf:${g.parent}` : root);
	if (otherHelpers.length && opts.otherNode !== false) put(`node:${OTHER_NODE}`, "node", OTHER_NODE, root);
	for (const w of drawn) put(`wf:${w.id}`, "workflow", w.id, placeOf(w.node, w.parent));
	// A parent that is a folded helper isn't drawn: hang its children on the
	// helper's own parent instead.
	for (const [id, par] of parentOf) if (par.startsWith("wf:") && !kindOf.has(par)) {
		const h = workflows.find((w) => `wf:${w.id}` === par);
		parentOf.set(id, h?.parent && kindOf.has(`wf:${h.parent}`) ? `wf:${h.parent}` : root);
	}
	const byExp = new Map(exps.map((e) => [e.id, e]));
	const cross: MapEdge[] = [], homes = new Map<string, string>();
	if (opts.repos) {
		const shared = new Set<string>();
		for (const e of exps) {
			const [main = NO_REPO, ...others] = opts.reposOf?.(e.id) ?? [];
			homes.set(e.id, `repo:${main}`);
			for (const r of others) { shared.add(r); cross.push({ id: `repo:${r}~>exp:${e.id}`, source: `repo:${r}`, target: `exp:${e.id}`, dashed: true, cross: true }); }
		}
		const mains = new Set(homes.values());
		const rank = (r: string) => (r === NO_REPO ? 1 : mains.has(`repo:${r}`) ? 0 : shared.has(r) ? 2 : 3);
		for (const r of [...opts.repos, ...(mains.has(`repo:${NO_REPO}`) ? [NO_REPO] : [])].sort((a, b) => rank(a) - rank(b))) put(`repo:${r}`, "repo", r, root);
	}
	for (const e of exps) {
		const loop = experimentLoop(e);
		put(`exp:${e.id}`, "experiment", e.id, homes.get(e.id) ?? (loop && kindOf.get(`wf:${loop}`) === "workflow" ? `wf:${loop}` : root));
		// Its versions are settings of the one experiment, not things of their own
		// (2026-12-06, operator: "different versions … are actually the same
		// experiment with different parameters … doesn't need to spawn many
		// leafs" → "absorb version"): the node says them (experimentSettings).
		// The list (versions: true) still gives each one a row.
		if (opts.versions) for (const v of versionsOf(e)) put(`ver:${e.id}:${v.id}`, "version", v.id, `exp:${e.id}`);
	}
	for (const p of proposals.filter((p) => !byExp.has(p.id))) {
		const loop = p.dispatch_loop || p.dispatch?.loop;
		put(`sug:${p.id}`, "suggested", p.id, loop && kindOf.get(`wf:${loop}`) === "workflow" ? `wf:${loop}` : root);
	}
	// Depth from the root; anything caught in a cycle is re-hung on the app.
	const depth = new Map<string, number>([[root, 0]]);
	const depthOf = (id: string, seen = new Set<string>()): number => {
		const known = depth.get(id);
		if (known != null) return known;
		const par = parentOf.get(id);
		if (!par || seen.has(id) || (!depth.has(par) && !parentOf.has(par))) { parentOf.set(id, root); depth.set(id, 1); return 1; }
		seen.add(id);
		const d = depthOf(par, seen) + 1;
		depth.set(id, d);
		return d;
	};
	const nodes: MapNode[] = [{ id: root, kind: "app", depth: 0, ref: app }];
	const edges: MapEdge[] = [];
	const ids = [...order].sort((a, b) => depthOf(a) - depthOf(b));
	for (const id of ids) {
		const kind = kindOf.get(id)!;
		const par = parentOf.get(id)!;
		nodes.push({ id, kind, depth: depthOf(id), ref: refOf.get(id)!, parent: par });
		const label = kind === "suggested" ? "suggested" : undefined;
		edges.push({ id: `${par}->${id}`, source: par, target: id, dashed: kind === "suggested", label });
	}
	const idle = idleRepos(nodes);
	for (const e of edges) if (idle.has(e.target)) e.quiet = true;
	return { nodes, edges: [...edges, ...cross] };
}

/** Ids on the path from the root to `id` (inclusive), for the highlight. */
export function pathTo(nodes: MapNode[], id: string, edges: MapEdge[] = []): Set<string> {
	const by = new Map(nodes.map((n) => [n.id, n]));
	const out = new Set<string>();
	let cur = by.get(id);
	while (cur) { out.add(cur.id); cur = cur.parent ? by.get(cur.parent) : undefined; }
	// Selecting something lights everything under it too — an experiment's
	// versions ARE its answer, and a workflow's experiments, versions and
	// variants are what you picked it to see; the camera frames the lot
	// (2026-11-27: "when picking a workflow, should rebalance to better display").
	const kids = new Map<string, string[]>();
	for (const n of nodes) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n.id]);
	const stack = [...(kids.get(id) ?? [])];
	while (stack.length) { const k = stack.pop()!; if (out.has(k)) continue; out.add(k); stack.push(...(kids.get(k) ?? [])); }
	for (const e of edges) if (e.cross) { if (e.source === id) out.add(e.target); else if (e.target === id) out.add(e.source); }
	return out;
}

/** How many workflows an app has, as the map counts them everywhere (its status line and its root dot): every
 *  workflow but helpers. A workflow made from another IS a workflow (three words on the graph, 2026-12-06); the root
 *  dot left those out, so after "Add a workflow" made My case the header said 6 and the root 5 (2026-12-20 pass). */
export function workflowCount(workflows: ReadonlyArray<Pick<GraphWorkflow, "helper">>): number {
	return workflows.filter((w) => !w.helper).length;
}

/** "6 workflows" — the root dot's line and the status line's first part. */
export function workflowCountWords(workflows: ReadonlyArray<Pick<GraphWorkflow, "helper">>, L: AppWords = NORMAL_WORDS): string {
	return L.n(workflowCount(workflows), "workflow");
}

/** The map's status line, in words. */
export function mapSummary(exps: MeExperiment[], proposals: Proposal[], workflows: GraphWorkflow[] = [], expsFailed = false, L: AppWords = NORMAL_WORDS): string {
	if (workflows.length) {
		// Three words on the graph (2026-12-06): workflow, experiment, run. A
		// workflow made from another is a workflow; an experiment's versions are
		// its settings, said on its node. Suggestions live in Needs you.
		const parts = [workflowCountWords(workflows, L)];
		// A failed read is not "0 experiments".
		if (expsFailed) parts.push(`${L.many("experiment")} didn't load`);
		else if (exps.length) parts.push(L.n(exps.length, "experiment"));
		// An app with its own word for suggestions draws them on the map, so they are counted here too.
		const waiting = L.has("suggested") ? proposals.filter((p) => !exps.some((e) => e.id === p.id)).length : 0;
		if (waiting) parts.push(L.n(waiting, "suggested"));
		return parts.join(" · ");
	}
	const all = exps.flatMap((e) => versionsOf(e));
	const versions = all.length;
	const tried = all.filter((v) => v.tag !== "not run yet").length;
	const sug = proposals.filter((p) => !exps.some((e) => e.id === p.id)).length;
	const triedWords = tried === versions ? `${L.n(versions, "version")} tried` : tried === 0 ? `${L.n(versions, "version")}, none tried yet` : `${tried} of ${versions} ${L.many("version")} tried`;
	const parts = [L.n(exps.length, "experiment"), triedWords];
	if (sug) parts.push(L.has("suggested") ? L.n(sug, "suggested") : `${sug} suggested`);
	return parts.join(" · ");
}

/** What an experiment tries, said on its node: "Max concurrency" and its
 *  values, the leader marked — when every version reads "<setting> = <value>"
 *  (New experiment writes that); else each version's own label. */
type Settings = { setting: string | null; grid?: boolean; values: Array<{ id: string; text: string; tag: string; value?: string }> };
const settingsCache = new WeakMap<MeExperiment, Settings>();
/** Per experiment object, like `versionsOf`: the map asked for it once a render, for every experiment, and a 550-version
 *  experiment's grid of words is not cheap. Callers only read it. */
export function experimentSettings(e: MeExperiment): Settings {
	const hit = settingsCache.get(e);
	if (hit) return hit;
	const out = experimentSettingsUncached(e);
	settingsCache.set(e, out);
	return out;
}

function experimentSettingsUncached(e: MeExperiment): Settings {
	const vs = versionsOf(e);
	// A grid of two settings (2026-12-14): "Max concurrency × Model", each version "8 × llm-0.6b".
	const grids = vs.map((v) => gridPairs(v.description));
	const names = grids[0]?.map(([k]) => k).join("\u0000");
	if (vs.length > 0 && grids.every((g) => g && g.map(([k]) => k).join("\u0000") === names)) {
		return { setting: grids[0]!.map(([k], i) => (i ? inSentenceName(k) : k)).join(" × "), grid: true,
			values: vs.map((v, i) => ({ id: v.id, text: grids[i]!.map(([, x]) => x).join(" × "), tag: v.tag, ...(v.value ? { value: v.value } : {}) })) };
	}
	const pairs = vs.map((v) => /^(.+?)\s*=\s*(.+)$/.exec(v.description || "") ?? /^(.+?)\s*=\s*(.+)$/.exec(v.label));
	const one = pairs.length > 0 && pairs.every((p) => p && p[1].trim() === pairs[0]![1].trim());
	return {
		setting: one ? pairs[0]![1].trim() : null,
		values: vs.map((v, i) => ({ id: v.id, text: one ? pairs[i]![2].trim() : v.label, tag: v.tag, ...(v.value ? { value: v.value } : {}) })),
	};
}

/** When versions can't be compared: what differed between them and what to
 *  do about it, in words — "measured 18 different ways" alone told a reader
 *  nothing they could act on (first-glance test, 2026-11-25). */
export function comparabilityNote(e: MeExperiment, L: AppWords = NORMAL_WORDS): string | null {
	if (e.comparable !== false) return null;
	const dims = (e.compare_within || []).map((d) => humanId(d).toLowerCase());
	const what = dims.length ? `They differ in ${dims.join(" and ")}` : "They ran under different setups";
	return `${what}, so a gap between them may come from the setup rather than the ${L.one("version")}. To compare them, run every ${L.one("version")} under the same setup.`;
}

/** A workflow's state in words, from its row (no extra request per dot): what its last run found, before whether it ran. */
export function rowStatus(row?: MeWorkflowRow, L: AppWords = NORMAL_WORDS): { text: string; tone: "ok" | "failing" | "running" | "idle" | "attention" } {
	if (!row) return { text: "Hasn't run yet", tone: "idle" };
	if (row.running) return { text: "Running now", tone: "running" };
	const problem = scheduleProblem(row);
	if (problem) return { text: problem.text, tone: "failing" };
	if (!row.last_run_ts) return { text: "Hasn't run yet", tone: "idle" };
	const ago = fmtAgo(row.last_run_ts);
	const v = rowVersionFailure(row);
	if (v) return { text: `${humanId(v)} failed ${ago} — that ${L.one("version")} only`, tone: "attention" };
	const found = checksFailing(row);
	if (found) return { text: `${found.text}, ${ago}`, tone: "failing" };
	return row.last_run_ok === false ? { text: `Last ${L.one("run")} failed ${ago}`, tone: "failing" } : { text: `Last ${L.one("run")} succeeded ${ago}`, tone: "ok" };
}
