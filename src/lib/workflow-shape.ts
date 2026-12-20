// Edit a workflow's whole shape from its own page (2026-11-28, operator: "i saw
// workflow dag module, but cant edit"). The page drew Data → Steps → Measured by
// (or a chain's stages) read-only; these are the edits behind its Edit button.
//
// Text in, text out, comments kept: each edit touches only the keys it owns on
// the one workflow entry, so a hand-written spec keeps its comments, its
// flow-style maps and every key this editor does not know about (compute.budget,
// skills_invoked, knowledge_agent, ...).

import { isMap, isScalar, isSeq, parse as parseYaml, type Document, type YAMLMap, type YAMLSeq } from "yaml";
import { chainStages, measureStepId, specDocument, type AppSpec, type SpecWorkflow } from "./app-spec";
import { stageKind, toSpecNodes, type Stage } from "./step-graph";
import { inputValue } from "./variant-form";

/** What the editor shows and changes. Strings throughout: the form's own values. */
export interface WorkflowShape {
	/** Exactly one kind, as the workflow declares it. */
	kind: "python" | "dag" | "chain" | "skills" | "module" | "none";
	/** python: the module name (commands/<python>.py); dag: the file path. */
	python: string;
	dag: string;
	/** chain stages in order; an entry keeps the inputs it was written with. A
	 *  stage is any step-graph node (lib/step-graph), with its links and settings. */
	stages: Stage[];
	skills: string[];
	/** module: the service it measures with ("simulate", "<owner>/<app>.<id>") and the
	 *  values it is called with, one text per input (JSON for objects and lists). */
	module: string;
	moduleInputs: Array<{ name: string; value: string }>;
	data: string[];
	/** Input names and their defaults, in order ("" = no default). */
	inputs: Array<{ name: string; value: string }>;
	/** compute.site / compute.gpu / compute.memory ("" = the app's default). */
	site: string;
	gpu: string;
	memory: string;
	/** "manual" or a cron line. */
	run: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

function findWorkflow(d: Document.Parsed, id: string): YAMLMap | null {
	for (const [key, field] of [["workflows", "id"], ["workflows", "name"], ["loops", "name"]] as const) {
		const seq = d.get(key, true);
		if (!isSeq(seq)) continue;
		for (const it of (seq as YAMLSeq).items) if (isMap(it) && str((it as YAMLMap).get(field)) === id) return it as YAMLMap;
	}
	return null;
}

/** The form's starting values. */
export function readShape(wf: SpecWorkflow): WorkflowShape {
	const compute = obj(wf.compute);
	const st = wf.steps;
	const kind: WorkflowShape["kind"] = st.workflows?.length ? "chain" : st.python ? "python" : st.dag ? "dag" : st.skills?.length ? "skills" : st.module ? "module" : "none";
	return {
		kind,
		python: st.python ?? "",
		dag: st.dag ?? "",
		stages: chainStages({ workflows: st.workflows }),
		skills: [...(st.skills ?? [])],
		module: st.module ?? "",
		moduleInputs: Object.entries(st.inputs ?? {}).map(([name, v]) => ({ name, value: str(v) })),
		data: [...wf.data],
		inputs: Object.entries(wf.inputs).map(([name, v]) => ({ name, value: str(v) })),
		site: str(compute.site),
		gpu: str(compute.gpu),
		memory: str(compute.memory),
		run: wf.run || "manual",
	};
}

/** A step graph with nothing in it (`ops: []`, as New workflow starts one):
 *  such a workflow is offered service steps instead of an empty canvas. */
export function emptyStepGraph(text: string): boolean {
	let o: unknown;
	try { o = parseYaml(text); } catch { return false; }
	if (o == null) return true;
	if (typeof o !== "object" || Array.isArray(o)) return false;
	const r = o as Record<string, unknown>;
	if (r.spec != null) return false;
	return ["ops", "tasks", "nodes", "steps"].every((k) => r[k] == null || (Array.isArray(r[k]) && (r[k] as unknown[]).length === 0));
}

// Keys only a step-graph file has (LumidOS sdk/apps/layout.py _GRAPH_KEYS, plus `tasks`).
const GRAPH_KEYS = ["nodes", "graphs", "apiVersion", "stages", "edges", "ops", "tasks"];

/** The one edit of a layout-v2 workflow the merged spec can't express, in words: a step graph drawn
 *  for the whole workflow, whose file would be workflows/<id>.yaml, the workflow's own file. */
export const OWN_FILE_WORDS = "This workflow's own file holds the workflow itself, not a step graph, so add its steps one at a time here, or change it in Claude Code or git.";

/**
 * True when `workflows/<id>.yaml` holds the WORKFLOW itself (a layout-v2 app: its title, run and
 * steps), not a step graph. Edit used to read that path as the workflow's step graph when the
 * workflow named none, and Save would then write a graph over the workflow's own file (2026-12-20).
 * Mirrors LumidOS sdk/apps/layout.is_workflow_doc: `steps` as a mapping or a `run`, and no graph keys
 * (a step graph's `steps` is a list).
 */
export function isWorkflowFile(text: string): boolean {
	let o: unknown;
	try { o = parseYaml(text); } catch { return false; }
	if (!o || typeof o !== "object" || Array.isArray(o)) return false;
	const r = o as Record<string, unknown>;
	if (GRAPH_KEYS.some((k) => k in r)) return false;
	const steps = r.steps;
	return (steps != null && typeof steps === "object" && !Array.isArray(steps)) || typeof r.run === "string";
}

/**
 * Edit of a layout-v2 workflow (its `workflows/<id>.yaml` is the workflow, isWorkflowFile): its steps are
 * saved inside the merged spec, like its title and inputs, and the scheduler writes them back into that file
 * (LumidOS #289 layout_split). Null when the save can go; else why not, in words (OWN_FILE_WORDS):
 *   - `kind: "dag"`: a step graph drawn for the whole workflow, which would have to be workflows/<id>.yaml;
 *   - any file sent beside the spec that is a workflow's own file (`workflows/<w>.yaml` for a workflow w of
 *     the app): it would overwrite that workflow, and the scheduler refuses a file the spec changes too.
 * A chain's stages, a Python step's code (commands/) and a new step graph node's own file all go through.
 */
export function ownFileRefusal(p: { wfId: string; kind: WorkflowShape["kind"]; files: Array<{ path: string }>; workflowIds: string[] }): string | null {
	if (p.kind === "dag") return OWN_FILE_WORDS;
	const own = new Set([p.wfId, ...p.workflowIds]);
	const hit = p.files.some((f) => {
		const m = f.path.trim().replace(/^\.?\/+/, "").match(/^workflows\/([^/]+)\.ya?ml$/);
		return !!m && own.has(m[1]);
	});
	return hit ? OWN_FILE_WORDS : null;
}

/** The file a workflow's steps live in, or null (a chain or skills list lives in the spec). */
export function stepsFile(shape: Pick<WorkflowShape, "kind" | "python" | "dag">): string | null {
	if (shape.kind === "python" && shape.python.trim()) return `commands/${shape.python.trim()}.py`;
	// steps.dag is a NAME (the runtime reads workflows/<name>.yaml), or already a path.
	// Reading the bare name 400'd "Path must be workflows/<n>.yaml…" (2026-11-30).
	if (shape.kind === "dag" && shape.dag.trim()) {
		const d = shape.dag.trim().replace(/^\.?\//, "");
		return d.startsWith("workflows/") ? (/\.ya?ml$/.test(d) ? d : `${d}.yaml`) : `workflows/${d.replace(/\.ya?ml$/, "")}.yaml`;
	}
	return null;
}

const CRON_FIELD = /^[\d*/,\-A-Za-z?LW#]+$/;
const MEMORY = /^\d+(\.\d+)?\s*(Ki|Mi|Gi|K|M|G)?$/;

/** Why the form can't be saved yet, in words (empty = it can). */
export function shapeProblems(shape: WorkflowShape, spec: AppSpec, wfId: string): string[] {
	const out: string[] = [];
	const ids = new Set(spec.workflows.map((w) => w.id));
	const chains = new Set(spec.workflows.filter((w) => w.steps.workflows?.length).map((w) => w.id));
	if (shape.kind === "chain") {
		if (!shape.stages.length) out.push("A chain needs at least one stage.");
		for (const s of shape.stages) {
			if (stageKind(s) !== "workflow") continue; // a service, op, Python or graph node: checked when saved
			if (!s.use) out.push("Pick a workflow for every stage.");
			else if (s.use === wfId) out.push("A chain can't run itself as a stage.");
			else if (!ids.has(s.use)) out.push(`There is no workflow "${s.use}" in this app.`);
			else if (chains.has(s.use)) out.push(`"${s.use}" is itself a chain; a stage has to be a plain workflow.`);
		}
	}
	if (shape.kind === "python" && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(shape.python.trim())) out.push("The Python step needs a module name (letters, digits and _), the file commands/<name>.py.");
	if (shape.kind === "skills" && !shape.skills.some((k) => k.trim())) out.push("Add at least one skill.");
	const names = shape.inputs.map((i) => i.name.trim()).filter(Boolean);
	if (shape.inputs.some((i) => !i.name.trim() && i.value.trim())) out.push("Every input with a default needs a name.");
	const dup = names.find((n, i) => names.indexOf(n) !== i);
	if (dup) out.push(`The input "${dup}" is listed twice.`);
	if (names.some((n) => !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(n))) out.push("Input names are letters, digits, _ . and - (no spaces).");
	if (shape.memory.trim() && !MEMORY.test(shape.memory.trim())) out.push(`Memory reads like 512Mi or 2Gi, not "${shape.memory.trim()}".`);
	const run = shape.run.trim();
	if (run && run !== "manual" && !run.startsWith("@")) {
		const f = run.split(/\s+/);
		if (f.length !== 5 || !f.every((x) => CRON_FIELD.test(x))) out.push(`"${run}" isn't a schedule: use five cron fields, e.g. "0 6 * * *" (every day at 06:00).`);
	}
	return [...new Set(out)];
}

/** True when the form differs from what the workflow declares now. */
export function shapeChanged(a: WorkflowShape, b: WorkflowShape): boolean {
	const norm = (s: WorkflowShape) => ({
		...s,
		python: s.python.trim(), dag: s.dag.trim(), site: s.site.trim(), gpu: s.gpu.trim(), memory: s.memory.trim(), run: s.run.trim() || "manual",
		skills: s.skills.map((k) => k.trim()).filter(Boolean),
		inputs: s.inputs.filter((i) => i.name.trim()).map((i) => ({ name: i.name.trim(), value: i.value })),
	});
	return JSON.stringify(norm(a)) !== JSON.stringify(norm(b));
}

function setOrDelete(m: YAMLMap, key: string, value: unknown, d: Document.Parsed) {
	const empty = value == null || value === "" || (Array.isArray(value) && !value.length) || (typeof value === "object" && !Array.isArray(value) && !Object.keys(value as object).length);
	if (empty) { m.delete(key); return; }
	const cur = m.get(key, true);
	// An unchanged value keeps its node (and so its style and comments).
	if (cur !== undefined && JSON.stringify(isScalar(cur) ? cur.value : (cur as { toJSON?: () => unknown })?.toJSON?.()) === JSON.stringify(value)) return;
	if (isScalar(cur) && (typeof value === "string" || typeof value === "number")) { cur.value = value; return; }
	m.set(key, d.createNode(value));
}

// One value with its keys sorted, for "is this the same node": a node keeps its YAML whatever its key order.
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x)
	? Object.fromEntries(Object.keys(x as Obj).sort().map((k) => [k, (x as Obj)[k]])) : x));

/** A chain's nodes (`steps.workflows`): a node that is unchanged keeps its YAML (its key order, flow style
 *  and comments), wherever it moved to, so a reorder moves lines and an edit rewrites only that node. */
function setChain(sm: YAMLMap, nodes: unknown[], d: Document.Parsed) {
	const cur = sm.get("workflows", true);
	if (!isSeq(cur) || !nodes.length) { setOrDelete(sm, "workflows", nodes, d); return; }
	const seq = cur as YAMLSeq;
	const pool = [...seq.items];
	const js = (x: unknown) => (isScalar(x) ? x.value : (x as { toJSON?: () => unknown })?.toJSON?.());
	const items = nodes.map((n) => {
		const k = pool.findIndex((x) => canon(js(x)) === canon(n));
		return k >= 0 ? pool.splice(k, 1)[0] : d.createNode(n);
	});
	if (items.length === seq.items.length && items.every((x, i) => x === seq.items[i])) return;
	seq.items = items;
}

function setSteps(w: YAMLMap, shape: WorkflowShape, d: Document.Parsed) {
	let steps: unknown = w.get("steps", true);
	if (!isMap(steps)) { w.set("steps", d.createNode({})); steps = w.get("steps", true); }
	const sm = steps as YAMLMap;
	if (shape.kind === "python") setOrDelete(sm, "python", shape.python.trim(), d);
	if (shape.kind === "dag") setOrDelete(sm, "dag", shape.dag.trim(), d);
	// No steps (a measurement is the run): the step graph goes; anything else it carries stays.
	if (shape.kind === "none") sm.delete("dag");
	if (shape.kind === "skills") setOrDelete(sm, "skills", shape.skills.map((k) => k.trim()).filter(Boolean), d);
	// A chain's steps are its stages: an empty step graph left from New workflow goes.
	if (shape.kind === "chain") {
		// A lone step graph or Python step that became a node of the graph (lib/step-graph):
		// the old one-kind key goes, or the runtime refuses steps.workflows beside it.
		sm.delete("dag");
		sm.delete("python");
		// `steps: {dag: x}` was one line; a list of stages reads as a block.
		if (shape.stages.some((st) => stageKind(st) !== "workflow" || Object.keys(st.inputs).length || st.needs)) sm.flow = false;
	}
	if (shape.kind === "chain") setChain(sm, toSpecNodes(shape.stages, measureStepId), d);
	if (shape.kind === "module") {
		// The service itself is chosen when the workflow is made; here only what it is called with.
		const mi: Record<string, unknown> = {};
		for (const i of shape.moduleInputs) {
			const k = i.name.trim(), v = i.value.trim();
			if (!k || !v) continue;
			if (/^[[{]/.test(v)) {
				try { mi[k] = JSON.parse(v); } catch { throw new Error(`${k}: this looks like JSON but doesn't parse`); }
			} else mi[k] = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v === "true" || v === "false" ? v === "true" : v;
		}
		setOrDelete(sm, "inputs", mi, d);
	}
}

/**
 * Write the form back onto the one workflow entry. Only the keys the form owns
 * change: steps (its one kind), data, inputs, compute.site, compute.memory, run.
 * Legacy `loops:` entries keep their own engine block, so this refuses them
 * rather than half-write a mixed shape.
 */
export function setWorkflowShape(text: string, wfId: string, shape: WorkflowShape, opts: { steps?: boolean } = {}): string {
	const d = specDocument(text);
	const w = findWorkflow(d, wfId);
	if (!w) throw new Error(`No workflow "${wfId}" in this app's spec`);
	if (w.has("engine") || (!w.has("id") && w.has("name"))) throw new Error(`"${wfId}" is written in the older format; change it in Manage → Spec.`);
	const before = JSON.stringify(d.toJS());

	// steps: only the declared kind's key changes; others it may carry are kept.
	// `steps: false` leaves them alone entirely (a layout-v2 workflow's own file, OWN_FILE_WORDS).
	if (opts.steps !== false) setSteps(w, shape, d);

	setOrDelete(w, "data", shape.data.map((x) => x.trim()).filter(Boolean), d);

	// Each input keeps its type (2026-12-09: an Edit save turned task 9.2 into "9.2"
	// and overrides {} into "{}"): one already written keeps its type, a new one
	// reads as YAML — the same rule as New workflow (variant-form inputValue).
	const wasNode = w.get("inputs", true);
	const was = isMap(wasNode) ? (wasNode.toJSON() as Record<string, unknown>) : {};
	const inputs: Record<string, unknown> = {};
	for (const i of shape.inputs) {
		const k = i.name.trim();
		if (!k) continue;
		try { inputs[k] = inputValue(i.value, was[k]); } catch (e) { throw new Error(`Input "${k}": ${(e as Error).message}`); }
	}
	setOrDelete(w, "inputs", inputs, d);

	let compute: unknown = w.get("compute", true);
	if (!isMap(compute) && (shape.site.trim() || shape.gpu.trim() || shape.memory.trim())) { w.set("compute", d.createNode({})); compute = w.get("compute", true); }
	if (isMap(compute)) {
		setOrDelete(compute as YAMLMap, "site", shape.site.trim(), d);
		setOrDelete(compute as YAMLMap, "gpu", shape.gpu.trim(), d);
		setOrDelete(compute as YAMLMap, "memory", shape.memory.trim(), d);
		if (!(compute as YAMLMap).items.length) w.delete("compute");
	}

	const run = shape.run.trim() || "manual";
	// "@trigger" and "manual" both read as manual; keep whichever is written.
	const wasRun = str(w.get("run"));
	if (!(run === "manual" && (wasRun === "@trigger" || wasRun === "manual" || wasRun === ""))) setOrDelete(w, "run", run, d);
	// Nothing changed: hand back the text untouched (re-emitting would restyle it).
	return JSON.stringify(d.toJS()) === before ? text : String(d);
}

/** One line per edit, for the toast after a save. */
export function shapeSavedWords(before: WorkflowShape, after: WorkflowShape, fileChanged: boolean): string {
	const parts: string[] = [];
	if (fileChanged) parts.push("its steps file");
	if (JSON.stringify(before.stages) !== JSON.stringify(after.stages)) parts.push("its stages");
	if (JSON.stringify(before.skills) !== JSON.stringify(after.skills.filter((k) => k.trim()))) parts.push("its skills");
	if (before.python !== after.python.trim() || before.dag !== after.dag.trim()) parts.push("which file it runs");
	if (JSON.stringify(before.data) !== JSON.stringify(after.data)) parts.push("its data");
	if (JSON.stringify(before.inputs) !== JSON.stringify(after.inputs.filter((i) => i.name.trim()))) parts.push("its inputs");
	if (before.site !== after.site.trim() || before.gpu !== after.gpu.trim() || before.memory !== after.memory.trim()) parts.push("where it runs");
	if (before.run !== (after.run.trim() || "manual")) parts.push("when it starts");
	if (!parts.length) return "Nothing changed";
	const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
	return `Saved ${list}. It applies from the next run.`;
}

/** Set (or clear) one workflow's title, keeping the rest of the text as written. */
export function setWorkflowTitle(text: string, wfId: string, title: string): string {
	const d = specDocument(text);
	const w = findWorkflow(d, wfId);
	if (!w) throw new Error(`No workflow "${wfId}" in this app's spec`);
	const t = title.trim();
	if (str(w.get("title")) === t) return text;
	if (t) w.set("title", t); else w.delete("title");
	return String(d);
}
