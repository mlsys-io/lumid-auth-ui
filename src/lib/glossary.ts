// glossary — the user-facing vocabulary, the UI copy of LumidOS
// sdk/vocabulary.py and docs/architecture/GLOSSARY.md. Change all three together.
//
// A 2026-09 audit found three competing vocabularies (U1, labels.ts, and the
// docs + chat tools) and ten words that meant two things on screen: an
// "experiment" was both a multi-arm study and one of its arms, "agent" was the
// actor and a knowledge bank, the Runs page was titled "Jobs". The rule since:
// a string that reaches the screen uses a CANONICAL word. Retired words may
// live on in payload fields and identifiers (variant_id, cycle_ts, loop) until
// their deprecation window closes — never in text a user reads.
//
// scripts/check-glossary.mjs enforces RETIRED_TERMS over JSX text and the
// title / label / placeholder / aria-label attributes, as a ratchet: the hits
// that predate it are frozen in scripts/glossary-baseline.json and may only go
// down.

/** Canonical nouns, grouped the way GLOSSARY.md groups them. */
export const NOUNS = {
	// compose — what an app is made of. ONE name for the installable thing
	// (2026-11-29): it was "agent", "My Agents", "Your Apps" and "Agents" on
	// four screens. The sidebar, the URLs and the operator say app.
	app: "the installable thing you run, schedule and address",
	workflow: "an app's scheduled behavior",
	step: "one unit of a workflow or a compute graph",
	skill: "a capability asset",
	memory: "a knowledge asset (a bank) and its entries",
	dataset: "the data an experiment runs over",
	item: "one record of a dataset",
	// Round 12 (2026-12-14): the thing an app improves — a prompt, a few cards and a model, versioned by Keep.
	agent: "a prompt, a few cards and a model that an app improves; its versions are compared and kept",
	// run (round 3, 2026-11-24 — "Novix's look, Lumid's clarity")
	experiment: "a question an app is answering by comparing versions on one metric",
	version: "one setup an experiment tries (the engine calls it an arm)",
	run: "one execution of a workflow",
	// The research graph (2026-11-25): a workflow made from another workflow
	// by changing its steps, code, data or compute is a VARIANT (a child node
	// on the graph); a setup an experiment tries is still a VERSION.
	variant: "a workflow made from another workflow (its child on the graph)",
	feedback: "a step that measures a run in the world: backtest, forward test, simulator, sandbox, judge panel",
	node: "a named group on the graph that workflows can be moved into",
	// compute
	"compute graph": "a FlowMesh or Lumilake DAG built on the canvas; may contain Python steps",
	job: "a compute graph run on Research Fleet",
	service: "something shared that apps measure with (Backtest, Simulator, Sandbox measurement), offered by an app; or a Lumid platform service (Fleet, Data Warehouse, LLM)",
	site: "home, office, cloud or vast",
} as const;

/** Retired user-facing word → the word to show instead. */
export const RETIRED_TERMS: Record<string, string> = {
	cycle: "run",
	cycles: "runs",
	loop: "workflow",
	loops: "workflows",
	pipeline: "workflow",
	pipelines: "workflows",
	// An arm is one VERSION an experiment tries; the experiment is the
	// question (it used to be called a "study", which nobody could explain).
	// "variant" left this list on 2026-11-25: it now names a workflow made
	// from a workflow (the graph's child node), not an experiment's version.
	// "variant" is retired again (2026-12-03, operator chose "merge variant +
	// version", then "four words, tidier graph"): a workflow made from another
	// is a VERSION of it (its steps changed), as a setting changed inside an
	// experiment is. Four words on screen: workflow, version, experiment, run.
	// The engine keeps `parent` and arms; only the words merge.
	variant: "version",
	variants: "versions",
	attempt: "version",
	attempts: "versions",
	arm: "version",
	arms: "versions",
	study: "experiment",
	studies: "experiments",
	// Plain words for verdicts and history (round 3).
	champion: "winning version",
	champions: "winning versions",
	"not separable": "can't tell apart yet",
	lineage: "changes tried",
	"knowledge agent": "memory",
	"knowledge agents": "memories",
	mesh: "site",
	// "agent" is TAUGHT again (Round 12, 2026-12-14, operator: "a fresh user builds an MBB analyst agent and keeps
	// improving it"): an app's AGENT is a prompt, cards and a model it improves (NOUNS.agent). The installable thing
	// stays an app — "My Agents" never comes back as a name for apps.
	intent: "app",
	intents: "apps",
};

/** Canonical action verbs for buttons and menus (docs/architecture/VERBS.md). */
export const VERBS = ["Run", "Cancel", "Define", "Delete", "Publish", "Install", "Feedback"] as const;

/** Button verbs that must not be used — each is a synonym of a canonical verb. */
export const RETIRED_VERBS: Record<string, (typeof VERBS)[number]> = {
	Submit: "Run",
	Dispatch: "Run",
	Enqueue: "Run",
	Queue: "Run",
	Trigger: "Run",
	Kick: "Run",
	Launch: "Run",
	Execute: "Run",
	Stop: "Cancel",
};

/** The canonical word for a retired one (identity for anything else). */
export function canonical(word: string): string {
	return RETIRED_TERMS[word.toLowerCase()] ?? word;
}
