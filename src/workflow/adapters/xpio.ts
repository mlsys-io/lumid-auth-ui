// xpio.ts — the xpio app-loop dialect (a `loops[]` entry in .xpcloud.yaml).
//
// Two honest shapes, and the difference between them is a CONTRACT, not a
// rendering preference:
//
//   Pattern A (runner-driven):  trigger -> step -> step -> … -> knowledge
//     steps[] is ORDERED, so the edge set is fully determined by index and
//     carries no information of its own.
//
//   Pattern B (command-driven): trigger -> engine =declared=> skill
//     the engine is the real execution unit; skills_invoked[] hangs off
//     DASHED edges because the contract enforces NO ordering for them. Drawing
//     those as a pipeline would assert a sequence that does not exist.
//
// That is why WfCapabilities.rewire is FALSE here. There is no edge for a user
// to draw in either pattern: in A the order is the array, in B there is no
// order at all. Offering a connect handle would be offering scissors the
// contract forbids.
//
// Lifted from components/workflow/WorkflowCanvas.tsx, with one bug fixed —
// see stageOf below.

import { parse as parseYaml } from "yaml";
import { LOOP_STAGES, type LoopStageKey } from "@/components/workflow/LoopOrbit";
import type { LoopChainStage, LoopDefinition, MeCycleDetail, MeCycleStep } from "@/api/me";
import { describeSchedule } from "@/lib/schedule";
import { stageRowWords } from "@/lib/run-graph";
import {
	emptyGraph,
	type WfBadge, type WfCapabilities, type WfEdge, type WfNode,
	type WfStatus, type WorkflowGraph,
} from "../model";

/**
 * Editing is per-step; the topology is the array order, so `rewire` is off and
 * `reorder` carries the real intent. `addNode`/`removeNode` edit steps[].
 */
export const XPIO_CAPABILITIES: WfCapabilities = {
	addNode: true,
	removeNode: true,
	rewire: false,
	reorder: true,
	renameNode: true,
	positions: "derived",
	palette: ["step"],
};

/**
 * Read-only: what you get when the caller has a parsed LoopDefinition object
 * rather than the document text. me.workflowDetail returns exactly that, so
 * there is no document to patch and nothing can be edited — say so honestly
 * instead of offering controls that would silently do nothing.
 */
export const XPIO_READONLY_CAPABILITIES: WfCapabilities = {
	addNode: false, removeNode: false, rewire: false, reorder: false,
	renameNode: false, positions: "derived", palette: [],
};

/**
 * Map a step id to its canonical stage. Cycle truth wins; otherwise match
 * canonical names; otherwise spread linearly, since id order IS the contract's
 * execution order for Pattern A.
 *
 * `idx`/`total` must be the STEP index and step count. The old caller in
 * WorkflowCanvas passed `nodes.indexOf(n)` and `nodes.length` when painting the
 * stage bands — indices into an array that also held the trigger node and any
 * already-unshifted band nodes — so for custom step names that fall through to
 * the positional heuristic, the band and the node's own stage label could
 * disagree. Here the stage is computed ONCE per step and stored on the node, so
 * there is no second caller to get it wrong (and no O(n²) indexOf).
 */
export function stageOf(stepID: string, idx: number, total: number, cycleStage?: string): LoopStageKey | "other" {
	if (cycleStage && LOOP_STAGES.some((s) => s.key === cycleStage)) return cycleStage as LoopStageKey;
	const id = stepID.toLowerCase();
	for (const s of LOOP_STAGES) {
		if (id === s.key || id.startsWith(s.key) || id.includes(s.key)) return s.key;
	}
	const slot = Math.min(LOOP_STAGES.length - 1, Math.floor((idx / Math.max(1, total)) * LOOP_STAGES.length));
	return LOOP_STAGES[slot].key;
}

function statusOf(cs: MeCycleStep | undefined, declared: boolean, running: boolean): WfStatus {
	if (running && !cs) return declared ? "declared" : "running";
	if (declared && !cs) return "declared";
	if (!cs) return "pending";
	if (cs.ok === false) return "failed";
	return "succeeded";
}

/** The step's stable id, matching the runner's step_id. */
function stepKey(st: { id?: string; skill?: string }, i: number): string {
	return st.id || st.skill || `step-${i + 1}`;
}

export interface ProjectXpioOpts {
	cycle?: MeCycleDetail | null;
	running?: boolean;
	/** Omit the stage bands (showcase thumbnails do). */
	bands?: boolean;
	/**
	 * Where this loop lives in the document, so node.path points at the real
	 * thing. A `.xpcloud.yaml` holds MANY loops — lumid-research-digest has one,
	 * mbb-ai has two — and an edit rooted at `steps[0]` instead of
	 * `loops[1].steps[0]` would silently rewrite a different loop.
	 */
	pathPrefix?: (string | number)[];
	/** Chain stages: a title per stage id (e.g. the used workflow's display name). Wins over the id. */
	stageTitles?: Record<string, string>;
}

/** A chain workflow's stages, or null when the definition carries none (an identity that predates C4, or
 *  any engine that is not a chain). Entries without an id are dropped: nothing could name them. */
export function chainStagesOf(def: LoopDefinition): LoopChainStage[] | null {
	const raw = def.engine?.stages;
	if (!Array.isArray(raw)) return null;
	const list = raw.filter((st): st is LoopChainStage => !!st && typeof st === "object" && typeof st.loop === "string" && st.loop.trim() !== "");
	return list.length ? list : null;
}

/** The hidden helper that holds a measured workflow's own steps (LumidOS spec_v2.own_steps_loop). */
const OWN_STEPS = /__steps$/;

/** What a stage is called on its node: a title when one is known, else its id. */
export function stageLabel(st: LoopChainStage, titles?: Record<string, string>): string {
	const id = String(st.loop ?? "").trim();
	const t = titles?.[id] || (typeof st.title === "string" && st.title.trim()) || (typeof st.display_name === "string" && st.display_name.trim()) || "";
	if (t) return t;
	if (OWN_STEPS.test(id)) return "Own steps";
	return id;
}

/** The one line under a stage's title: what kind of node it is. */
function stageSubtitle(st: LoopChainStage): string {
	if (typeof st.module === "string" && st.module) return `measured by ${st.module}`;
	if (typeof st.python === "string" && st.python) return `python: ${st.python}`;
	if (typeof st.dag === "string" && st.dag) return `graph: ${st.dag}`;
	if (st.op != null) {
		const op = typeof st.op === "object" ? (st.op as Record<string, unknown>).op : st.op;
		return op ? `op: ${String(op)}` : "op";
	}
	return "workflow";
}

/** Each stage's parents, by id: its `needs` when written (`[]` = starts right away), else the stage listed
 *  before it — the same rule as LumidOS spec_v2.stage_parents. Names that are not stages are dropped. */
function stageParents(stages: LoopChainStage[]): string[][] {
	const ids = new Set(stages.map((st) => String(st.loop)));
	return stages.map((st, i) => {
		if (Array.isArray(st.needs)) return st.needs.map(String).filter((n) => ids.has(n) && n !== st.loop);
		return i === 0 ? [] : [String(stages[i - 1].loop)];
	});
}

/**
 * Project one loop definition into the graph model.
 *
 * Both patterns share the trigger head and the optional knowledge sink; they
 * differ in the middle and in `layout`, which tells the renderer whether to
 * stack a column with stage bands or fan out beneath an engine.
 */
/**
 * A loop may declare one experiment or several (`experiment: [a, b]` — the
 * quant-research backtest loop feeds backtest_evidence AND backtest_performance).
 * The badge and subtitle were built from the raw value, so an ARRAY reached
 * WfNodeCard as a badge label and `label.toLowerCase()` threw: every Backtest
 * run's pipeline replaced the page with "g.label.toLowerCase is not a function"
 * (reported 2026-09-22 and again 2026-09-25). Always hand the canvas a string.
 */
export function experimentLabel(v: unknown): string {
	if (Array.isArray(v)) return v.map((x) => String(x)).join(", ");
	return v == null ? "" : String(v);
}

export function projectXpio(def: LoopDefinition, opts: ProjectXpioOpts = {}): WorkflowGraph {
	const { cycle, running = false, bands = true, pathPrefix = [] } = opts;
	const at = (...rest: (string | number)[]) => [...pathPrefix, ...rest];
	const g = emptyGraph("xpio", def.name || "");
	g.direction = "TB";

	const cycleByStep = new Map<string, MeCycleStep>();
	for (const s of cycle?.steps || []) cycleByStep.set(s.step_id, s);

	const nodes: WfNode[] = [];
	const edges: WfEdge[] = [];

	const schedule = def.schedule || "";
	const manual = schedule === "@trigger" || schedule === "" || schedule === "manual";
	nodes.push({
		id: "trigger",
		kind: { family: "io", role: "trigger" },
		label: manual ? "Manual trigger" : describeSchedule(schedule),
		subtitle: "trigger",
		params: { schedule },
		path: at("schedule"),
		inputs: [],
		outputs: [{ id: "out", kind: "control" }],
		status: running ? "running" : "succeeded",
	});

	const steps = def.steps || [];
	const patternA = steps.length > 0;
	const chain = patternA ? null : chainStagesOf(def);

	if (chain) {
		// A chain (engine.type: chain): one node per stage, in the order written, edges by `needs`
		// (else the stage before; the first, and any root, hangs off the trigger). Per-stage status
		// comes from the latest cycle's summary.stages[] rows.
		g.layout = bands ? "column-bands" : "column";
		const rows = new Map<string, Record<string, unknown>>();
		const rawRows = (cycle?.summary as { stages?: unknown } | undefined)?.stages;
		for (const r of Array.isArray(rawRows) ? rawRows : []) {
			if (r && typeof r === "object") {
				const id = String((r as Record<string, unknown>).loop ?? (r as Record<string, unknown>).step ?? "").trim();
				if (id) rows.set(id, r as Record<string, unknown>);
			}
		}
		const parents = stageParents(chain);
		let runningMarked = false;
		chain.forEach((st, i) => {
			const id = String(st.loop).trim();
			const measure = typeof st.module === "string" && st.module.trim() !== "";
			const stage: LoopStageKey | "other" = measure ? "analyze" : stageOf(id, i, chain.length);
			const row = rows.get(id);
			let status: WfStatus;
			let run: WfNode["run"];
			if (row) {
				const w = stageRowWords(row);
				status = w.status;
				if (status === "running") runningMarked = true;
				const dur = typeof row.duration_s === "number" ? row.duration_s : undefined;
				run = status === "failed" ? { error: w.said || "failed", duration_s: dur } : { summary: w.said || undefined, duration_s: dur };
			} else if (running && !runningMarked) {
				// A live run that has not reported this stage yet: the first such stage is the one running.
				status = "running";
				runningMarked = true;
			} else {
				status = "pending";
			}
			const badges: WfBadge[] = [];
			if (measure) badges.push({ kind: "measurement", label: "measurement", title: `a separate measurement (${st.module}) scores the work` });
			nodes.push({
				id: `stage:${id}`,
				kind: { family: "xpio-step", stage },
				label: stageLabel(st, opts.stageTitles),
				subtitle: stageSubtitle(st),
				params: { ...st },
				path: at("engine", "stages", i),
				inputs: [{ id: "in", kind: "control" }],
				outputs: [{ id: "out", kind: "control" }],
				group: stage,
				status,
				run,
				badges: badges.length ? badges : undefined,
			});
			const from = parents[i].length ? parents[i].map((p) => `stage:${p}`) : ["trigger"];
			from.forEach((src, k) => edges.push({ id: `e:c${i}${k ? `.${k}` : ""}`, source: src, target: `stage:${id}`, rel: "data" }));
		});
	} else if (patternA) {
		g.layout = bands ? "column-bands" : "column";
		steps.forEach((st, i) => {
			const id = stepKey(st, i);
			const cs = cycleByStep.get(id);
			const stage = stageOf(id, i, steps.length, cs?.stage);
			const badges: WfBadge[] = [];
			if (st.experiment) badges.push({ kind: "experiment", label: experimentLabel(st.experiment), title: "runs an experiment" });
			if (st.knowledge_agent) badges.push({ kind: "knowledge", label: String(st.knowledge_agent), title: "writes to a knowledge bank" });
			nodes.push({
				id: `step:${id}`,
				kind: { family: "xpio-step", stage },
				label: id,
				subtitle: st.skill || "",
				params: { ...st },
				path: at("steps", i),
				inputs: [{ id: "in", kind: "control" }],
				outputs: [{ id: "out", kind: "control" }],
				group: stage,
				status: statusOf(cs, false, running),
				run: cs ? { duration_s: cs.duration_s, summary: cs.output_summary, error: cs.error } : undefined,
				badges: badges.length ? badges : undefined,
			});
			edges.push({
				id: `e:${i}`,
				source: i === 0 ? "trigger" : `step:${stepKey(steps[i - 1], i - 1)}`,
				target: `step:${id}`,
				rel: "data",
			});
		});
	} else {
		g.layout = "column";
		const engineLabel = def.engine?.module || def.engine?.type || "engine";
		// A cycle with recorded step errors, or an explicit ok:false, failed.
		const summary = cycle?.summary as { step_errors?: unknown[]; ok?: boolean } | undefined;
		const engineStatus: WfStatus = running
			? "running"
			: cycle
				? (summary?.step_errors?.length || summary?.ok === false ? "failed" : "succeeded")
				: "pending";
		const badges: WfBadge[] = [];
		if (def.engine?.experiment) badges.push({ kind: "experiment", label: experimentLabel(def.engine.experiment), title: "runs an experiment" });
		nodes.push({
			id: "engine",
			kind: { family: "xpio-engine" },
			label: `command: ${engineLabel}`,
			subtitle: def.engine?.experiment ? `experiment: ${experimentLabel(def.engine.experiment)}` : "Pattern B engine",
			params: { ...(def.engine || {}) },
			path: at("engine"),
			inputs: [{ id: "in", kind: "control" }],
			outputs: [{ id: "out", kind: "control" }],
			status: engineStatus,
			badges: badges.length ? badges : undefined,
		});
		edges.push({ id: "e:t", source: "trigger", target: "engine", rel: "data" });

		(def.skills_invoked || []).forEach((sk, i) => {
			const cs = cycleByStep.get(sk);
			nodes.push({
				id: `skill:${sk}`,
				kind: { family: "xpio-step", stage: "other" },
				label: sk,
				subtitle: cs ? "" : "declared",
				params: { skill: sk },
				path: at("skills_invoked", i),
				inputs: [{ id: "in", kind: "control" }],
				outputs: [],
				status: statusOf(cs, true, running),
				run: cs ? { duration_s: cs.duration_s, summary: cs.output_summary, error: cs.error } : undefined,
			});
			edges.push({
				id: `e:s${i}`,
				source: "engine",
				target: `skill:${sk}`,
				// Dashed, unordered, labelled "declared" — see the file header.
				rel: cs ? "data" : "declared",
				label: cs ? undefined : "declared",
			});
		});
	}

	if (def.knowledge_agent) {
		nodes.push({
			id: "knowledge",
			kind: { family: "io", role: "sink" },
			label: def.knowledge_agent,
			subtitle: "knowledge bank",
			params: { knowledge_agent: def.knowledge_agent },
			path: at("knowledge_agent"),
			inputs: [{ id: "in", kind: "data" }],
			outputs: [],
			group: "learn",
			status: "succeeded",
		});
		const last = patternA ? `step:${stepKey(steps[steps.length - 1], steps.length - 1)}` : chain ? `stage:${String(chain[chain.length - 1].loop).trim()}` : "engine";
		edges.push({ id: "e:knowledge", source: last, target: "knowledge", rel: "data" });
	}

	g.nodes = nodes;
	g.edges = edges;
	g.meta = {
		schedule: def.schedule,
		mode: def.mode,
		description: def.description,
		goal: def.goal,
		datasets: def.datasets,
		pattern: patternA ? "A" : chain ? "chain" : "B",
	};
	return g;
}

/** True when a loop declares nothing renderable — the caller should render nothing. */
export function isEmptyLoop(def: LoopDefinition): boolean {
	return !def.steps?.length
		&& !def.skills_invoked?.length
		&& !def.engine?.type
		&& !def.engine?.module;
}


// ---------------------------------------------------------------------------
// Parsing a document
// ---------------------------------------------------------------------------

export interface XpioManifest {
	name?: string;
	display_name?: string;
	loops?: LoopDefinition[];
	[k: string]: unknown;
}

/**
 * Locate a loop inside whatever was handed to us.
 *
 * Three shapes reach this code and all three are legitimate: a whole
 * `.xpcloud.yaml` with a `loops[]` array, a single loop lifted out of one, and
 * (from `me.workflowDetail`) a parsed object with no text behind it at all.
 * Returns the loop plus the path prefix an edit must be rooted at.
 */
export function locateLoop(
	doc: XpioManifest | LoopDefinition,
	which?: string | number,
): { loop: LoopDefinition; prefix: (string | number)[]; loops: string[] } {
	const loops = (doc as XpioManifest).loops;
	if (Array.isArray(loops) && loops.length) {
		const names = loops.map((l, i) => l?.name || `loop ${i + 1}`);
		let idx = 0;
		if (typeof which === "number") idx = which;
		else if (typeof which === "string") {
			const found = loops.findIndex((l) => l?.name === which);
			if (found >= 0) idx = found;
		}
		idx = Math.max(0, Math.min(loops.length - 1, idx));
		return { loop: loops[idx] ?? {}, prefix: ["loops", idx], loops: names };
	}
	// A bare loop: the document IS the loop, so edits are rooted at its top.
	return { loop: doc as LoopDefinition, prefix: [], loops: [] };
}

export function parseXpio(text: string, which?: string | number, opts: ProjectXpioOpts = {}): WorkflowGraph {
	let doc: XpioManifest;
	try {
		doc = (parseYaml(text) || {}) as XpioManifest;
	} catch (e) {
		const g = emptyGraph("xpio");
		g.diagnostics = [{ level: "error", message: String((e as Error).message || e) }];
		return g;
	}
	const { loop, prefix, loops } = locateLoop(doc, which);
	const g = projectXpio(loop, { ...opts, pathPrefix: prefix });
	g.meta = { ...g.meta, app: doc.name ?? doc.display_name, loops, loopPath: prefix };
	if (isEmptyLoop(loop)) {
		g.diagnostics.push({
			level: "warning",
			message: loops.length
				? `Loop "${loop.name ?? "?"}" declares neither steps[] nor an engine, so it has nothing to run.`
				: "This document declares no loop — expected `loops:` or a loop's own `steps:` / `engine:`.",
		});
	}
	return g;
}
