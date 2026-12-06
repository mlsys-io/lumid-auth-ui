// research-taxonomy — the four words the research graph uses, each in a
// sentence, with whether it runs (2026-12-03). The operator asked for a key
// "like the mouse operation one", then — reading ten terms — "may need to
// simplify", chose "merge variant + version", and "four words, tidier graph":
// workflow, version, experiment, run. A workflow made from another is a
// VERSION of it (its steps changed), as a setup an experiment tries is (a
// setting changed). Only workflows and versions run.

export interface TaxonomyEntry {
	id: "workflow" | "version" | "experiment" | "run";
	term: string;
	what: string;
	/** Whether pressing Run runs it, in a few words. */
	runs: string;
	/** Whether it is something you press Run on. */
	runnable: boolean;
}

/** In the order a reader meets them. */
export const TAXONOMY: TaxonomyEntry[] = [
	{ id: "workflow", term: "Workflow", what: "A job you run: steps that read data and return results.", runs: "runs when you press Run", runnable: true },
	{ id: "version", term: "Version", what: "A changed copy of a workflow — a setting changed (city = Los Angeles), or its steps changed (it hangs under the workflow it came from).", runs: "runs when you press Run", runnable: true },
	{ id: "experiment", term: "Experiment", what: "A question that compares versions of one workflow on one number.", runs: "doesn't run itself — it runs its versions", runnable: false },
	{ id: "run", term: "Run", what: "One go of a workflow or a version: what results, and experiments, are made of.", runs: "the result of a press", runnable: false },
];

/** The worked example under the key: the same four, in one tree (2026-12-06:
 *  "use SF, LA as example"). */
export const TAXONOMY_EXAMPLE: Array<{ depth: number; text: string; kind: TaxonomyEntry["id"] }> = [
	{ depth: 0, text: "Umbrella check", kind: "workflow" },
	{ depth: 1, text: "Sunglass check — its steps changed", kind: "version" },
	{ depth: 1, text: "Which city needs one? — judged on chance of rain", kind: "experiment" },
	{ depth: 2, text: "city = San Francisco", kind: "version" },
	{ depth: 3, text: "Run, 6 Dec 8:00 — 40% chance of rain", kind: "run" },
	{ depth: 2, text: "city = Los Angeles", kind: "version" },
	{ depth: 3, text: "Run, 6 Dec 8:00 — 5% chance of rain", kind: "run" },
];
