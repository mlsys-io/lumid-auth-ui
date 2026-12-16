// variant-form — the "Make a variant" / "New workflow" sheet as pure functions.
//
// A variant is a workflow made from another workflow by changing its steps,
// code, data or compute. The sheet (components/research/VariantSheet.tsx) holds
// a VariantForm; this file turns it into what lib/app-spec's addWorkflows takes
// (entries + an optional new node) plus the definition files that land with the
// spec. Every message here is a sentence a person reads — never a raw code.
//
// Nothing built here is scheduled: addWorkflows writes `run: manual`, and the
// form has no schedule field on purpose (runs are started by hand).

import { isSeq, parseDocument as parseYamlDocument, type YAMLSeq } from "yaml";
import { parse as parseYaml } from "yaml";
import { chainStages, nodeIdFrom, type AppSpec, type ChainStage, type FeedbackStep, type NewWorkflow, type SpecNode, type SpecWorkflow, measureStepId } from "./app-spec";
import { humanMetric } from "./run-answer";
import { loopLabel } from "./workflow-names";
import { toSpecNodes, type Stage } from "./step-graph";

/** How the variant differs from its parent. "describe" never reaches buildVariants. */
export type ChangeKind = "describe" | "steps" | "code" | "same";

export type Placement =
	| { mode: "new"; title: string }   // a new node under the parent (default with a parent)
	| { mode: "under" }                // directly under the parent (or the app, with no parent)
	| { mode: "into"; node: string };  // an existing node

export interface InputRow { key: string; value: string }
export interface VariantRow {
	id: string; title: string; inputs: InputRow[];
	/** The id was typed or edited by hand: the title never changes it again. */
	idByHand?: boolean;
}

/** A row after an edit. A new workflow's id follows its title until the id is
 *  edited by hand — and an id edited by hand is never changed again (R15 bug 10:
 *  typing Id "simulate", then Title "Simulate a serving design", turned the Id
 *  into simulate_a_serving_design the moment the title's slug equalled it).
 *  `follow`: the id follows the title (a new workflow, no parent). */
export function rowAfterEdit(prev: VariantRow, next: VariantRow, autoId: (title: string) => string, follow: boolean): VariantRow {
	if (next.id !== prev.id) return { ...next, idByHand: next.id.trim() !== "" };
	if (follow && next.title !== prev.title && !prev.idByHand && prev.id === autoId(prev.title)) return { ...next, id: autoId(next.title) };
	return next;
}

export interface VariantForm {
	change: Exclude<ChangeKind, "describe">;
	/** The edited DAG (change = steps). */
	dagText?: string;
	/** The edited Python (change = code). */
	codeText?: string;
	/** One or more variants; they share the change, data, compute, feedback and node. */
	rows: VariantRow[];
	data: string[];
	compute: { site?: string; gpu?: string };
	feedback: FeedbackStep[];
	placement: Placement;
	/** Service steps (the workflow DAG's), run in order before the measurement. Wins over an empty step graph. */
	/** The workflow's step graph (lib/step-graph), saved as `steps.workflows` nodes. */
	stages?: Stage[];
}

export interface BuiltVariants {
	entries: NewWorkflow[];
	files: Array<{ path: string; content: string }>;
	node?: SpecNode;
	ids: string[];
}

const ID_RE = /^[a-z][a-z0-9_]{0,47}$/;

/** Why `id` can't name a new workflow, or null when it can. Same rule as addWorkflows. */
export function idProblem(id: string, taken: Iterable<string>, alsoInForm: string[] = []): string | null {
	if (!id) return "Give it an id";
	if (!ID_RE.test(id)) return "Use lower-case letters, digits and _ (starting with a letter, at most 48)";
	if (new Set(taken).has(id)) return `There is already a workflow called "${id}"`;
	if (alsoInForm.includes(id)) return "Two versions here have the same id";
	return null;
}

/** A free id for the next variant of `base` (e.g. simulate_variant, simulate_variant_2). */
export function suggestId(base: string, taken: Iterable<string>): string {
	return nodeIdFrom(base ? `${base} variant` : "new workflow", taken).slice(0, 48);
}

// ── inputs ───────────────────────────────────────────────────────────────

/** Inputs as editable rows: strings as typed, everything else as JSON. */
export function inputRowsFrom(inputs: Record<string, unknown>): InputRow[] {
	return Object.entries(inputs).map(([key, v]) => ({ key, value: typeof v === "string" ? v : JSON.stringify(v) }));
}

/**
 * The value a row's text stands for. An input the parent already has keeps the
 * parent's type (a string "9.2" stays a string; a number stays a number); a new
 * input reads as YAML (`3` → 3, `true` → true, `[a, b]` → a list). A reference
 * the engine fills at run time (`{{ prev.goodput }}`, `{{ args.task }}`) stays
 * text whatever the type — YAML would read it as a mapping.
 */
export function inputValue(text: string, like?: unknown): unknown {
	const t = text.trim();
	if (/^\{\{[^{}]*\}\}$/.test(t)) return t;
	if (typeof like === "string") return text;
	if (typeof like === "number") {
		const n = Number(t);
		if (t === "" || !Number.isFinite(n)) throw new Error(`"${text}" is not a number`);
		return n;
	}
	if (typeof like === "boolean") {
		if (/^(true|yes)$/i.test(t)) return true;
		if (/^(false|no)$/i.test(t)) return false;
		throw new Error(`"${text}" is not true or false`);
	}
	if (like !== undefined && like !== null && typeof like === "object") {
		try { return JSON.parse(t); } catch { throw new Error(`"${text}" is not a list or mapping (write it as JSON)`); }
	}
	if (t === "") return "";
	try { return parseYaml(t) ?? t; } catch { return text; }
}

/** Rows → the inputs mapping. Empty keys are skipped; a repeated key is an error. */
export function inputsFrom(rows: InputRow[], parentInputs: Record<string, unknown> = {}): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const r of rows) {
		const key = r.key.trim();
		if (!key) continue;
		if (key in out) throw new Error(`The input "${key}" is listed twice`);
		try {
			out[key] = inputValue(r.value, parentInputs[key]);
		} catch (e) {
			throw new Error(`Input "${key}": ${(e as Error).message}`);
		}
	}
	return out;
}

// ── definition files ─────────────────────────────────────────────────────

/** Where a DAG named in `steps.dag` lives in the app bundle. */
export function dagPath(dag: string): string {
	const d = dag.trim().replace(/^\.?\//, "");
	if (d.startsWith("workflows/")) return /\.ya?ml$/.test(d) ? d : `${d}.yaml`;
	return `workflows/${d.replace(/\.ya?ml$/, "")}.yaml`;
}

/** Where a Python step named in `steps.python` lives in the app bundle. */
export function codePath(module: string): string {
	const m = module.trim().replace(/^\.?\//, "").replace(/^commands\//, "").replace(/\.py$/, "");
	return `commands/${m}.py`;
}

/** What a new workflow starts from when it has no parent. */
export const BLANK_DAG = "# The steps of this workflow. Add one with + Add.\nops: []\n";
/** The Python step a new workflow starts from. The runner imports
 *  commands/<id>.py and calls its run() with the run's inputs (LumidOS
 *  app_runner._run_command_engine); numbers under "metrics" are what the run
 *  reports. (Until 2026-12-06 this printed JSON and had no run(), so every
 *  workflow written from it failed: "commands.<id> has no run() callable".) */
export const BLANK_CODE = "# One Python step. lum.id calls run() with this run's inputs.\n# Return a dict; the numbers under \"metrics\" are what the run reports.\n\n\ndef run(**inputs) -> dict:\n    return {\"ok\": True, \"metrics\": {}}\n";

// ── feedback ─────────────────────────────────────────────────────────────

/** Drop blank steps and metrics; a step with no metrics is kept (it still gives feedback). */
export function cleanFeedback(fb: FeedbackStep[]): FeedbackStep[] {
	return fb
		.map((f) => ({
			step: f.step.trim(),
			metrics: f.metrics
				.map((m) => ({ name: m.name.trim(), better: m.better, ...(m.target != null && Number.isFinite(m.target) ? { target: m.target } : {}) }))
				.filter((m) => m.name),
			// What measures the step and its pass rule survive a save (2026-12-06:
			// they were dropped here, so a "measured by" or a gate never reached the spec).
			...(f.service?.trim() ? { service: f.service.trim() } : {}),
			...(f.gate?.trim() ? { gate: f.gate.trim() } : {}),
			...(f.module?.trim() ? { module: f.module.trim(), ...(f.inputs && Object.keys(f.inputs).length ? { inputs: f.inputs } : {}) } : {}),
		}))
		.filter((f) => f.step);
}

// ── the whole form ───────────────────────────────────────────────────────

/** How many steps a step-graph file has (0 when it has none or doesn't parse). */
export function dagOpCount(text?: string): number {
	try { const d = parseYaml(text || "") as { ops?: unknown[] } | null; return Array.isArray(d?.ops) ? d.ops.length : 0; } catch { return 0; }
}

/** True when a step-graph file is a Lumilake graph with nothing drawn yet
 *  (`ops: []`, or no content) — the same rule as the runtime's
 *  spec_v2.dag_is_empty. A FlowMesh file (`spec:`) or one that doesn't parse
 *  is not judged here. Saving such a graph as a workflow's steps made the
 *  operator's Simulate fail (2026-12-06: Lumilake refuses an empty graph, 422),
 *  so it is never saved as steps: with a measurement it is no steps, without
 *  one the save is refused. */
export function dagIsEmpty(text?: string): boolean {
	let d: unknown;
	try { d = parseYaml(text || ""); } catch { return false; }
	if (d == null) return true;
	if (typeof d !== "object" || Array.isArray(d) || !("ops" in d)) return false;
	const ops = (d as { ops?: unknown }).ops;
	return ops == null || (Array.isArray(ops) && ops.length === 0);
}

/** Said when a workflow would be saved with an empty step graph and no measurement. */
export const EMPTY_STEPS_WORDS = "Draw at least one step, or measure it with a service (Goal tab)";

/** A measurement by `service` as a feedback step: named after the service
 *  (unique among `existing`), the service's own starting inputs and the metrics
 *  it declares. The inputs are DEFAULTS: a version's input of the same name wins
 *  (LumidOS #213) — and a service of another app takes only the names listed. */
export function measurementFor(service: { ref: string; inputs: Array<{ name: string; start: unknown }>; metrics: Array<{ name: string; better: "higher" | "lower" }> }, existing: FeedbackStep[]): FeedbackStep {
	const base = measureStepId(service.ref).toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "measure";
	const taken = new Set(existing.map((f) => f.step));
	let step = base;
	for (let n = 2; taken.has(step); n++) step = `${base}_${n}`;
	const inputs = Object.fromEntries(service.inputs.filter((i) => i.start !== "" && i.start != null).map((i) => [i.name, i.start]));
	return { step, module: service.ref, ...(Object.keys(inputs).length ? { inputs } : {}), metrics: service.metrics.map((m) => ({ ...m })) };
}

/** Turn the form into addWorkflows' arguments and the files to save. Throws a sentence. */
export function buildVariants(form: VariantForm, spec: AppSpec, parent?: SpecWorkflow): BuiltVariants {
	const taken = spec.workflows.map((w) => w.id);
	if (!form.rows.length) throw new Error("Add at least one version");
	const ids = form.rows.map((r) => r.id.trim());
	ids.forEach((id, i) => {
		const why = idProblem(id, taken, ids.slice(0, i));
		if (why) throw new Error(`${id || `Version ${i + 1}`}: ${why}`);
	});

	// One definition file per sheet, named after the first variant; every
	// variant made here runs the same steps with its own inputs.
	const files: BuiltVariants["files"] = [];
	let steps: NewWorkflow["steps"];
	// A workflow whose feedback measures with a service may have no steps of its
	// own: the measurement is the run (LumidOS spec_v2.feedback_measures).
	const measured = form.feedback.some((f) => f.module?.trim());
	if (form.stages?.length && form.change === "steps" && dagIsEmpty(form.dagText)) {
		// A step graph (services, ops, Python, graphs, workflows), written as setWorkflowShape writes it.
		steps = { workflows: toSpecNodes(form.stages, measureStepId) as NonNullable<NewWorkflow["steps"]["workflows"]> };
	} else if (form.change === "steps" && dagIsEmpty(form.dagText)) {
		// Nothing drawn is no steps, never an empty graph saved as steps.
		if (!measured) throw new Error(EMPTY_STEPS_WORDS);
		steps = {};
	} else if (form.change === "steps") {
		if (!form.dagText?.trim()) throw new Error("The steps are empty");
		files.push({ path: dagPath(ids[0]), content: form.dagText.endsWith("\n") ? form.dagText : form.dagText + "\n" });
		steps = { dag: ids[0] };
	} else if (form.change === "code") {
		if (!form.codeText?.trim()) throw new Error("The code is empty");
		files.push({ path: codePath(ids[0]), content: form.codeText.endsWith("\n") ? form.codeText : form.codeText + "\n" });
		steps = { python: ids[0] };
	} else {
		if (!parent) throw new Error("A new workflow needs steps or code");
		steps = { ...parent.steps };
	}

	let node: SpecNode | undefined;
	let nodeId: string | undefined;
	const p = form.placement;
	if (p.mode === "new") {
		if (!parent) throw new Error("A new node goes under a workflow — pick one, or put it at the top");
		if (!p.title.trim()) throw new Error("Give the new node a name");
		nodeId = nodeIdFrom(p.title, [...spec.nodes.map((n) => n.id), ...taken, ...ids]);
		node = { id: nodeId, title: p.title.trim(), parent: parent.id };
	} else if (p.mode === "into") {
		if (!spec.nodes.some((n) => n.id === p.node)) throw new Error(`There is no node "${p.node}"`);
		nodeId = p.node;
	}

	const feedback = cleanFeedback(form.feedback);
	const compute = Object.fromEntries(Object.entries(form.compute).filter(([, v]) => v)) as { site?: string; gpu?: string };
	const entries: NewWorkflow[] = form.rows.map((r, i) => ({
		id: ids[i],
		...(r.title.trim() ? { title: r.title.trim() } : {}),
		...(parent ? { parent: parent.id } : {}),
		...(nodeId ? { node: nodeId } : {}),
		steps,
		inputs: inputsFrom(r.inputs, parent?.inputs),
		data: form.data.map((d) => d.trim()).filter(Boolean),
		compute,
		feedback,
	}));
	return { entries, files, node, ids };
}

// ── words ────────────────────────────────────────────────────────────────

/** The parent's definition, as lines a chat can read. */
export function definitionLines(w: SpecWorkflow): string[] {
	const steps = w.steps.workflows?.length ? `these steps, in order: ${chainStages(w.steps).map((st) => (st.module ? `measure "${st.use}" with the service ${st.module}` : st.use)).join(" → ")}` : w.steps.dag ? `the step graph ${dagPath(w.steps.dag)}` : w.steps.python ? `the Python step ${codePath(w.steps.python)}` : w.steps.skills?.length ? `the skills ${w.steps.skills.join(", ")}` : "no steps declared";
	const lines = [`Steps: ${steps}`];
	lines.push(`Inputs: ${Object.keys(w.inputs).length ? JSON.stringify(w.inputs) : "none"}`);
	lines.push(`Data: ${w.data.length ? w.data.join(", ") : "none"}`);
	const c = [w.compute.site && `site ${w.compute.site}`, w.compute.gpu && `GPU memory ${w.compute.gpu}`].filter(Boolean);
	lines.push(`Compute: ${c.length ? c.join(", ") : "the app's default"}`);
	lines.push(`Feedback: ${w.feedback.length ? w.feedback.map((f) => `${f.step} (${f.metrics.map((m) => `${m.name}, better ${m.better}${m.target != null ? `, aiming for ${m.target}` : ""}`).join("; ") || "no metrics"})`).join(" · ") : "none"}`);
	return lines;
}

/** The message "Describe it" puts in the chat composer. */
export function describePrompt(app: string, description: string, parent?: SpecWorkflow): string {
	const want = description.trim() || "(describe the change here)";
	if (!parent) {
		return [
			`Draft a new workflow for the app "${app}".`,
			`What it should do: ${want}`,
			"",
			`Write its steps, inputs, data, compute and feedback metrics, and put it on the New workflow canvas with draft_workflow for me to review and create — that is the only way to propose a workflow. It runs only when started by hand. Everything you need is here or readable with agent_get. ${HANDOFF_NO_SEARCH}`,
		].join("\n");
	}
	return [
		`Draft a new version of the workflow "${parent.id}" in the app "${app}" — a workflow made from it, with its own steps.`,
		"Its definition now:",
		...definitionLines(parent).map((l) => `- ${l}`),
		"",
		`The change I want: ${want}`,
		"",
		`Keep everything else the same. Read its steps first (agent_get the file above), then call draft_workflow with the WHOLE changed draft, a new title, and parent: "${parent.id}" — it opens on the New workflow canvas for me to review and create as a new version; that is the only way to propose one. It runs only when started by hand. ${HANDOFF_NO_SEARCH}`,
	].join("\n");
}

// ── a new workflow (the WorkflowSheet) ───────────────────────────────────

/** What a new workflow is called on screen: its title, else its id in words. */
export function newWorkflowName(id: string, title = ""): string {
	return title.trim() || loopLabel("", id.trim()) || "the new workflow";
}

/** The one sentence shown before saving. Nothing new runs on its own. */
export function createsSentence(name: string, appName: string): string {
	return `Creates \u2018${name}\u2019 in ${appName}. It runs only when you press Run.`;
}

/** The toast after a new workflow is saved. */
export function createdToast(name: string): string {
	return `Created ${name} \u2014 run it when you're ready`;
}

/** "or describe it in chat": what it asks. Never how often — it is created to run when pressed. */
// ── chat handoffs ────────────────────────────────────────────────────────
// Every place the UI hands the chat a job lives here, and each names the TOOL
// that does it (2026-12-03, "harden the chatbox as a control plane"). A prompt
// that asked for something "to approve" without one sent a chat searching the
// sandbox for ~60 steps until it died. Advice-only handoffs say the person will
// type the answer in themselves. All say not to search the filesystem.

/** The phrase every handoff ends with. */
export const HANDOFF_NO_SEARCH = "Start nothing, and don't search the filesystem.";

export function newWorkflowChatPrompt(appName: string): string {
	return `I'd like to add a new workflow to ${appName}. Ask me what it should do and how a result should be judged, `
		+ "then put the draft on the New workflow canvas with draft_workflow for me to review and create — that is the only way to propose one. "
		+ `It will be created to run only when I press Run. ${HANDOFF_NO_SEARCH}`;
}

/** "What should I run next?" from the graph's header. */
export function nextRunsChatPrompt(appName: string): string {
	return [
		`What should I run next in ${appName}? Look at each workflow's recent runs, their feedback metrics and the experiments first (workflow_get, the runs and experiments reads); cite run ids.`,
		"Then propose the next runs for my approval: new versions of a workflow as experiment cards with stage_proposals (only settings that workflow reads — its inputs), or a changed workflow with draft_workflow (parent: the workflow it's made from).",
		HANDOFF_NO_SEARCH,
	].join(" ");
}

/** The Goal tile's "ask the chat": advice the person types into the goal form. */
export function goalChatPrompt(goal?: string | null): string {
	const tail = `Answer in words — I'll fill in the goal form myself, so don't edit any file. ${HANDOFF_NO_SEARCH}`;
	return goal?.trim()
		? `Help me make this app's goal measurable: "${goal.trim()}". Suggest the metric it moves, whether higher or lower is better, any limits it must stay within, and a target. ${tail}`
		: `Help me set this app's goal: ask me what I'm trying to find out, then suggest a goal — a sentence, the metric, higher or lower is better, limits, a target. ${tail}`;
}

/** The unsaved New workflow draft, handed to the docked chat (2026-11-30: "the
 *  workflow creation — can chat with AI?"). Everything the form holds, in words,
 *  plus the steps file (capped); the chat advises tab by tab and saves nothing. */
export function draftChatPrompt(appName: string, d: {
	id: string; title: string; how: "steps" | "code" | string; stepsText: string;
	data: string[]; compute: { site?: string; gpu?: string }; metrics: Array<{ name: string; better?: string }>;
	goal?: string;
}): string {
	const cap = 3000;
	const steps = d.stepsText.trim();
	const lines = [
		`I'm making a new workflow in ${appName}. It isn't saved yet; here is the draft in the form:`,
		`- Name: ${d.title.trim() || d.id || "(none yet)"}${d.title.trim() && d.id ? ` (id ${d.id})` : ""}`,
		`- Goal: ${d.goal?.trim() || "(none yet)"}`,
		`- Steps: ${d.how === "code" ? "one Python step" : "a step graph"}${steps ? "" : " (empty so far)"}`,
		`- Data it reads: ${d.data.length ? d.data.join(", ") : "none picked"}`,
		`- Compute: ${d.compute.site ? `${d.compute.site}${d.compute.gpu ? `, ${d.compute.gpu}` : ""}` : "the app's default"}`,
		`- Feedback: ${d.metrics.length ? d.metrics.map((m) => `${m.name}${m.better ? ` (${m.better} is better)` : ""}`).join(", ") : "no metrics yet"}`,
	];
	if (steps) lines.push("", `The steps file${steps.length > cap ? ` (first ${cap} characters)` : ""}:`, "```" + (d.how === "code" ? "python" : "yaml"), steps.slice(0, cap), "```");
	lines.push(
		"",
		"Help me finish it: say briefly what's missing or wrong. Then give what to fill in as code blocks — each gets a \"Use in the form\" button that fills the form for me:",
		"1. the steps, as one ```yaml block (the whole steps file, in the same format as above);",
		"2. the rest, as one ```yaml block with only these keys: title, data (a list of this app's data ids), compute (site, gpu — or leave it out for the app's default), feedback (a list of {step, metrics: [{name, better: higher|lower}]}).",
		"Don't propose saving or run anything — I'll review the tabs and press Create myself.",
	);
	return lines.join("\n");
}

/** What the open canvas is, said first (2026-12-03, operator: "the chatbox
 *  should first focus on the opened page" — on Edit workflow → Umbrella check,
 *  asked to change a node, the chat kept redrafting a sunglass variant from
 *  earlier in the thread, because nothing said the canvas held the SAVED
 *  Umbrella check). */
export type OpenCanvas =
	| { mode: "edit"; id: string; title: string }
	| { mode: "variant"; of: string }
	| { mode: "new" };

export function openCanvasLine(c: OpenCanvas): string {
	if (c.mode === "edit") return `open: Edit workflow — the SAVED workflow "${c.id}" (${c.title}). Save replaces it, so a change asked for here is a change to it: keep its title and purpose, and set no parent.`;
	if (c.mode === "variant") return `open: New workflow — a new version of "${c.of}", not saved yet.`;
	return "open: New workflow — not saved yet.";
}

/** The open draft for the chat's context on every turn (context.workflow_draft):
 *  compact — the same facts as draftChatPrompt, without the request. */
export function draftSnapshotText(d: Parameters<typeof draftChatPrompt>[1], canvas: OpenCanvas = { mode: "new" }): string {
	const steps = d.stepsText.trim();
	return [
		openCanvasLine(canvas),
		`title: ${d.title.trim() || d.id || "(none yet)"}`,
		`goal: ${d.goal?.trim() || "none"}`,
		`data: ${d.data.length ? d.data.join(", ") : "none"}`,
		`compute: ${d.compute.site ? `${d.compute.site}${d.compute.gpu ? `, ${d.compute.gpu}` : ""}` : "app default"}`,
		`feedback: ${d.metrics.length ? d.metrics.map((m) => `${m.name} (${m.better ?? "higher"})`).join(", ") : "none"}`,
		`steps (${d.how === "code" ? "python" : "step graph"}):`,
		steps.slice(0, 5000) || "(empty)",
	].join("\n");
}

// ── a chain of workflows ("Chain other workflows") ───────────────────────

/** One step being built: which workflow (or, for a MEASURE step, its step id),
 *  and its inputs as editable rows. A measure step also carries its service
 *  (`module`, the name the spec writes) and what the service says about itself. */
export interface ChainRow {
	use: string; inputs: InputRow[];
	module?: string;
	service?: { title: string; by: string; metrics: Array<{ name: string; better: "higher" | "lower" }> };
	/** A measure step: the service's own starting values — an edited input keeps its type ("9.2" stays text). */
	starts?: Record<string, unknown>;
}

/** A measure step for `service`, with the service's own starting inputs, and a
 *  step id unique among `rows` (simulate, simulate_2, …). */
export function measureRowFor(service: { ref: string; title: string; by: string; inputs: Array<{ name: string; start: unknown }>; metrics: Array<{ name: string; better: "higher" | "lower" }> }, rows: ChainRow[]): ChainRow {
	const base = measureStepId(service.ref).toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "measure";
	const taken = new Set(rows.map((r) => r.use));
	let id = base;
	for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
	const start = Object.fromEntries(service.inputs.filter((i) => i.start !== "" && i.start != null).map((i) => [i.name, i.start]));
	return { use: id, module: service.ref, inputs: inputRowsFrom(start), starts: start, service: { title: service.title, by: service.by, metrics: service.metrics } };
}

export interface ChainForm {
	id: string;
	title: string;
	stages: ChainRow[];
	feedback: FeedbackStep[];
	placement: Exclude<Placement, { mode: "new" }>;
}

/** The workflows a chain can use: the app's own, not housekeeping ones. */
export function chainable(spec: AppSpec): SpecWorkflow[] {
	return spec.workflows.filter((w) => !w.helper);
}

/** A stage as first added: the workflow's own inputs, ready to change. */
export function chainRowFor(w: SpecWorkflow): ChainRow {
	return { use: w.id, inputs: inputRowsFrom(w.inputs) };
}

/**
 * Rows → the stage as written in the spec. Only inputs that differ from the
 * workflow's own are kept (the rest are its defaults anyway), so an unchanged
 * stage is just its id.
 */
export function chainStageFrom(row: ChainRow, w?: SpecWorkflow): ChainStage {
	if (row.module) {
		const inputs = inputsFrom(row.inputs, row.starts ?? {});
		return { module: row.module, ...(row.use && row.use !== measureStepId(row.module) ? { id: row.use } : {}), ...(Object.keys(inputs).length ? { inputs } : {}) };
	}
	const own = w?.inputs ?? {};
	const all = inputsFrom(row.inputs, own);
	const changed = Object.fromEntries(Object.entries(all).filter(([k, v]) => !(k in own) || JSON.stringify(own[k]) !== JSON.stringify(v)));
	return Object.keys(changed).length ? { use: row.use, inputs: changed } : row.use;
}

/** The feedback a workflow of steps starts with: one step per MEASURE step (its
 *  id, its service, the metrics the service declares — where a gate on that
 *  measurement goes), then the last workflow step's own (copied, so edits don't leak). */
export function chainFeedback(spec: AppSpec, stages: ChainRow[]): FeedbackStep[] {
	const measures: FeedbackStep[] = stages.filter((r) => r.module).map((r) => ({
		step: r.use, service: r.module, metrics: (r.service?.metrics ?? []).map((m) => ({ ...m })),
	}));
	const lastWf = [...stages].reverse().find((r) => !r.module);
	const last = spec.workflows.find((w) => w.id === lastWf?.use);
	const own = (last?.feedback ?? []).map((f) => ({ step: f.step, ...(f.service ? { service: f.service } : {}), ...(f.gate ? { gate: f.gate } : {}), metrics: f.metrics.map((m) => ({ ...m })) }));
	return [...measures, ...own.filter((f) => !measures.some((m) => m.step === f.step))];
}

/**
 * What flows from stage n-1 to stage n, in words. The engine hands stage n the
 * previous stage's metrics as `prev_<metric>` inputs — but only the ones stage
 * n declares (code can also read them all from LUMID_PREV_METRICS). `uses`
 * names the prev_ inputs the next workflow declares: those are connected.
 */
export function passesOn(prev: SpecWorkflow | undefined, next: SpecWorkflow | undefined, n: number): { line: string; inputs: string[]; uses: string[] } {
	const metrics = [...new Set((prev?.feedback ?? []).flatMap((f) => f.metrics.map((m) => m.name)))];
	return passesOnWords(metrics, { declared: Object.keys(next?.inputs ?? {}) }, n);
}

const PREV_REF = /\{\{\s*prev\.([A-Za-z0-9_]+)\s*\}\}/g;

/** The same line for the rows of "Steps in order", where a step may be a
 *  measurement: its results are the service's metrics, and a measure step takes
 *  the step before's as `{{ prev.<metric> }}` in an input (a workflow step gets
 *  them as `prev_<metric>` inputs). */
export function passesOnRow(prev: ChainRow, next: ChainRow, n: number, spec: AppSpec): { line: string; inputs: string[]; uses: string[] } {
	const byId = new Map(spec.workflows.map((w) => [w.id, w]));
	const metrics = prev.module
		? [...new Set((prev.service?.metrics ?? []).map((m) => m.name))]
		: [...new Set((byId.get(prev.use)?.feedback ?? []).flatMap((f) => f.metrics.map((m) => m.name)))];
	if (next.module) {
		const refs = [...new Set(next.inputs.flatMap((r) => [...r.value.matchAll(PREV_REF)].map((m) => m[1])))];
		return passesOnWords(metrics, { refs }, n);
	}
	return passesOnWords(metrics, { declared: next.inputs.map((r) => r.key).concat(Object.keys(byId.get(next.use)?.inputs ?? {})) }, n);
}

function passesOnWords(metrics: string[], next: { declared?: string[]; refs?: string[] }, n: number): { line: string; inputs: string[]; uses: string[] } {
	const names = metrics.map((m) => humanMetric(m).label).join(", ");
	if (next.refs) {
		const inputs = metrics.map((m) => `{{ prev.${m} }}`);
		const uses = next.refs.filter((r) => metrics.includes(r) || !metrics.length).map((r) => `{{ prev.${r} }}`);
		const line = metrics.length
			? `Step ${n} can use step ${n - 1}'s results in an input: ${inputs.join(", ")}`
			: `Step ${n} runs after step ${n - 1}`;
		return { line, inputs, uses };
	}
	const inputs = metrics.map((m) => `prev_${m}`);
	const declared = [...new Set((next.declared ?? []).filter((k) => k.startsWith("prev_")))];
	const uses = declared.filter((k) => inputs.includes(k) || !metrics.length);
	const line = metrics.length
		? `Step ${n} can use step ${n - 1}'s results (${names}) as ${inputs.join(", ")}`
		: `Step ${n} runs after step ${n - 1} and can read its results`;
	return { line, inputs, uses };
}

/** Turn the chain form into addWorkflows' arguments. Throws a sentence. */
export function buildChain(form: ChainForm, spec: AppSpec): BuiltVariants {
	const id = form.id.trim();
	const why = idProblem(id, spec.workflows.map((w) => w.id));
	if (why) throw new Error(why);
	if (!form.stages.length) throw new Error("Add the first step");
	const byId = new Map(spec.workflows.map((w) => [w.id, w]));
	const stepIds = form.stages.map((r) => r.use);
	const twice = stepIds.find((x, i) => stepIds.indexOf(x) !== i);
	if (twice && form.stages.some((r) => r.use === twice && r.module)) throw new Error(`Two steps are both called "${twice}"`);
	const workflows = form.stages.map((row, i) => {
		if (row.module) {
			try {
				return chainStageFrom(row);
			} catch (e) {
				throw new Error(`Step ${i + 1} (${row.service?.title ?? row.use}): ${(e as Error).message}`);
			}
		}
		const w = byId.get(row.use);
		if (!w) throw new Error(`Step ${i + 1}: there is no workflow "${row.use}" any more`);
		try {
			return chainStageFrom(row, w);
		} catch (e) {
			throw new Error(`Step ${i + 1} (${newWorkflowName(w.id, w.title)}): ${(e as Error).message}`);
		}
	});
	const p = form.placement;
	if (p.mode === "into" && !spec.nodes.some((n) => n.id === p.node)) throw new Error(`There is no node "${p.node}"`);
	const entry: NewWorkflow = {
		id,
		...(form.title.trim() ? { title: form.title.trim() } : {}),
		...(p.mode === "into" ? { node: p.node } : {}),
		steps: { workflows },
		feedback: cleanFeedback(form.feedback),
	};
	return { entries: [entry], files: [], ids: [id] };
}

/**
 * Whether "Chain other workflows" is offered. The engine that runs a chain is
 * not live everywhere yet: it shows when the browser opted in
 * (localStorage lumid:chain-workflows = 1) or the app already has a chain.
 */
export function chainEnabled(spec: AppSpec, optedIn: boolean): boolean {
	return optedIn || spec.workflows.some((w) => (w.steps.workflows?.length ?? 0) > 0);
}

/** A failed save in words. 409 survives useAppGraph's one retry only when the spec keeps moving. */
export function saveErrorWords(e: unknown): string {
	const status = (e as { status?: number })?.status;
	const msg = e instanceof Error ? e.message : String(e ?? "");
	if (status === 409 || /\b409\b/.test(msg)) return "The spec changed — try again.";
	if (status === 401) return "You're signed out — sign in and try again.";
	if (status === 403) return "Only the app's owner can change it (and only admins can save code).";
	if (status === 413) return "The files are too big to save.";
	if (status && status >= 500) return `The server couldn't save it (HTTP ${status}) — try again.`;
	// The browser's own words for a request that got no answer at all.
	if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) return "Couldn't reach lum.id, so nothing was saved — try again in a moment.";
	return msg || "Couldn't save the spec.";
}

// ── picked data → start steps on the graph ────────────────────────────────
// 2026-11-30, operator: "when picking the data (if using any), should see those
// nodes in the steps canvas as a start". Each data set the workflow reads gets a
// step at the start of the graph that reads it: a warehouse table → a
// DataRetrievalOp query; a data set saved in the app → a DataOp with its rows
// (up to 200, inline). Unpicking removes the step it added — never one the
// person or the chat wrote.

export interface DataStepSource { id: string; source?: string; rows?: Record<string, unknown>[] }

export const dataStepId = (id: string) => (/^[A-Za-z]/.test(id) ? id : `d_${id}`).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 48);

function dataStepFor(d: DataStepSource): Record<string, unknown> {
	const q = (template: string) => ({ id: dataStepId(d.id), op: "DataRetrievalOp", data_spec: { type: "lumid", mode: "sql", template, output_format: "jsonl" } });
	// A wildcard link (the whole warehouse, or every table in a schema) starts by listing what it covers.
	if (/^warehouse:[a-z0-9-]+\/\*$/.test(d.source ?? "")) return q("SELECT table_schema, table_name FROM information_schema.tables ORDER BY 1, 2");
	const wh = /^warehouse:([a-z0-9-]+)\/([^.]+)\.(.+)$/.exec(d.source ?? "");
	if (wh && wh[3] === "*") return q(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${wh[2].replace(/'/g, "''")}' ORDER BY 1`);
	if (wh) return q(`SELECT * FROM ${wh[2]}.${wh[3]} LIMIT 1000`);
	// Lumilake takes DataOp data as a list of strings ("requires 'data: list[str]'"): one JSON text per row.
	return { id: dataStepId(d.id), op: "DataOp", data: (d.rows ?? []).slice(0, 200).map((r) => JSON.stringify(r)) };
}

/** Add a read step for each newly picked data set, drop the ones this added for unpicked sets. */
export function syncDataSteps(dagText: string, picked: DataStepSource[], added: string[]): { text: string; added: string[] } {
	const doc = parseYamlDocument(dagText || "ops: []\n");
	let ops = doc.get("ops") as YAMLSeq | undefined;
	if (!isSeq(ops)) { doc.set("ops", doc.createNode([])); ops = doc.get("ops") as YAMLSeq; }
	const ids = () => (ops!.items as unknown[]).map((n) => String((n as { get?: (k: string) => unknown })?.get?.("id") ?? ""));
	const want = new Set(picked.map((p) => dataStepId(p.id)));
	const nextAdded: string[] = [];
	// drop steps we added whose data was unpicked
	for (const a of added) {
		if (want.has(a)) { nextAdded.push(a); continue; }
		const i = ids().indexOf(a);
		if (i >= 0) ops.items.splice(i, 1);
	}
	// add a start step for each picked set that has none yet (in pick order, at the top)
	let at = 0;
	for (const p of picked) {
		const sid = dataStepId(p.id);
		if (ids().includes(sid)) { if (added.includes(sid) && !nextAdded.includes(sid)) nextAdded.push(sid); continue; }
		ops.items.splice(at++, 0, doc.createNode(dataStepFor(p)));
		nextAdded.push(sid);
	}
	return { text: String(doc), added: nextAdded };
}

// ── a new experiment (TrySetups) ─────────────────────────────────────────

/**
 * Whether an experiment on a workflow of this shape must name its data. The
 * scheduler waives the dataset for a step graph (it runs the same declared
 * graph each time, so its runs ARE the population — LumidOS
 * COMPUTE_GRAPH_ENGINES); the form demanded one anyway and blocked every
 * experiment on a workflow that fetches its own data (2026-12-03).
 */
export function experimentNeedsData(kind: string, stages: Array<{ module?: string; op?: unknown; python?: unknown; dag?: unknown }> = []): boolean {
	// A step graph names its own inputs; a service step is called with its own
	// inputs (its versions vary those), so neither needs a dataset. Nor does a
	// chain made only of service steps (Workload → Hardware → Compose, 2026-12-07:
	// a fresh one was refused "names no data", an older app got its unrelated
	// first dataset).
	// The same for every node of one step graph that is not another workflow —
	// an LLM / Lumilake op, a Python command, a drawn graph (2026-12-09: GPU
	// check's Ask step, an op, made every new experiment carry the app's
	// unrelated first dataset, "places").
	const ownInputs = (s: { module?: string; op?: unknown; python?: unknown; dag?: unknown }) =>
		!!s.module?.trim() || s.op != null || s.python != null || s.dag != null;
	if (kind === "chain" && stages.length > 0 && stages.every(ownInputs)) return false;
	return kind !== "dag" && kind !== "module";
}

/**
 * What an experiment can be judged on: the workflow's declared feedback
 * metrics first, then the numbers its last run reported (a yes/no reads as
 * 1/0, so it compares too). A workflow that declares none no longer leaves the
 * field as a bare "a metric name" box.
 */
export function experimentMetricChoices(
	declared: Array<{ name: string; better: "higher" | "lower" }>,
	lastRun: Record<string, unknown> | null | undefined,
): Array<{ name: string; better: "higher" | "lower"; from: "feedback" | "last run" }> {
	const out: Array<{ name: string; better: "higher" | "lower"; from: "feedback" | "last run" }> = declared.map((m) => ({ ...m, from: "feedback" }));
	const seen = new Set(out.map((m) => m.name));
	for (const [k, v] of Object.entries(lastRun ?? {})) {
		if (seen.has(k) || k === "args" || k.startsWith("_")) continue;
		if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) {
			out.push({ name: k, better: "higher", from: "last run" });
			seen.add(k);
		}
	}
	return out;
}

/** The chat's version of New experiment: what the person filled in, and the
 *  two tools that do it — draft_workflow when the workflow can't vary that
 *  setting yet, then stage_proposals for the approval card. Naming them is the
 *  point: "stage it as a proposal" with no tool sent a chat searching the
 *  filesystem for ~60 steps (2026-12-03). */
export function experimentChatPrompt(o: {
	app: string; workflow: string; label: string; inputs: string[];
	question?: string; vary?: string; values?: string[]; metric?: string;
	/** Where its steps are (workflows/<id>.yaml): named, because a chat that
	 *  had to guess found nothing and rebuilt the workflow from scratch. */
	stepsFile?: string | null;
}): string {
	const has = (s?: string) => !!s && s.trim().length > 0;
	const lines = [`Set up an experiment on the workflow "${o.workflow}" (${o.label}) in the app "${o.app}".`];
	if (has(o.question)) lines.push(`The question: ${o.question!.trim()}`);
	lines.push(`Vary: ${has(o.vary) ? o.vary : "the setting that answers the question"}${o.values?.length ? ` — values: ${o.values.join(", ")}` : ""}`);
	lines.push(`Judged on: ${has(o.metric) ? o.metric : "a number its runs already report — read its last run first"}`);
	lines.push(o.inputs.length
		? `It can vary these inputs today: ${o.inputs.join(", ")}.`
		: "It has no inputs today, so every version would run the same.");
	if (o.stepsFile) lines.push(`Its steps are in ${o.stepsFile} — read that file with agent_get first, and change it rather than starting over.`);
	lines.push("");
	lines.push(`If it doesn't read that setting yet, call draft_workflow with the WHOLE changed draft and parent: "${o.workflow}" — the setting in inputs with a default, and any web address using {name} — then tell me to create it. Then propose the experiment with stage_proposals (kind "arms", one arm per value, dispatched to the workflow that reads the setting) so it shows as a card for me to approve. ${HANDOFF_NO_SEARCH}`);
	return lines.join("\n");
}

/** The Edit panel for a workflow written in the older `loops:` format: why it
 *  edits as text, in a sentence (2026-12-05). */
export function legacyEditWords(title: string): string {
	return `${title} is written in the app's older format, so the canvas can't open it. Change it as text, or ask the chat.`;
}

/** What "Ask the chat to change it" pre-fills for an older-format workflow: the
 *  chat proposes the spec edit for approval; nothing is saved or run unasked. */
export function legacyEditChatPrompt(title: string, id: string): string {
	return `I want to change the workflow "${title}" (its entry "${id}" in this app's spec, written in the older loops: format). Read its entry first, ask me what to change, then propose the edit to the spec for my approval. Don't run it. ${HANDOFF_NO_SEARCH}`;
}
