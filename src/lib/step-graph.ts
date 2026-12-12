// step-graph — a workflow's steps as ONE graph (2026-12-09, round 11, operator:
// "the previous free dag construction has gone; like add a node, specify which
// type and details"; "also need to change node type"; "learn from n8n style to
// construct DAG"; "'draw a step graph' and 'write a python step' can consolidate
// into the same procedure").
//
// `steps.workflows` items are NODES; the form gives the type (LumidOS #217,
// identity #272 — the runtimes walk exactly this):
//   {module: <service>, id?}           a service, measured through /me/measure
//   <id> | {use: <id>}                 another workflow of this app
//   {op: {op: LLMChatOp, ...}, id}     one Lumilake op
//   {python: <command>, id}            commands/<command>.py run(**inputs)
//   {dag: <file>, id}                  a whole drawn step graph
// Each may carry `needs` (its parents; absent = the node listed before it, so an
// old chain reads as before; [] = a root), `timeout_s` (1–3600, not on `use`),
// `retries` (0–3) and `on_failure` (stop | skip | continue).
//
// In the editor every node carries explicit `needs` (`withNeeds`) and the list is
// kept in run order (`topo`); `toSpecNodes` writes `needs` back only where it
// differs from "the node before", so an untouched chain saves byte for byte.
// Pure functions only — the editor applies what they return.

export type StageKind = "service" | "op" | "python" | "graph" | "workflow";
export type OnFailure = "stop" | "skip" | "continue";

/** One node. `use` is its id (for a `workflow` node, the workflow it runs). */
export interface Stage {
	use: string;
	inputs: Record<string, unknown>;
	module?: string;
	op?: Record<string, unknown>;
	python?: string;
	dag?: string;
	needs?: string[];
	timeout_s?: number;
	retries?: number;
	on_failure?: OnFailure;
}

export const ON_FAILURE: OnFailure[] = ["stop", "skip", "continue"];
/** The Lumilake ops a node may be: the ones Lumilake runs as a graph's only op
 *  (LumidOS spec_v2.NODE_OPS — a lone FormatOp/MessageOp/DataOp is refused). */
export const NODE_OPS = ["LLMChatOp", "LLMVisionOp", "LLMCompletionOp", "ClassificationOp", "EmbeddingOp", "ImageGenerationOp", "DataRetrievalOp"] as const;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const PY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** A reference anywhere in a value (LumidOS spec_v2.REF_IN_TEXT): {{ prev.x }},
 *  {{ args.x }}, {{ steps.<id>.x }} or {{ steps.<id> }} (all of that step's results).
 *  Text may hold several: an LLM step's prompt reads "Summary of {{ steps.simulate }}". */
const REF_IN = /\{\{\s*(prev|args|steps\.[A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_]+))?\s*\}\}/g;
/** Every reference in a value: [source, name?] ("steps.workload", "requests"). */
export function refsIn(v: unknown): Array<[string, string | undefined]> {
	if (typeof v !== "string" || !v.includes("{{")) return [];
	return [...v.matchAll(REF_IN)].map((m) => [m[1], m[2]]);
}
const STEP_REF = /^\{\{\s*steps\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)\s*\}\}$/;

export function stageKind(st: Pick<Stage, "module" | "op" | "python" | "dag">): StageKind {
	if (st.module !== undefined) return "service";
	if (st.op !== undefined) return "op";
	if (st.python !== undefined) return "python";
	if (st.dag !== undefined) return "graph";
	return "workflow";
}

/** Each node's parents by id: its needs, else the node listed before it. */
export function parentsOf(stages: Stage[]): Map<string, string[]> {
	const out = new Map<string, string[]>();
	stages.forEach((st, i) => out.set(st.use, st.needs ? [...st.needs] : i ? [stages[i - 1].use] : []));
	return out;
}

/** The parents a node names that are not nodes: the measurement's step id
 *  (2026-12-09 — a step that runs after the measurement, e.g. "Summarize the run",
 *  needs it; LumidOS #218 runs it after the measurement). */
export function outerParents(stages: Stage[]): Set<string> {
	const ids = new Set(stages.map((s) => s.use));
	return new Set([...parentsOf(stages).values()].flat().filter((x) => !ids.has(x)));
}

/** The nodes that run AFTER the measurement: those that need its id, and every
 *  node that needs one of those (LumidOS spec_v2.measured_after). */
export function afterMeasure(stages: Stage[]): Set<string> {
	const outer = outerParents(stages);
	const after = new Set<string>();
	if (!outer.size) return after;
	const p = parentsOf(stages);
	for (let changed = true; changed;) {
		changed = false;
		for (const st of stages) {
			if (!after.has(st.use) && (p.get(st.use) ?? []).some((x) => outer.has(x) || after.has(x))) { after.add(st.use); changed = true; }
		}
	}
	return after;
}

/** Every node with its parents written out (the editor's form). */
export function withNeeds(stages: Stage[]): Stage[] {
	const p = parentsOf(stages);
	return stages.map((st) => ({ ...st, needs: p.get(st.use) ?? [] }));
}

/** Run order: every parent first, else the order written (stable); the nodes
 *  after the measurement come after every other node. Null on a circle. A parent
 *  that is not a node is the measurement (graphProblems says when it isn't). */
export function topo(stages: Stage[]): Stage[] | null {
	const p = parentsOf(stages);
	const ids = new Set(stages.map((s) => s.use));
	const after = afterMeasure(stages);
	const before = stages.filter((s) => !after.has(s.use)).map((s) => s.use);
	const done = new Set<string>();
	const out: Stage[] = [];
	while (out.length < stages.length) {
		const next = stages.find((s) => !done.has(s.use)
			&& (p.get(s.use) ?? []).every((x) => done.has(x) || !ids.has(x))
			&& (!after.has(s.use) || before.every((b) => done.has(b))));
		if (!next) return null;
		done.add(next.use);
		out.push(next);
	}
	return out;
}

/** A node's ancestors (parents, their parents, …). A node after the measurement
 *  also runs after every node before it, and after the measurement itself (its id
 *  is in the set, so {{ steps.<measurement> }} reads hold). */
export function ancestors(stages: Stage[], id: string): Set<string> {
	const p = parentsOf(stages);
	const acc = new Set<string>();
	const walk = (x: string) => { for (const y of p.get(x) ?? []) if (!acc.has(y)) { acc.add(y); walk(y); } };
	walk(id);
	const after = afterMeasure(stages);
	if (after.has(id)) {
		for (const st of stages) if (!after.has(st.use)) acc.add(st.use);
		for (const m of outerParents(stages)) acc.add(m);
	}
	return acc;
}

/** The nodes downstream of `id`. */
export function descendants(stages: Stage[], id: string): Set<string> {
	return new Set(stages.filter((s) => ancestors(stages, s.use).has(id)).map((s) => s.use));
}

/** The nodes no other node needs, in order (they feed the measurement); a node
 *  after the measurement never does. */
export function sinks(stages: Stage[]): string[] {
	const after = afterMeasure(stages);
	const used = new Set([...parentsOf(stages).entries()].filter(([id]) => !after.has(id)).flatMap(([, ps]) => ps));
	return stages.map((s) => s.use).filter((id) => !used.has(id) && !after.has(id));
}

/** The nodes with no parent (Data and Inputs feed them). */
export function roots(stages: Stage[]): string[] {
	const p = parentsOf(stages);
	return stages.map((s) => s.use).filter((id) => !(p.get(id) ?? []).length);
}

/** Whether any node says who it needs, i.e. the steps are not a plain line. */
export function isBranched(stages: Stage[]): boolean {
	const line = stages.every((st, i) => !st.needs || JSON.stringify(st.needs) === JSON.stringify(i ? [stages[i - 1].use] : []));
	return !line;
}

const ordered = (stages: Stage[]): Stage[] => topo(stages) ?? stages;

/** `from` → `to`: `to` runs after `from`. Refused (in words) when it would make a circle. */
export function connect(stages: Stage[], from: string, to: string): { stages: Stage[]; error?: string } {
	const s = withNeeds(stages);
	if (from === to) return { stages, error: "A step can't wait on itself." };
	if (!s.some((x) => x.use === from) || !s.some((x) => x.use === to)) return { stages };
	if (ancestors(s, from).has(to)) return { stages, error: "That would make the steps wait on each other in a circle." };
	const next = s.map((x) => (x.use === to && !x.needs!.includes(from) ? { ...x, needs: [...x.needs!, from] } : x));
	return { stages: ordered(next) };
}

/** Undo one link; references across it that no longer hold are dropped. */
export function disconnect(stages: Stage[], from: string, to: string): { stages: Stage[]; dropped: string[] } {
	const next = withNeeds(stages).map((x) => (x.use === to ? { ...x, needs: x.needs!.filter((n) => n !== from) } : x));
	return fixStepRefs(ordered(next));
}

/** Set a node's parents outright (the side panel's "Runs after"). */
export function setNeeds(stages: Stage[], id: string, needs: string[]): { stages: Stage[]; dropped: string[]; error?: string } {
	const s = withNeeds(stages);
	const down = descendants(s, id);
	const bad = needs.find((n) => n === id || down.has(n));
	if (bad) return { stages, dropped: [], error: "That would make the steps wait on each other in a circle." };
	return fixStepRefs(ordered(s.map((x) => (x.use === id ? { ...x, needs: [...needs] } : x))));
}

/** A free id for a new node: "explain", "explain_2", … */
export function freeId(stages: Stage[], base: string, taken: string[] = []): string {
	const used = new Set([...stages.map((s) => s.use), ...taken]);
	const b = (base.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "step").slice(0, 40);
	const start = /^[a-z0-9]/.test(b) ? b : `s_${b}`;
	let id = start;
	for (let n = 2; used.has(id); n++) id = `${start}_${n}`;
	return id;
}

/** Add a node: after `parent` (a child of it), or — with none — after the last
 *  node (or as the first root). `before`: put it on the link parent → before. */
export function addNode(stages: Stage[], node: Stage, at: { parent?: string | null; before?: string | null } = {}): Stage[] {
	const s = withNeeds(stages);
	const parent = at.parent === undefined ? s[s.length - 1]?.use ?? null : at.parent;
	const added: Stage = { ...node, needs: parent ? [parent] : [] };
	const next = s.map((x) => {
		if (!at.before || x.use !== at.before) return x;
		const kept = parent ? x.needs!.filter((n) => n !== parent) : x.needs!;
		return { ...x, needs: [...kept, added.use] };
	});
	const i = at.before ? next.findIndex((x) => x.use === at.before) : -1;
	const list = i >= 0 ? [...next.slice(0, i), added, ...next.slice(i)] : [...next, added];
	return ordered(list);
}

/** Remove a node; what ran after it now runs after its parents (the line stays
 *  joined). References to it are dropped, and said. */
export function removeNode(stages: Stage[], id: string): { stages: Stage[]; dropped: string[] } {
	const s = withNeeds(stages);
	const gone = s.find((x) => x.use === id);
	if (!gone) return { stages, dropped: [] };
	const next = s.filter((x) => x.use !== id).map((x) => (x.needs!.includes(id)
		? { ...x, needs: [...new Set(x.needs!.flatMap((n) => (n === id ? gone.needs! : [n])))] }
		: x));
	return fixStepRefs(ordered(next));
}

/** Change a node's type in place: it keeps its id, links and settings ("When it
 *  runs"); its inputs stay when `keepInput` says the new type reads that name.
 *  Returns the inputs it dropped. A `use:` node takes no timeout, so that goes. */
export function changeKind(stages: Stage[], id: string, to: Omit<Stage, "use" | "inputs" | "needs" | "timeout_s" | "retries" | "on_failure"> & { inputs?: Record<string, unknown> },
	keepInput: (name: string) => boolean = () => true): { stages: Stage[]; dropped: string[] } {
	const dropped: string[] = [];
	const next = stages.map((x) => {
		if (x.use !== id) return x;
		const inputs: Record<string, unknown> = { ...(to.inputs ?? {}) };
		for (const [k, v] of Object.entries(x.inputs)) {
			if (k in inputs) continue;
			if (keepInput(k)) inputs[k] = v; else dropped.push(`${id}.${k}`);
		}
		const kept: Stage = { use: x.use, inputs, ...(x.needs ? { needs: x.needs } : {}), ...(x.retries !== undefined ? { retries: x.retries } : {}), ...(x.on_failure ? { on_failure: x.on_failure } : {}) };
		if (x.timeout_s !== undefined && to.module === undefined && to.op === undefined && to.python === undefined && to.dag === undefined) dropped.push(`${id}.timeout`);
		else if (x.timeout_s !== undefined) kept.timeout_s = x.timeout_s;
		for (const k of ["module", "op", "python", "dag"] as const) if (to[k] !== undefined) (kept as unknown as Record<string, unknown>)[k] = to[k];
		return kept;
	});
	return { stages: next, dropped };
}

/** Rename a node's id; every reference (inside text too) and link follows. */
export function renameNode(stages: Stage[], from: string, to: string): Stage[] {
	const re = new RegExp(`(\\{\\{\\s*steps\\.)${from.replace(/[-]/g, "\\-")}((?:\\.[A-Za-z0-9_]+)?\\s*\\}\\})`, "g");
	return stages.map((x) => ({
		...x,
		use: x.use === from ? to : x.use,
		...(x.needs ? { needs: x.needs.map((n) => (n === from ? to : n)) } : {}),
		inputs: Object.fromEntries(Object.entries(x.inputs).map(([k, v]) => [k, typeof v === "string" && v.includes("{{") ? v.replace(re, `$1${to}$2`) : v])),
	}));
}

/** Drop every `{{ steps.<id>.x }}` that no longer points at an ANCESTOR. */
export function fixStepRefs(stages: Stage[]): { stages: Stage[]; dropped: string[] } {
	const dropped: string[] = [];
	const out = stages.map((st) => {
		const up = ancestors(stages, st.use);
		const inputs: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(st.inputs)) {
			const m = typeof v === "string" ? v.trim().match(STEP_REF) : null;
			if (m && !up.has(m[1])) { dropped.push(`${st.use}.${k}`); continue; }
			inputs[k] = v;
		}
		return { ...st, inputs };
	});
	return { stages: out, dropped };
}

type SpecNode = string | Record<string, unknown>;

/** The nodes as `steps.workflows` writes them: in run order, `needs` only where it
 *  isn't "the node before", settings only when set. An old chain comes out as it went in. */
/** A draft file name for a new Python / step-graph node that no other step in the editor holds yet.
 * A new node is always called `code` (or `steps`) until it is renamed, so after the first one is renamed the
 * next gets the same `<workflow>_code` — and the editor, which keeps one draft text per file, made the two
 * steps share it: the second step's code replaced the first's, and Save wrote it under both names
 * (2026-12-12). `taken` = every python/dag name in the editor and every draft file's name. */
export function freeFileName(base: string, taken: Iterable<string>): string {
	const used = new Set(taken);
	if (!used.has(base)) return base;
	for (let n = 2; ; n++) if (!used.has(`${base}_${n}`)) return `${base}_${n}`;
}

export function toSpecNodes(stages: Stage[], defaultId: (module: string) => string): SpecNode[] {
	const list = ordered(stages);
	return list.map((st, i) => {
		const kind = stageKind(st);
		const o: Record<string, unknown> = {};
		if (kind === "service") {
			o.module = st.module;
			if (st.use && st.use !== defaultId(st.module ?? "")) o.id = st.use;
		} else if (kind === "op") { o.id = st.use; o.op = st.op; }
		else if (kind === "python") { o.id = st.use; o.python = st.python; }
		else if (kind === "graph") { o.id = st.use; o.dag = st.dag; }
		else o.use = st.use;
		if (Object.keys(st.inputs).length) o.inputs = st.inputs;
		const line = i ? [list[i - 1].use] : [];
		if (st.needs && JSON.stringify(st.needs) !== JSON.stringify(line)) o.needs = st.needs;
		if (st.timeout_s !== undefined && kind !== "workflow") o.timeout_s = st.timeout_s;
		if (st.retries !== undefined && st.retries > 0) o.retries = st.retries;
		if (st.on_failure && st.on_failure !== "stop") o.on_failure = st.on_failure;
		return kind === "workflow" && Object.keys(o).length === 1 ? st.use : o;
	});
}

/** An Ask step (a chat model) and what it is told: the instructions (its system
 *  message) and what it reads (`inputs.prompt`, the user message "prompt"). */
export function askParts(st: Pick<Stage, "op" | "inputs">): { what: string; reads: string } {
	const msgs = Array.isArray(st.op?.messages) ? (st.op!.messages as Array<{ role?: string; content?: unknown }>) : [];
	const what = msgs.filter((m) => m?.role === "system").map((m) => String(m.content ?? "")).join("\n");
	const prompt = st.inputs?.prompt;
	const reads = typeof prompt === "string" ? prompt : msgs.filter((m) => m?.role === "user").map((m) => String(m.content ?? "")).join("\n").trim();
	return { what, reads };
}

/** An Ask step told `what` and reading `reads`: the system message, then the user
 *  message "prompt" — the op's input of that name (LumidOS _run_op_stage). */
export function setAsk(st: Stage, what: string, reads: string): Stage {
	const others = (Array.isArray(st.op?.messages) ? (st.op!.messages as Array<{ role?: string }>) : []).filter((m) => m?.role !== "system" && m?.role !== "user");
	const messages = [...(what.trim() ? [{ role: "system", content: what }] : []), ...others, { role: "user", content: "prompt" }];
	const inputs: Record<string, unknown> = { ...st.inputs, prompt: reads };
	return { ...st, op: { ...(st.op ?? { op: "LLMChatOp" }), messages }, inputs };
}

/** Whether an Ask step has nothing to go on: no instructions and nothing it reads. */
export function askIsEmpty(st: Stage): boolean {
	if (String(st.op?.op ?? "") !== "LLMChatOp") return false;
	const { what, reads } = askParts(st);
	const fed = Object.values(st.inputs).some((v) => v != null && String(v).trim() !== "");
	return !what.trim() && !fed && !(reads.trim() && !(reads.trim() in st.inputs));
}

/** What the runtime would refuse, said before Save (LumidOS spec_v2.chain_graph_errors).
 *  `measures`: the measurement's step ids, which a step may run after. */
export function graphProblems(stages: Stage[], measures: string[] = []): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const st of stages) {
		const kind = stageKind(st);
		const name = st.use || "a step";
		if (seen.has(st.use)) out.push(`Two steps are called ${st.use}; give each its own name.`);
		seen.add(st.use);
		if (kind !== "workflow" && kind !== "service" && !SLUG.test(st.use)) out.push(`${name}: its name is lower-case letters, digits, _ and - (e.g. explain).`);
		if (kind === "op" && !NODE_OPS.includes(String(st.op?.op ?? "") as (typeof NODE_OPS)[number])) out.push(`${name}: ${String(st.op?.op ?? "this op")} can't run as a step on its own.`);
		if (kind === "python" && !PY_NAME.test(st.python ?? "")) out.push(`${name}: the Python file's name is letters, digits and _.`);
		if (kind === "graph" && !st.dag?.trim()) out.push(`${name}: pick the step graph it runs.`);
		if (st.timeout_s !== undefined && (!Number.isFinite(st.timeout_s) || st.timeout_s < 1 || st.timeout_s > 3600)) out.push(`${name}: the time limit is 1 to 3600 seconds.`);
		if (st.retries !== undefined && (!Number.isInteger(st.retries) || st.retries < 0 || st.retries > 3)) out.push(`${name}: tries again 0 to 3 times.`);
		if (kind === "op" && askIsEmpty(st)) out.push(`${name}: say what it should do.`);
	}
	for (const x of outerParents(stages)) if (!measures.includes(x)) out.push(`A step runs after ${x}, which is not a step of this workflow.`);
	if (!topo(stages)) out.push("The steps wait on each other in a circle — remove one of the links.");
	else {
		const p = parentsOf(stages);
		for (const st of stages) {
			const up = ancestors(stages, st.use);
			for (const [k, v] of Object.entries(st.inputs)) {
				for (const [src, name] of refsIn(v)) {
					if (!name && (src === "prev" || src === "args")) { out.push(`${st.use}: ${k} reads {{ ${src} }} — say which one: {{ ${src}.<name> }}.`); continue; }
					if (src === "prev" && (p.get(st.use) ?? []).length !== 1) out.push(`${st.use}: ${k} reads "the step before", but it runs after ${(p.get(st.use) ?? []).length || "no"} steps — pick one.`);
					if (src.startsWith("steps.") && !up.has(src.slice(6))) out.push(`${st.use}: ${k} reads ${src.slice(6)}, which doesn't run before it.`);
				}
			}
		}
	}
	return [...new Set(out)];
}

/** "2 tries · 60 s · carries on if it fails" — a node's settings on its card. */
export function settingsWords(st: Stage): string {
	const parts: string[] = [];
	if (st.retries) parts.push(`${st.retries + 1} tries`);
	if (st.timeout_s) parts.push(st.timeout_s >= 120 && st.timeout_s % 60 === 0 ? `${st.timeout_s / 60} min` : `${st.timeout_s} s`);
	if (st.on_failure === "skip") parts.push("skips what follows if it fails");
	if (st.on_failure === "continue") parts.push("carries on if it fails");
	return parts.join(" · ");
}

/** A step's line on a drawing of the workflow as it is now: its kind (when not a
 *  service) and what it reads — "Model (chat) · reads prompt", "reads task, workload".
 *  `opName` words an op ("Model (chat)"); the registry lives in the UI. */
export function stepReadsWords(st: Stage, opName?: string): string | undefined {
	const k = stageKind(st);
	const reads = Object.keys(st.inputs);
	const r = reads.length ? `reads ${reads.slice(0, 3).join(", ")}${reads.length > 3 ? "…" : ""}` : "";
	const what = k === "service" ? "" : k === "op" ? opName || String(st.op?.op ?? "a model step") : k === "python" ? "Python" : k === "graph" ? "step graph" : "another workflow";
	return [what, r].filter(Boolean).join(" · ") || undefined;
}

/** "Summarize the run" (2026-12-09, operator: "I added a chat module in the GPU
 *  check workflow. The UI is unclear how can I summarize the outputs using this
 *  LLM"): an Ask step after the measurement that reads the goal and every step's
 *  results, and never fails the run. */
export const SUMMARY_WHAT = "Summarize what this run found in five short bullets: what each step reported, the measured numbers against the goal, and one thing to try next. Use only the numbers given here.";

/** What a run summary reads: the goal, then each step's results and the measurement's, by name. */
export function summaryReads(goal: string | undefined, steps: Array<{ use: string; title: string }>, measure: { step: string; title: string }): string {
	return [
		...(goal?.trim() ? [`Goal: ${goal.trim()}`, ""] : []),
		...steps.map((s) => `${s.title}: {{ steps.${s.use} }}`),
		`${measure.title}: {{ steps.${measure.step} }}`,
	].join("\n");
}

/** What an Ask step reads by default: the results of the steps it follows, each by name
 *  ("Compose: {{ steps.compose }}"; a measurement it follows by `measureTitle`). Before
 *  (2026-12-09, operator: "the ask node isn't summarizing input?") a new LLM step read
 *  nothing until wired — following a step decides WHEN it runs, not what it reads. */
export function parentsReads(stages: Stage[], id: string, titleOf: (st: Stage) => string, measureTitle?: (step: string) => string | undefined): string {
	const s = withNeeds(stages);
	const me = s.find((x) => x.use === id);
	if (!me) return "";
	const byId = new Map(s.map((x) => [x.use, x]));
	return (me.needs ?? []).map((p) => {
		const n = byId.get(p);
		return `${(n ? titleOf(n) : measureTitle?.(p)) || p}: {{ steps.${p} }}`;
	}).join("\n");
}

/** A new or re-typed Ask step that reads nothing yet reads what it follows (`parentsReads`). */
export function readParentsIfEmpty(stages: Stage[], id: string, titleOf: (st: Stage) => string, measureTitle?: (step: string) => string | undefined): Stage[] {
	const st = stages.find((x) => x.use === id);
	if (!st || !askIsEmpty(st)) return stages;
	const reads = parentsReads(stages, id, titleOf, measureTitle);
	if (!reads) return stages;
	return stages.map((x) => (x.use === id ? setAsk(x, askParts(x).what, reads) : x));
}

/** Make `id` (an Ask step, or a new one) a run summary: after the measurement,
 *  carrying on if it fails, reading every step before the measurement. */
export function asRunSummary(stages: Stage[], id: string, goal: string | undefined, measure: { step: string; title: string }, titleOf: (st: Stage) => string): Stage[] {
	const s = withNeeds(stages);
	const after = afterMeasure(s);
	const earlier = s.filter((x) => x.use !== id && !after.has(x.use)).map((x) => ({ use: x.use, title: titleOf(x) }));
	const next = s.map((x) => (x.use !== id ? x : {
		...setAsk({ ...x, op: { op: "LLMChatOp", ...(x.op ?? {}) } }, SUMMARY_WHAT, summaryReads(goal, earlier, measure)),
		needs: [measure.step],
		on_failure: "continue" as const,
	}));
	// What needed it before still does; the rest of the graph is unchanged.
	return topo(next) ?? next;
}
