// research-taxonomy — the words the research graph uses, each in a sentence,
// with whether it runs. 2026-12-03: four words (workflow, version, experiment,
// run). 2026-12-06 (operator: "different versions … are actually the same
// experiment with different parameters … doesn't need to spawn many leafs",
// then "can you absorb 'version'? that should be within experiment
// already"): THREE. An experiment's versions are its settings, said on its
// node; a workflow made from another is a workflow, drawn under it.

import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";

export interface TaxonomyEntry {
	id: "workflow" | "experiment" | "run";
	term: string;
	what: string;
	/** Whether pressing Run runs it, in a few words. */
	runs: string;
	/** Whether it is something you press Run on. */
	runnable: boolean;
}

/** In the order a reader meets them, in the app's own words (lib/app-labels). */
export const taxonomy = (L: AppWords): TaxonomyEntry[] => [
	{ id: "workflow", term: L.One("workflow"), what: "A job you run: steps that read data and return results. One made from another — its steps changed — hangs under it.", runs: "runs when you press Run", runnable: true },
	{ id: "experiment", term: L.One("experiment"), what: `A question about one ${L.one("workflow")}: it tries a setting at several values — city = San Francisco, Los Angeles — and compares them on one number. The values (its ${L.many("version")}) are written on its dot.`, runs: "runs each value when you press Run", runnable: true },
	{ id: "run", term: L.One("run"), what: `One go of ${L.a("workflow")}, or of one value of ${L.a("experiment")}: what results are made of.`, runs: "the result of a press", runnable: false },
];
export const TAXONOMY = taxonomy(NORMAL_WORDS);

/** The worked example under the key: the same three, in one tree (2026-12-06:
 *  "use SF, LA as example"). Runs aren't dots on the graph; they're listed
 *  here so the reader sees where a result comes from. */
export const taxonomyExample = (L: AppWords): Array<{ depth: number; text: string; kind: TaxonomyEntry["id"] }> => [
	{ depth: 0, text: "Umbrella check", kind: "workflow" },
	{ depth: 1, text: "Sunglass check — made from it, its steps changed", kind: "workflow" },
	{ depth: 1, text: "Which city needs one? — city: San Francisco · Los Angeles", kind: "experiment" },
	{ depth: 2, text: `${L.One("run")}, San Francisco — 40% chance of rain`, kind: "run" },
	{ depth: 2, text: `${L.One("run")}, Los Angeles — 5% chance of rain`, kind: "run" },
];
export const TAXONOMY_EXAMPLE = taxonomyExample(NORMAL_WORDS);
