// run-words — short, tested wording for run panels and hovers (round 15, tester "words I could not follow").
// Pure; tested in r15-ux.test.ts.

import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";

/** What Keep does to a run: the platform stamps an advisory mark next to the run (LumidOS mark_run, bin/lumid-trajectory:
 *  "neither rewrites history"), which the run views read as the chosen run. Said no larger than that (round 15, 2026-12-16:
 *  "hover only says what this run learned carries forward") — no claim about what later runs start from. */
export const keepHint = (L: AppWords) => `Keep this ${L.one("run")}: it is marked as the one you chose. Nothing is changed or deleted; its steps and numbers stay as they are.`;
export const KEEP_HINT = keepHint(NORMAL_WORDS);
/** What Discard does (the same kind of mark): the run views grey it out. */
export const discardHint = (L: AppWords) => `Discard this ${L.one("run")}: it is greyed out as not worth keeping. Nothing is deleted; its steps and numbers stay in the record.`;
export const DISCARD_HINT = discardHint(NORMAL_WORDS);

/** A one-sentence hover for a measurement name that would otherwise show only its variable name. */
const EXPLAIN: Array<[RegExp, string]> = [
	[/^critical_path(_s)?$/, "The longest chain of steps that had to run one after another; the run cannot finish faster than this."],
	[/^makespan(_s)?$/, "The time from the first step starting to the last one finishing."],
	[/^capacity(_x|_ratio)?$/, "How many times more load it could take at the same latency, compared with the current setup."],
	[/^capacity_/, "How much load it could take before it breaks its limits."],
];
export function metricExplain(key: string): string | undefined {
	const k = key.trim().toLowerCase().replace(/\./g, "_");
	return EXPLAIN.find(([re]) => re.test(k))?.[1];
}

/** "Running on RTX 5080, 4 min so far" — what a GPU measurement in flight is doing, not "Starting" for minutes. */
export function runningOnWords(where: string | null | undefined, seconds: number | null | undefined): string {
	const on = where ? `Running on ${where}` : "Running";
	if (seconds == null || !Number.isFinite(seconds) || seconds < 5) return on;
	const t = seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;
	return `${on}, ${t} so far`;
}

/** The place words for a queued or running measurement: "Running on GB10" / "#2 in line for GB10";
 *  without a GPU named, the service's title stays out of the sentence ("running on Run a design on a real GPU"). */
export function placeWords(admitted: boolean, position: number | null | undefined, where: string | null | undefined, title: string): string {
	if (admitted) return where ? `Running on ${where}` : `Running — ${title}`;
	return `#${position ?? "?"} in line for ${where || title}`;
}

/** What a usage line says about money. `notional` is the price at list rates, not a charge. */
export function costWords(o: { notionalUsd?: number | null; costUsd?: number | null }): string {
	const real = o.costUsd ?? 0, nom = o.notionalUsd ?? 0;
	if (real > 0) return `$${real.toFixed(2)} charged to you`;
	if (nom > 0) return `$${nom.toFixed(2)} at list price, not charged to you`;
	return "Nothing charged";
}

