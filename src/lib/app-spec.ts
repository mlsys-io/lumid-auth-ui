// app-spec — read and edit an app's spec (.xpcloud.yaml) for the workflow graph.
//
// Research apps are written in ONE simple scheme (LumidOS sdk/apps/spec_v2.py,
// 2026-11-25): workflows with steps / inputs / feedback, a variant names its
// `parent`, user-made child `nodes`, experiments as versions of one workflow.
// Older apps still say loops / schedule / engine; `readAppSpec` reads both into
// one shape so the graph never cares which an app uses.
//
// Edits go through the `yaml` Document API, so the author's comments and key
// order survive — the same file is what the scheduler runs. Every edit is a
// pure text → text function; the caller saves it with base_sha (409 = reload).

import { parseLabels, type AppLabels } from "@/lib/app-labels";
import { parse, parseDocument, isMap, isSeq, stringify, type Document, YAMLMap, YAMLSeq } from "yaml";
import { stageKind, type Stage } from "./step-graph";

export interface FeedbackMetric { name: string; better: "higher" | "lower"; target?: number }
/**
 * `service`: the instrument that measures this step (identity's /me/measure registry).
 * `gate`: the step's pass rule, an expression over its metrics ("score >= 0.5 and n >= 30",
 * the evaluator `done_when` uses). A version that fails it stops at this step; no gate =
 * the step only measures. The runtime reads it as `engine.gates` (spec_v2).
 */
export interface FeedbackStep {
	step: string; metrics: FeedbackMetric[]; service?: string; gate?: string;
	/** A MEASUREMENT (2026-12-06): the service (`<owner>/<app>.<id>` or this app's
	 *  module) that measures each run after the workflow's own steps — LumidOS
	 *  spec_v2.feedback_measures. `inputs` may use `{{ prev.<metric> }}` (what the
	 *  steps reported) and `{{ args.<name> }}`; a run input fills any left out. */
	module?: string; inputs?: Record<string, unknown>;
}

export interface SpecWorkflow {
	id: string;
	title?: string;
	about?: string;
	/** The workflow this one is a variant of. */
	parent?: string;
	/** The child node it sits in on the graph. */
	node?: string;
	/** Housekeeping: folds into its parent on the graph. */
	helper: boolean;
	/** "manual" or a cron. */
	run: string;
	/** `workflows`: a chain of other workflows, run in order (see ChainStage). */
	steps: {
		python?: string; dag?: string; skills?: string[]; workflows?: ChainStage[];
		/** `module`: a compute module or another app's public service, by name ("simulate",
		 *  "<owner>/<app>.<id>"); `inputs` are the values it is called with. */
		module?: string; inputs?: Record<string, unknown>;
	};
	inputs: Record<string, unknown>;
	data: string[];
	compute: { site?: string; gpu?: string };
	feedback: FeedbackStep[];
	/** What THIS workflow is trying to find out and how a run is judged (2026-11-30:
	 *  "the goal should be for the workflow only"). Same shape as the old app goal. */
	goal?: AppGoal;
	/** The primary metric when no feedback steps are declared (older apps). */
	primary?: string;
	notes?: string;
	/** True when the entry is in the older `loops:` form. */
	legacy: boolean;
}

export interface SpecNode { id: string; title: string; parent: string }

/**
 * One stage of a chain (`steps.workflows`): another workflow of the same app,
 * by id, or `{use, inputs}` to run it with some inputs changed. The stages run
 * in order, each passing its results on; the chain stops at the first that fails.
 */
/** A node's settings, as written (lib/step-graph). */
export type NodeSettings = { needs?: string[]; timeout_s?: number; retries?: number; on_failure?: string };
export type ChainStage =
	| string
	| ((
		| { use: string; inputs?: Record<string, unknown> }
		/** A MEASURE step: a service (this app's compute module, or another app's
		 *  public one) run as one step of the workflow (2026-12-06, operator:
		 *  "measurement is a kind of node in workflow"). `id` names the step for
		 *  gates and results; it defaults to the service's short name. */
		| { module: string; id?: string; inputs?: Record<string, unknown> }
		/** A step-graph node (2026-12-09, LumidOS #217): one Lumilake op, a Python
		 *  command or a whole drawn graph — see lib/step-graph. */
		| { op: Record<string, unknown>; id: string; inputs?: Record<string, unknown> }
		| { python: string; id: string; inputs?: Record<string, unknown> }
		| { dag: string; id: string; inputs?: Record<string, unknown> }
	) & NodeSettings);

/** A measure step's default id: the service's short name ("owner/mlsys-research.simulate" → "simulate"). */
export function measureStepId(module: string): string {
	const m = module.trim();
	return m.slice(m.lastIndexOf("/") + 1).split(".").pop() || m;
}

/** A chain's stages in one shape: `{use, inputs, module?}` (inputs = only the
 *  changed ones). For a measure step `use` is its step id and `module` its service;
 *  an op / python / dag node keeps its form, and every node its settings when written. */
export function chainStages(steps: { workflows?: ChainStage[] }): Stage[] {
	return (steps.workflows ?? []).map((st) => {
		if (typeof st === "string") return { use: st, inputs: {} };
		const o = st as Record<string, unknown>;
		const inputs = (o.inputs && typeof o.inputs === "object" && !Array.isArray(o.inputs) ? o.inputs : {}) as Record<string, unknown>;
		const id = typeof o.id === "string" ? o.id.trim() : "";
		let out: Stage;
		if ("module" in o) out = { use: id || measureStepId(String(o.module ?? "")), inputs, module: String(o.module ?? "") };
		else if ("op" in o) out = { use: id, inputs, op: (o.op && typeof o.op === "object" ? { ...(o.op as Record<string, unknown>) } : { op: String(o.op ?? "") }) };
		else if ("python" in o) out = { use: id, inputs, python: String(o.python ?? "").trim() };
		else if ("dag" in o) out = { use: id, inputs, dag: String(o.dag ?? "").trim() };
		else out = { use: String(o.use ?? "").trim(), inputs };
		if (Array.isArray(o.needs)) out.needs = o.needs.map(String);
		if (typeof o.timeout_s === "number") out.timeout_s = o.timeout_s;
		if (typeof o.retries === "number") out.retries = o.retries;
		if (o.on_failure === "stop" || o.on_failure === "skip" || o.on_failure === "continue") out.on_failure = o.on_failure;
		return out;
	});
}

/** What the app is trying to find out (2026-11-29, operator: "at the creation
 *  stage it's unclear what should be the goal"). App-level `goal:` in the spec:
 *  a sentence, and once it is made measurable, the metric it moves, which way
 *  is better, any limits and an optional target. */
export interface GoalLimit { metric: string; op: "<=" | ">=" | "<" | ">" | "=="; value: number }
export interface AppGoal {
	statement: string;
	metric?: string;
	better?: "higher" | "lower";
	limits?: GoalLimit[];
	target?: number;
}
/** One tile on the Research tab (`dashboard:` in the spec; order = order shown). */
export type DashTile =
	| { tile: "goal" | "best" | "needs" | "week" | "data" }
	| { tile: "metric"; experiment: string; metric?: string };
export const DEFAULT_TILES: DashTile[] = [{ tile: "goal" }, { tile: "best" }, { tile: "needs" }, { tile: "week" }];

/** One entry of the app's `data:` — what a workflow reads (Studio "Add data"). */
export interface DataEntry {
	id: string;
	/** "path:data/sets/x.json" (a file in the app), "repo:…", "warehouse:…". */
	source?: string;
	description?: string;
	version?: string;
	/** Where a copied file came from ("mlsys-research/data/seed/templates.json"). */
	copied_from?: string;
}

export interface AppSpec {
	title?: string;
	workflows: SpecWorkflow[];
	nodes: SpecNode[];
	compute: { site?: string; gpu?: string };
	data: string[];
	/** The data entries in full (id, source, description …). */
	dataEntries: DataEntry[];
	goal: AppGoal | null;
	/** The Research tab's tiles, as saved; null = the default set. */
	dashboard: DashTile[] | null;
	/** `ui.labels`, the valid ones (lib/app-labels); absent when the app sets none. */
	labels?: AppLabels;
}

const LIMIT_OPS = new Set(["<=", ">=", "<", ">", "=="]);
function goalOf(v: unknown): AppGoal | null {
	if (typeof v === "string") return v.trim() ? { statement: v.trim() } : null;
	const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
	const statement = String(o.statement ?? o.primary ?? "").trim();
	if (!statement) return null;
	const g: AppGoal = { statement };
	if (o.metric) g.metric = String(o.metric);
	if (o.better === "higher" || o.better === "lower") g.better = o.better;
	const lim = (Array.isArray(o.limits) ? o.limits : []).flatMap((x): GoalLimit[] => {
		const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
		const value = Number(l.value), op = String(l.op ?? "<=");
		return l.metric && Number.isFinite(value) && LIMIT_OPS.has(op) ? [{ metric: String(l.metric), op: op as GoalLimit["op"], value }] : [];
	});
	if (lim.length) g.limits = lim;
	if (o.target != null && Number.isFinite(Number(o.target))) g.target = Number(o.target);
	return g;
}
function dashboardOf(v: unknown): DashTile[] | null {
	if (!Array.isArray(v)) return null;
	const out: DashTile[] = [];
	for (const x of v) {
		const t = typeof x === "string" ? { tile: x } : (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
		const kind = String((t as Record<string, unknown>).tile ?? "");
		if (kind === "goal" || kind === "best" || kind === "needs" || kind === "week" || kind === "data") out.push({ tile: kind });
		else if (kind === "metric" && (t as Record<string, unknown>).experiment) {
			const m = (t as Record<string, unknown>).metric;
			out.push({ tile: "metric", experiment: String((t as Record<string, unknown>).experiment), ...(m ? { metric: String(m) } : {}) });
		}
	}
	return out;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const s = (v: unknown): string => (v == null ? "" : String(v));

function feedbackOf(v: unknown): FeedbackStep[] {
	return list(v).map((st) => {
		const o = obj(st);
		const mod = s(o.module).trim();
		return {
			step: s(o.step) || (mod ? measureStepId(mod) : ""),
			metrics: list(o.metrics).map((m) => {
				const mo = obj(m);
				const t = Number(mo.target);
				return { name: s(mo.name), better: s(mo.better).toLowerCase() === "lower" ? "lower" : "higher", ...(mo.target != null && Number.isFinite(t) ? { target: t } : {}) } as FeedbackMetric;
			}).filter((m) => m.name),
			...(s(o.service).trim() ? { service: s(o.service).trim() } : {}),
			...(typeof o.gate === "string" && o.gate.trim() ? { gate: o.gate.trim() } : {}),
			...(mod ? { module: mod, ...(Object.keys(obj(o.inputs)).length ? { inputs: obj(o.inputs) } : {}) } : {}),
		};
	}).filter((st) => st.step);
}

const metricsOut = (f: FeedbackStep) => f.metrics.map((m) => ({ name: m.name, better: m.better, ...(m.target != null ? { target: m.target } : {}) }));
/** One feedback step as written to the spec. */
const feedbackOut = (f: FeedbackStep): Obj => ({
	step: f.step,
	...(f.service ? { service: f.service } : {}),
	...(f.module ? { module: f.module, ...(f.inputs && Object.keys(f.inputs).length ? { inputs: f.inputs } : {}) } : {}),
	metrics: metricsOut(f),
	...(f.gate?.trim() ? { gate: f.gate.trim() } : {}),
});

/** `steps.workflows` as written: ids, `{use, inputs}`, services, and op / Python /
 *  graph nodes, each with its settings (needs, timeout_s, retries, on_failure).
 *  Entries that are none of these are dropped. Until 2026-12-09 this kept only
 *  services and workflows and no settings, so an Ask step the operator added to GPU
 *  check never showed, and Edit → Save would have written the chain without it. */
function chainOf(v: unknown): ChainStage[] {
	return list(v).flatMap((st): ChainStage[] => {
		if (typeof st === "string") return st.trim() ? [st.trim()] : [];
		const o = obj(st);
		const inputs = obj(o.inputs);
		const ins = Object.keys(inputs).length ? { inputs } : {};
		const set: NodeSettings = {};
		if (Array.isArray(o.needs)) set.needs = o.needs.map(String);
		if (typeof o.timeout_s === "number") set.timeout_s = o.timeout_s;
		if (typeof o.retries === "number") set.retries = o.retries;
		if (typeof o.on_failure === "string") set.on_failure = o.on_failure;
		const id = s(o.id).trim();
		const mod = s(o.module).trim();
		if (mod) return [{ module: mod, ...(id ? { id } : {}), ...ins, ...set }];
		if (o.op != null) return [{ op: o.op && typeof o.op === "object" && !Array.isArray(o.op) ? { ...obj(o.op) } : { op: s(o.op) }, id, ...ins, ...set }];
		if (o.python != null) return [{ python: s(o.python).trim(), id, ...ins, ...set }];
		if (o.dag != null) return [{ dag: s(o.dag).trim(), id, ...ins, ...set }];
		const use = s(o.use || o.workflow).trim();
		if (!use) return [];
		return [{ use, ...ins, ...set }];
	});
}

function workflowOf(w: Obj, legacy: boolean): SpecWorkflow {
	const eng = obj(w.engine);
	const steps = obj(w.steps);
	const run = legacy ? s(w.schedule) : s(w.run);
	const compute = { ...obj(w.compute) } as { site?: string; gpu?: string };
	if (legacy) {
		if (eng.site) compute.site = s(eng.site);
		const hw = obj(eng.hardware);
		if (hw.gpu_memory) compute.gpu = s(hw.gpu_memory);
	}
	return {
		id: s(legacy ? w.name : w.id || w.name),
		title: s(w.title || w.display_name) || undefined,
		about: s(w.about) || (legacy ? s(w.description).split("\n")[0] : "") || undefined,
		parent: s(w.parent) || undefined,
		node: s(w.node) || undefined,
		helper: w.helper === true || s(w.role) === "helper" || s(w.scope) === "operator",
		run: !run || run === "@trigger" || run === "manual" ? "manual" : run,
		steps: legacy
			? eng.type === "command" ? { python: s(eng.module) } : eng.type === "lumilake" || eng.type === "flowmesh" ? { dag: s(eng.workflow) } : list(w.skills).length ? { skills: list(w.skills).map(s) } : {}
			: { ...(steps.python ? { python: s(steps.python) } : {}), ...(steps.dag ? { dag: s(steps.dag) } : {}), ...(list(steps.skills).length ? { skills: list(steps.skills).map(s) } : {}), ...(chainOf(steps.workflows).length ? { workflows: chainOf(steps.workflows) } : {}), ...(s(steps.module) ? { module: s(steps.module), ...(Object.keys(obj(steps.inputs)).length ? { inputs: obj(steps.inputs) } : {}) } : {}) },
		inputs: obj(w.inputs),
		data: list(w.data ?? w.datasets).map(s).filter(Boolean),
		compute,
		feedback: feedbackOf(w.feedback),
		goal: goalOf(w.goal) ?? undefined,
		primary: s(obj(w.metrics).primary) || undefined,
		notes: s(w.notes) || undefined,
		legacy,
	};
}

/** The 1-based line where workflow `id`'s entry starts in the spec text — its
 *  `- id: <id>` (the current scheme) or `- name: <id>` (the older `loops:`
 *  form), or a line inside a list item that names it — so the YAML editor can
 *  open on it (2026-12-05: an older-format workflow edits as text, and the
 *  editor should land on it, not on line 1). null when it isn't there. */
export function specEntryLine(text: string, id: string): number | null {
	if (!id) return null;
	const lines = text.split("\n");
	const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const key = new RegExp(`^(\\s*)(- )?(\\s*)(id|name):\\s*["']?${esc}["']?\\s*(#.*)?$`);
	let fallback: number | null = null;
	for (let i = 0; i < lines.length; i++) {
		const m = lines[i].match(key);
		if (!m) continue;
		// The list item itself: "- id: x" / "- name: x" — the best line.
		if (m[2]) return i + 1;
		// "id: x" under a "-" a line or two above (a key that isn't first).
		for (let j = i - 1; j >= Math.max(0, i - 40); j--) {
			if (/^\s*-\s/.test(lines[j])) { fallback ??= j + 1; break; }
			if (/^\S/.test(lines[j])) break;
		}
		fallback ??= i + 1;
	}
	return fallback;
}

/** The spec in one shape, whichever scheme it is written in. Never throws. */
export function readAppSpec(text: string): AppSpec {
	let d: Obj = {};
	try {
		d = obj(parseDocument(text || "").toJS());
	} catch {
		d = {};
	}
	const wfs: SpecWorkflow[] = [];
	const seen = new Set<string>();
	const add = (w: SpecWorkflow) => { if (w.id && !seen.has(w.id)) { seen.add(w.id); wfs.push(w); } };
	// An entry is the older form when it names itself `name` and not `id`.
	for (const w of [...list(d.loops), ...list(d.workflows)]) {
		const o = obj(w);
		add(workflowOf(o, "name" in o && !("id" in o)));
	}
	const labels = parseLabels(obj(d.ui).labels);
	return {
		title: s(d.title || d.display_name) || undefined,
		workflows: wfs,
		nodes: list(d.nodes).map((n) => ({ id: s(obj(n).id), title: s(obj(n).title || obj(n).id), parent: s(obj(n).parent) })).filter((n) => n.id),
		compute: { ...obj(d.compute) } as { site?: string; gpu?: string },
		data: list(d.data ?? d.datasets).map((x) => (typeof x === "string" ? x : s(obj(x).id))).filter(Boolean),
		dataEntries: list(d.data ?? d.datasets).flatMap((x): DataEntry[] => {
			if (typeof x === "string") return x ? [{ id: x }] : [];
			const o = obj(x);
			if (!s(o.id)) return [];
			const e: DataEntry = { id: s(o.id) };
			for (const k of ["source", "description", "version", "copied_from"] as const) if (o[k] != null && s(o[k])) e[k] = s(o[k]);
			return [e];
		}),
		goal: goalOf(d.goal),
		dashboard: dashboardOf(d.dashboard),
		...(Object.keys(labels).length ? { labels } : {}),
	};
}

/** A goal as written in the spec (app-level, or on a workflow). */
function goalOut(goal: AppGoal): Record<string, unknown> {
	const out: Record<string, unknown> = { statement: goal.statement.trim() };
	if (goal.metric) out.metric = goal.metric;
	if (goal.better) out.better = goal.better;
	if (goal.limits?.length) out.limits = goal.limits.map((l) => ({ metric: l.metric, op: l.op, value: l.value }));
	if (goal.target != null && Number.isFinite(goal.target)) out.target = goal.target;
	return out;
}

/** Set (or with null, remove) one workflow's goal. */
export function setWorkflowGoal(text: string, workflowId: string, goal: AppGoal | null): string {
	const d = doc(text);
	const wfs = d.get("workflows") as { items?: Array<{ get: (k: string) => unknown; set: (k: string, v: unknown) => void; delete: (k: string) => void }> } | undefined;
	const w = wfs?.items?.find((x) => x?.get?.("id") === workflowId);
	if (!w) throw new Error(`There is no workflow "${workflowId}"`);
	if (!goal || !goal.statement.trim()) w.delete("goal");
	else w.set("goal", d.createNode(goalOut(goal)));
	return String(d);
}

/** Set (or with null, remove) the app's goal. Older apps: goals now live on workflows. */
export function setGoal(text: string, goal: AppGoal | null): string {
	const d = doc(text);
	if (!goal || !goal.statement.trim()) { d.delete("goal"); return String(d); }
	d.set("goal", d.createNode(goalOut(goal)));
	return String(d);
}

/** A data id from a name: lower snake case, unique among `taken`. */
export function dataIdFrom(name: string, taken: Iterable<string>): string {
	const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "data";
	const used = new Set(taken);
	let id = base, i = 2;
	while (used.has(id)) id = `${base}_${i++}`;
	return id;
}

/** Add one entry to the app's `data:` (a new app's `data: []` opens as a block list). */
export function addData(text: string, entry: DataEntry): string {
	if (!/^[a-z][a-z0-9_]{0,47}$/.test(entry.id)) throw new Error(`"${entry.id}" can't be a data id: use lower-case letters, digits and _`);
	if (readAppSpec(text).dataEntries.some((e) => e.id === entry.id)) throw new Error(`There is already data called "${entry.id}"`);
	const d = doc(text);
	const out: Record<string, unknown> = { id: entry.id };
	for (const k of ["source", "version", "description", "copied_from"] as const) if (entry[k]) out[k] = entry[k];
	seqAt(d, "data").add(d.createNode(out));
	return String(d);
}

/** Change one data entry (a key set to "" or undefined is removed). */
export function updateData(text: string, id: string, patch: Partial<DataEntry>): string {
	const d = doc(text);
	const seq = d.get("data", true);
	if (!isSeq(seq)) throw new Error(`There is no data called "${id}"`);
	const items = (seq as YAMLSeq).items;
	const i = items.findIndex((it) => (isMap(it) ? s((it as YAMLMap).get("id")) : s((it as { value?: unknown }).value ?? it)) === id);
	if (i < 0) throw new Error(`There is no data called "${id}"`);
	let m = items[i];
	if (!isMap(m)) { m = d.createNode({ id }); items[i] = m; }
	for (const [k, v] of Object.entries(patch)) {
		if (k === "id") continue;
		if (v == null || v === "") (m as YAMLMap).delete(k); else (m as YAMLMap).set(k, v);
	}
	return String(d);
}

/** Remove one data entry from the spec (its file, if any, stays in the app). */
export function removeData(text: string, id: string): string {
	const d = doc(text);
	const seq = d.get("data", true);
	if (!isSeq(seq)) return text;
	const items = (seq as YAMLSeq).items;
	const i = items.findIndex((it) => (isMap(it) ? s((it as YAMLMap).get("id")) : s((it as { value?: unknown }).value ?? it)) === id);
	if (i < 0) throw new Error(`There is no data called "${id}"`);
	items.splice(i, 1);
	return String(d);
}

/** Save the Research tab's tiles (order kept). */
export function setDashboard(text: string, tiles: DashTile[]): string {
	const d = doc(text);
	d.set("dashboard", d.createNode(tiles.map((t) => (t.tile === "metric" ? { tile: "metric", experiment: t.experiment, ...(t.metric ? { metric: t.metric } : {}) } : t.tile))));
	return String(d);
}

/** A title as an id, up to `max` characters: a word said twice in a row is said once, and a long title is cut between
 *  words, never inside one ("…_deploym"). */
export function slugWords(title: string, max = 40): string {
	const words = title.toLowerCase().split(/[^a-z0-9]+/).filter((w, i, all) => w && (w !== all[i - 1] || /^\d/.test(w)));
	let out = "";
	for (const w of words) {
		const next = out ? `${out}_${w}` : w.slice(0, max);
		if (next.length > max) break;
		out = next;
	}
	return out;
}

/** A node id from a title: lower snake case, unique among `taken`. */
export function nodeIdFrom(title: string, taken: Iterable<string>): string {
	const base = slugWords(title) || "node";
	const used = new Set(taken);
	let id = base, i = 2;
	while (used.has(id)) id = `${base}_${i++}`;
	return id;
}

// ── edits (text → text, comments kept) ───────────────────────────────────

function doc(text: string): Document.Parsed {
	const d = parseDocument(text || "");
	if (d.errors.length) throw new Error(`The app's spec doesn't parse: ${d.errors[0].message}`);
	if (!isMap(d.contents)) throw new Error("The app's spec is not a mapping");
	return d;
}

function seqAt(d: Document.Parsed, key: string): YAMLSeq {
	const cur = d.get(key, true);
	if (isSeq(cur)) {
		// A new app's starter writes `workflows: []`: the first entry must open it
		// as a block list, not grow a one-line `[ { id: …, steps: … } ]`.
		const sq = cur as YAMLSeq;
		if (sq.flow && sq.items.length === 0) sq.flow = false;
		return sq;
	}
	const seq = new YAMLSeq();
	d.set(key, seq);
	return seq;
}

/** The workflow entry (in `workflows:` by id, or `loops:` by name). */
function findWorkflow(d: Document.Parsed, id: string): YAMLMap | null {
	for (const [key, field] of [["workflows", "id"], ["workflows", "name"], ["loops", "name"]] as const) {
		const seq = d.get(key, true);
		if (!isSeq(seq)) continue;
		for (const it of (seq as YAMLSeq).items) if (isMap(it) && s((it as YAMLMap).get(field)) === id) return it as YAMLMap;
	}
	return null;
}

/** The same parse-and-edit primitives, for spec edits that live in their own
 *  module (lib/modules: the `modules:` list). */
export { doc as specDocument, seqAt as specSeqAt };

function findNode(d: Document.Parsed, id: string): YAMLMap | null {
	const seq = d.get("nodes", true);
	if (!isSeq(seq)) return null;
	for (const it of (seq as YAMLSeq).items) if (isMap(it) && s((it as YAMLMap).get("id")) === id) return it as YAMLMap;
	return null;
}

export interface NewWorkflow {
	id: string; title?: string; about?: string; parent?: string; node?: string;
	/** `module` (+ its `inputs`): one app compute module as the whole step (lib/modules). */
	steps: { python?: string; dag?: string; skills?: string[]; workflows?: ChainStage[]; module?: string; inputs?: Record<string, unknown> };
	inputs?: Record<string, unknown>; data?: string[]; compute?: { site?: string; gpu?: string };
	feedback?: FeedbackStep[]; notes?: string; goal?: AppGoal | null;
}

/** Append workflows (always `run: manual` — nothing new runs on its own). */
export function addWorkflows(text: string, entries: NewWorkflow[], node?: SpecNode): string {
	const d = doc(text);
	const ids = new Set(readAppSpec(text).workflows.map((w) => w.id));
	for (const e of entries) {
		if (!/^[a-z][a-z0-9_]{0,47}$/.test(e.id)) throw new Error(`"${e.id}" can't be a workflow id: use lower-case letters, digits and _`);
		if (ids.has(e.id)) throw new Error(`There is already a workflow called "${e.id}"`);
		if (e.parent && !ids.has(e.parent)) throw new Error(`There is no workflow "${e.parent}" to make a version of`);
		if (e.steps.workflows) {
			const stages = chainStages(e.steps);
			if (!stages.length) throw new Error("A workflow needs at least one step");
			for (const st of stages) {
				if (stageKind(st) !== "workflow") continue; // a service, op, Python or graph node runs no other workflow
				if (st.use === e.id) throw new Error(`"${e.id}" can't be a stage of itself`);
				if (!ids.has(st.use)) throw new Error(`There is no workflow "${st.use}" to chain`);
			}
		}
		ids.add(e.id);
	}
	if (node) {
		if (findNode(d, node.id)) throw new Error(`There is already a node "${node.id}"`);
		seqAt(d, "nodes").add(d.createNode({ id: node.id, title: node.title, parent: node.parent }));
	}
	const seq = seqAt(d, "workflows");
	for (const e of entries) {
		const entry: Obj = { id: e.id };
		if (e.title) entry.title = e.title;
		if (e.about) entry.about = e.about;
		if (e.notes) entry.notes = e.notes;
		if (e.parent) entry.parent = e.parent;
		if (e.node) entry.node = e.node;
		entry.run = "manual";
		entry.steps = e.steps.workflows
			? { workflows: e.steps.workflows.map((st) => {
				if (typeof st === "string") return st;
				// A node is written as given (lib/step-graph toSpecNodes made it), minus empty inputs;
				// a plain `{use}` stays the bare id it always was.
				const o: Obj = { ...(st as Obj) };
				if (!o.inputs || !Object.keys(o.inputs as Obj).length) delete o.inputs;
				return "use" in o && Object.keys(o).length === 1 ? String(o.use) : o;
			}) }
			: e.steps;
		if (e.inputs && Object.keys(e.inputs).length) entry.inputs = e.inputs;
		if (e.data?.length) entry.data = e.data;
		if (e.compute && Object.values(e.compute).some(Boolean)) entry.compute = Object.fromEntries(Object.entries(e.compute).filter(([, v]) => v));
		if (e.feedback?.length) entry.feedback = e.feedback.map(feedbackOut);
		if (e.goal?.statement.trim()) entry.goal = goalOut(e.goal);
		seq.add(d.createNode(entry));
	}
	return String(d);
}

/** Place a workflow in a node, or (null) directly under its parent / the app. */
export function setWorkflowNode(text: string, workflowId: string, node: string | null): string {
	const d = doc(text);
	const w = findWorkflow(d, workflowId);
	if (!w) throw new Error(`No workflow "${workflowId}"`);
	if (node && !findNode(d, node)) throw new Error(`No node "${node}"`);
	if (node) w.set("node", node); else w.delete("node");
	return String(d);
}

/** Ids of everything a node contains, transitively (for cycle checks). */
function nodeDescendants(text: string, id: string): Set<string> {
	const sp = readAppSpec(text);
	const out = new Set<string>();
	const walk = (p: string) => { for (const n of sp.nodes) if (n.parent === p && !out.has(n.id)) { out.add(n.id); walk(n.id); } };
	walk(id);
	return out;
}

export function addNode(text: string, title: string, parent: string): { text: string; id: string } {
	const sp = readAppSpec(text);
	if (!title.trim()) throw new Error("Give the node a name");
	if (!sp.workflows.some((w) => w.id === parent) && !sp.nodes.some((n) => n.id === parent)) throw new Error(`No workflow or node "${parent}" to put it under`);
	const id = nodeIdFrom(title, [...sp.nodes.map((n) => n.id), ...sp.workflows.map((w) => w.id)]);
	const d = doc(text);
	seqAt(d, "nodes").add(d.createNode({ id, title: title.trim(), parent }));
	return { text: String(d), id };
}

export function renameNode(text: string, id: string, title: string): string {
	if (!title.trim()) throw new Error("Give the node a name");
	const d = doc(text);
	const n = findNode(d, id);
	if (!n) throw new Error(`No node "${id}"`);
	n.set("title", title.trim());
	return String(d);
}

/** Put a node under another workflow or node (never inside itself). */
export function moveNode(text: string, id: string, parent: string): string {
	if (id === parent || nodeDescendants(text, id).has(parent)) throw new Error("A node can't go inside itself");
	const sp = readAppSpec(text);
	if (!sp.workflows.some((w) => w.id === parent) && !sp.nodes.some((n) => n.id === parent)) throw new Error(`No workflow or node "${parent}"`);
	const d = doc(text);
	const n = findNode(d, id);
	if (!n) throw new Error(`No node "${id}"`);
	n.set("parent", parent);
	return String(d);
}

/** Remove a node; everything in it moves up to the node's own parent. Nothing is deleted. */
export function removeNode(text: string, id: string): string {
	const sp = readAppSpec(text);
	const gone = sp.nodes.find((n) => n.id === id);
	if (!gone) throw new Error(`No node "${id}"`);
	const upIsNode = sp.nodes.some((n) => n.id === gone.parent);
	const d = doc(text);
	for (const w of sp.workflows.filter((w) => w.node === id)) {
		const m = findWorkflow(d, w.id);
		if (!m) continue;
		if (upIsNode) m.set("node", gone.parent); else m.delete("node");
	}
	for (const n of sp.nodes.filter((n) => n.parent === id)) findNode(d, n.id)?.set("parent", gone.parent);
	const seq = d.get("nodes", true) as YAMLSeq;
	seq.items = seq.items.filter((it) => !(isMap(it) && s((it as YAMLMap).get("id")) === id));
	return String(d);
}

/**
 * Remove one experiment from `experiments:` (by `id`, or legacy `name`).
 * Its results stay in the app's ledger; only the definition leaves the spec
 * (2026-12-07, operator: "no way to delete an experiment node on the graph").
 */
export function removeExperiment(text: string, id: string): string {
	const d = doc(text);
	const seq = d.get("experiments", true);
	const items = isSeq(seq) ? seq.items : [];
	const keep = items.filter((it) => !(isMap(it) && (s(it.get("id")) || s(it.get("name"))) === id));
	if (keep.length === items.length) throw new Error(`No experiment "${id}" in this app's spec`);
	(seq as YAMLSeq).items = keep;
	return String(d);
}

/**
 * Replace a workflow's feedback steps (metrics, service, gate). A step that was
 * already there is edited in place, so its comments and style survive; new
 * steps are appended in the order given; steps left out are removed.
 */
export function setFeedback(text: string, workflowId: string, feedback: FeedbackStep[]): string {
	const d = doc(text);
	const w = findWorkflow(d, workflowId);
	if (!w) throw new Error(`No workflow "${workflowId}"`);
	if (!feedback.length) {
		w.delete("feedback");
		return String(d);
	}
	const old = w.get("feedback", true);
	if (!isSeq(old)) {
		w.set("feedback", d.createNode(feedback.map(feedbackOut)));
		return String(d);
	}
	const byStep = new Map<string, YAMLMap>();
	for (const it of old.items) if (isMap(it)) byStep.set(s(it.get("step")), it as YAMLMap);
	old.items = feedback.map((f) => {
		const m = byStep.get(f.step);
		if (!m) return d.createNode(feedbackOut(f));
		byStep.delete(f.step); // a step listed twice gets a fresh entry the second time
		if (f.service) m.set("service", f.service); else m.delete("service");
		const was = feedbackOf([m.toJSON()])[0]?.metrics ?? [];
		if (JSON.stringify(was) !== JSON.stringify(f.metrics)) m.set("metrics", d.createNode(metricsOut(f)));
		if (f.gate?.trim()) m.set("gate", f.gate.trim()); else m.delete("gate");
		if (f.module) m.set("module", f.module); else m.delete("module");
		if (f.module && f.inputs && Object.keys(f.inputs).length) {
			if (JSON.stringify(obj(m.toJSON()).inputs ?? null) !== JSON.stringify(f.inputs)) m.set("inputs", d.createNode(f.inputs));
		} else m.delete("inputs");
		return m;
	});
	return String(d);
}

// ── versions of an experiment ─────────────────────────────────────────────
//
// A researcher adds versions to an existing experiment from its panel (round
// 10, 2026-11-28: the only ways were the chat — which could not read the app's
// notes — or hand-editing YAML). Text in, text out, comments kept.

/** `title` is the name people read (the map, the panel); `id` the spec's key. */
export interface NewVersion { id: string; title?: string; about?: string; inputs: Record<string, unknown> }

function findExperiment(d: Document.Parsed, id: string): YAMLMap | null {
	const seq = d.get("experiments", true);
	if (!isSeq(seq)) return null;
	for (const it of (seq as YAMLSeq).items) if (isMap(it) && s((it as YAMLMap).get("id")) === id) return it as YAMLMap;
	return null;
}

/** The inputs a version of workflow `wfId` can set: its own, or for a chain
 *  every stage's (a version's inputs reach every stage). */
export function versionInputs(spec: AppSpec, wfId: string): string[] {
	const wf = spec.workflows.find((w) => w.id === wfId);
	if (!wf) return [];
	const names = new Set(Object.keys(wf.inputs));
	for (const st of chainStages(wf.steps)) {
		for (const k of Object.keys(spec.workflows.find((w) => w.id === st.use)?.inputs ?? {})) names.add(k);
	}
	return [...names];
}

/** The ids an experiment already declares (versions, or older `arms`). */
export function versionIds(text: string, experimentId: string): string[] {
	const d = parseDocument(text || "");
	const e = d.errors.length ? null : findExperiment(d as Document.Parsed, experimentId);
	if (!e) return [];
	const out: string[] = [];
	for (const key of ["versions", "arms"]) {
		const seq = e.get(key, true);
		if (isSeq(seq)) for (const it of (seq as YAMLSeq).items) if (isMap(it)) out.push(s((it as YAMLMap).get("id")));
	}
	return out.filter(Boolean);
}

/** A starting point for new versions: the experiment's first version as YAML,
 *  renamed, so the reader edits a real example instead of a blank box. */
export function versionTemplate(text: string, experimentId: string): string {
	const d = parseDocument(text || "");
	const e = d.errors.length ? null : findExperiment(d as Document.Parsed, experimentId);
	const seq = e?.get("versions", true);
	const first = isSeq(seq) ? (seq as YAMLSeq).items.find(isMap) : null;
	const base = first ? obj((first as YAMLMap).toJSON()) : {};
	const inputs = obj(base.inputs);
	const entry: Obj = { id: `${s(base.id) || "version"}_2`, about: "What this version changes, and why it might win" };
	if (Object.keys(inputs).length) entry.inputs = inputs;
	return stringify([entry], { lineWidth: 0 });
}

/**
 * New versions as the reader typed or pasted them: a YAML/JSON list of
 * `{id, about?, inputs?}` (one mapping counts as a list of one). Every problem
 * comes back in words; `versions` holds only the ones that can be added.
 */
export function parseNewVersions(text: string, taken: Iterable<string>, inputNames?: string[]): { versions: NewVersion[]; problems: string[] } {
	const problems: string[] = [];
	let raw: unknown;
	try { raw = parse(text || ""); } catch (e) { return { versions: [], problems: [`That isn't valid YAML or JSON: ${String((e as Error).message).split("\n")[0]}`] }; }
	const items = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
	if (!items.length) return { versions: [], problems: ["Write at least one version: a list of entries with an id and inputs."] };
	const seen = new Set(taken);
	const allowed = inputNames && inputNames.length ? new Set(inputNames) : null;
	const versions: NewVersion[] = [];
	items.forEach((it, i) => {
		const o = obj(it);
		const id = s(o.id).trim();
		const where = id ? `"${id}"` : `Entry ${i + 1}`;
		if (!/^[a-z][a-z0-9_]{0,47}$/.test(id)) { problems.push(`${where}: an id is lower-case letters, digits and _ (it starts with a letter).`); return; }
		if (seen.has(id)) { problems.push(`${where}: there is already a version with that id.`); return; }
		const inputs = obj(o.inputs);
		const unknown = allowed ? Object.keys(inputs).filter((k) => !allowed.has(k)) : [];
		if (unknown.length) { problems.push(`${where}: ${unknown.join(", ")} ${unknown.length > 1 ? "aren't inputs" : "isn't an input"} of this experiment's workflow, so ${unknown.length > 1 ? "they" : "it"} would be ignored. Its inputs: ${[...allowed!].join(", ")}.`); return; }
		const extra = Object.keys(o).filter((k) => !["id", "title", "about", "inputs"].includes(k));
		if (extra.length) { problems.push(`${where}: put ${extra.join(", ")} under inputs (a version has only id, title, about and inputs).`); return; }
		seen.add(id);
		versions.push({ id, ...(s(o.title).trim() ? { title: s(o.title).trim() } : {}), ...(s(o.about).trim() ? { about: s(o.about).trim() } : {}), inputs });
	});
	return { versions, problems };
}

/** Append versions to an experiment's `versions:` (the simple scheme). */
export function addVersions(text: string, experimentId: string, versions: NewVersion[]): string {
	const d = doc(text);
	const e = findExperiment(d, experimentId);
	if (!e) throw new Error(`There is no experiment "${experimentId}" in this app's spec`);
	const taken = new Set(versionIds(text, experimentId));
	// An experiment made by New experiment (or an older app) keeps its versions
	// under `arms`. Add to that list, in the entries' own shape: the settings sit
	// beside the id, which is how the experiment already reads them back.
	if (isSeq(e.get("arms", true)) && !isSeq(e.get("versions", true))) {
		const arms = e.get("arms", true) as unknown as YAMLSeq;
		for (const v of versions) {
			if (taken.has(v.id)) throw new Error(`There is already a version "${v.id}"`);
			const clash = Object.keys(v.inputs).filter((k) => k === "id" || k === "title" || k === "description");
			if (clash.length) throw new Error(`"${clash.join('", "')}" can't be a setting of "${experimentId}": a version already uses that word for its own name.`);
			taken.add(v.id);
			const arm: Obj = { id: v.id };
			if (v.title) arm.title = v.title;
			if (v.about) arm.description = v.about;
			Object.assign(arm, v.inputs);
			arms.add(d.createNode(arm));
		}
		return String(d);
	}
	const cur = e.get("versions", true);
	let seq: YAMLSeq;
	if (isSeq(cur)) seq = cur as YAMLSeq;
	else { seq = new YAMLSeq(); e.set("versions", seq); }
	for (const v of versions) {
		if (taken.has(v.id)) throw new Error(`There is already a version "${v.id}"`);
		taken.add(v.id);
		const entry: Obj = { id: v.id };
		if (v.title) entry.title = v.title;
		if (v.about) entry.about = v.about;
		if (Object.keys(v.inputs).length) entry.inputs = v.inputs;
		seq.add(d.createNode(entry));
	}
	return String(d);
}
