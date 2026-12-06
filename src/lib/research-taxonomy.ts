// research-taxonomy — the words the research graph uses, each in a sentence,
// with whether it runs. 2026-12-03: four words (workflow, version, experiment,
// run). 2026-12-06 (operator: "different versions … are actually the same
// experiment with different parameters … doesn't need to spawn many leafs",
// then "can you absorb 'version'? that should be within experiment
// already"): THREE. An experiment's versions are its settings, said on its
// node; a workflow made from another is a workflow, drawn under it.

export interface TaxonomyEntry {
	id: "workflow" | "experiment" | "run";
	term: string;
	what: string;
	/** Whether pressing Run runs it, in a few words. */
	runs: string;
	/** Whether it is something you press Run on. */
	runnable: boolean;
}

/** In the order a reader meets them. */
export const TAXONOMY: TaxonomyEntry[] = [
	{ id: "workflow", term: "Workflow", what: "A job you run: steps that read data and return results. One made from another — its steps changed — hangs under it.", runs: "runs when you press Run", runnable: true },
	{ id: "experiment", term: "Experiment", what: "A question about one workflow: it tries a setting at several values — city = San Francisco, Los Angeles — and compares them on one number. The values (its versions) are written on its dot.", runs: "runs each value when you press Run", runnable: true },
	{ id: "run", term: "Run", what: "One go of a workflow, or of one value of an experiment: what results are made of.", runs: "the result of a press", runnable: false },
];

/** The worked example under the key: the same three, in one tree (2026-12-06:
 *  "use SF, LA as example"). Runs aren't dots on the graph; they're listed
 *  here so the reader sees where a result comes from. */
export const TAXONOMY_EXAMPLE: Array<{ depth: number; text: string; kind: TaxonomyEntry["id"] }> = [
	{ depth: 0, text: "Umbrella check", kind: "workflow" },
	{ depth: 1, text: "Sunglass check — made from it, its steps changed", kind: "workflow" },
	{ depth: 1, text: "Which city needs one? — city: San Francisco · Los Angeles", kind: "experiment" },
	{ depth: 2, text: "Run, San Francisco — 40% chance of rain", kind: "run" },
	{ depth: 2, text: "Run, Los Angeles — 5% chance of rain", kind: "run" },
];
