// research-taxonomy — what each thing on the research graph is, in a sentence
// (2026-12-03, operator: "build a taxonomy pop up like the mouse operation
// one, to explain workflow, variant, experiment, version and so on"). The
// words follow lib/glossary (version, not arm; run, not cycle; "can't tell
// apart yet"). Pure, so a test can hold the list to the graph: every kind of
// node the map draws must be explained here.

import type { MapNodeKind } from "./research-map";

export interface TaxonomyEntry {
	/** Stable id (a node kind, or "variant" / "run", which aren't kinds of their own). */
	id: string;
	/** The node kind it is drawn as (null: not a node — a run lives in a node's panel). */
	kind: MapNodeKind | null;
	term: string;
	what: string;
}

/** In the order a reader meets them, root to leaf. */
export const TAXONOMY: TaxonomyEntry[] = [
	{ id: "app", kind: "app", term: "App", what: "Everything on this graph — its workflows, the experiments it runs and what it learns. It is the root on the left." },
	{ id: "workflow", kind: "workflow", term: "Workflow", what: "A job you run: steps that read data and return results. Each run's feedback says how good they were." },
	{ id: "variant", kind: "workflow", term: "Variant", what: "A workflow made from another — its steps, data, compute or feedback changed. It hangs under the one it came from." },
	{ id: "node", kind: "node", term: "Node", what: "A folder you move workflows into, to keep the graph tidy. Moving changes nothing about how they run." },
	{ id: "experiment", kind: "experiment", term: "Experiment", what: "A question the app is answering: one workflow, run with different setups, compared on one number." },
	{ id: "version", kind: "version", term: "Version", what: "One setup an experiment tries. It reads winning, leading, can't tell apart yet, or not run yet." },
	{ id: "family", kind: "family", term: "Group of versions", what: "Versions that differ in just one setting, drawn as one dot. Open it to see each." },
	{ id: "suggested", kind: "suggested", term: "Suggestion", what: "An idea the app offers to try. Go ahead creates it; nothing runs until you press Run." },
	{ id: "add", kind: "add", term: "+", what: "Appears under what you select: add a workflow there, or one made from it." },
	{ id: "run", kind: null, term: "Run", what: "One go of a workflow. Runs are what results — and every experiment — are made of; they're listed in a workflow's panel." },
];
