// workflow-dag — a Studio workflow drawn whole, as ONE DAG (2026-12-08,
// operator: "Inputs in steps not a DAG node? When I click draw it, I don't see
// any node" → "move 'how is a run judged' totally to steps, as a DAG node" →
// "same for Data and Inputs tab - they should also be two nodes in the DAG" →
// "a side panel for node selection/goal/compute selection and name").
//
//   Data ─┐
//         ├─▶ step ─▶ step ─▶ … ─▶ Measure
//   Inputs┘
//
// Steps are service steps (one node each), a drawn step graph (its ops, as
// drawn — its own input nodes fold into the one Inputs node), a Python step, or
// none: then a dashed "Add a step" sits where they go. No measurement yet → a
// dashed "Measure each run". The graph is a projection for the canvas; every
// node's settings are edited in the side panel, never on the canvas.

import type { WfEdge, WfNode, WorkflowGraph } from "@/workflow/model";
import { emptyGraph } from "@/workflow/model";
import type { NodeInput } from "@/lib/workflow-graph";

export const DAG_DATA = "lumid:data";
export const DAG_INPUTS = "lumid:inputs";
export const DAG_ADD = "lumid:add";
export const DAG_MEASURE_NEW = "lumid:measure-new";
export const dagMeasureId = (step: string) => `lumid:measure:${step}`;
/** A step's node id, whatever its type (the name predates op / Python / graph steps). */
export const dagServiceId = (use: string) => `lumid:service:${use}`;
export const DAG_OWN = "lumid:own";

export interface DagParts {
	/** What it reads, by name ("MLSys exercises"); none → the node says "no data". */
	data: string[];
	inputs: NodeInput[];
	/** The steps (a step graph's nodes, lib/step-graph) in run order, with what each
	 *  said on the latest run. `needs` = its parents (absent = the step before);
	 *  `role` = its type's icon; `badge` = its settings in words ("2 tries · 60 s"). */
	services?: Array<{ use: string; title: string; said?: string; status?: WfNode["status"]; needs?: string[];
		role?: "service" | "op" | "python" | "graph" | "workflow"; badge?: string;
		/** Hover only: what the step is, in its service's or op's words. */
		about?: string;
		/** A `{module: …}` step the workflow's feedback names: it is the run's measurement, not part of the work.
		 *  The service it runs; the card wears a "measurement" badge. */
		measurement?: string }>;
	/** A drawn step graph (lumilake/flowmesh projection): its op nodes and edges are drawn as they are. */
	drawn?: WorkflowGraph | null;
	/** A Python step, or any other steps shown as one node. */
	own?: { title: string; words: string } | null;
	measures: Array<{ step: string; title: string; said?: string; status?: WfNode["status"];
		/** Hover only: the numbers it reports, in words, and its gate. */
		metrics?: string[]; gate?: string }>;
	/** Offer the dashed "Add a step" / "Measure each run" nodes (the editor, not the panel). */
	placeholders?: boolean;
	/** Steps only, no Data / Inputs pills (the run page draws what ran). */
	bare?: boolean;
}

// One port in, one out: the canvas draws an edge only between handles, so a
// node without ports showed as a box with no lines (2026-12-08). Data and
// Inputs only feed; the dashed placeholders say what goes there.
const IN = [{ id: "in", kind: "data" as const }], OUT = [{ id: "out", kind: "data" as const }];
/**
 * What a step's card is called, and the line under it. A measurement step named for its stage of the loop
 * (onboarding's `analyze`, which runs `grade_case`) keeps that stage's name, so the four boxes read
 * Observe → Hypothesize → Act → Analyze; the service's own name moves to the line under it. A step named
 * after its service (MLSys's `simulate`) keeps the service's title.
 */
export function stepCardTitle(stepId: string, moduleId: string | undefined, serviceTitle: string, said?: string): { title: string; said?: string } {
	const bare = (moduleId ?? "").split(/[/.]/).pop() ?? "";
	if (!moduleId || !stepId || stepId === bare || stepId === moduleId) return { title: serviceTitle, ...(said ? { said } : {}) };
	const words = stepId.replace(/[_-]+/g, " ").trim();
	const title = words.charAt(0).toUpperCase() + words.slice(1);
	if (!title || title.toLowerCase() === serviceTitle.toLowerCase()) return { title: serviceTitle, ...(said ? { said } : {}) };
	return { title, said: [serviceTitle, said].filter(Boolean).join(" · ") };
}

const node = (id: string, role: Extract<WfNode["kind"], { family: "lumid" }>["role"], label: string, subtitle?: string, extra: Partial<WfNode> = {}): WfNode => ({
	id, kind: { family: "lumid", role }, label, ...(subtitle ? { subtitle } : {}),
	params: role === "add" || id === DAG_MEASURE_NEW ? { placeholder: true } : {}, path: [],
	inputs: role === "data" || role === "inputs" ? [] : IN, outputs: OUT, ...extra,
});
const edge = (source: string, target: string): WfEdge => ({ id: `${source}->${target}`, source, target, rel: "data" });

/**
 * What a node says when the mouse is over it (2026-12-13, operator: "the workflow dag need to show something when
 * mouse hover over nodes"): its name, what kind of node it is, and a few labelled lines — the full text a card
 * shortens, what a step reads and runs after, every input with its value, what a measurement reports. The panel's
 * builder (`workflowDag`) writes `params.hover`; any other node (a drawn op, an imported graph) falls back to its
 * label, kind and whole subtitle (`nodeHover`).
 */
export interface NodeHover { title: string; kind: string; lines: Array<[string, string]> }
const ROLE_WORDS: Record<string, string> = {
	data: "What it reads", inputs: "Its inputs", service: "A service step", op: "An op step", python: "A Python step",
	graph: "A step graph", workflow: "Runs another workflow", steps: "Its steps", measure: "The measurement", add: "Add a step",
};
export function nodeHover(n: WfNode): NodeHover | null {
	const h = n.params?.hover as NodeHover | undefined;
	if (h && typeof h === "object" && Array.isArray(h.lines)) return h;
	if (n.synthetic || n.params?.placeholder) return null;
	const kind = n.kind.family === "lumid" ? ROLE_WORDS[n.kind.role] ?? "A step" : "kind" in n.kind && typeof (n.kind as { kind?: unknown }).kind === "string" ? String((n.kind as { kind: string }).kind) : "A step";
	const lines: Array<[string, string]> = [];
	if (n.subtitle) lines.push(["", n.subtitle]);
	if (n.status && n.status !== "declared") lines.push(["Last run", n.status]);
	return { title: n.label, kind, lines };
}

/** The few values that matter, on the node itself: "task 9.2 · profile protocol-v1.21 · +3". */
export function inputsSubtitle(inputs: NodeInput[], show = 2): string {
	if (!inputs.length) return "optional · none";
	const head = inputs.slice(0, show).map((i) => `${i.name} ${i.value.trim() ? i.value.split("\n")[0] : "default"}`);
	return [...head, ...(inputs.length > show ? [`+${inputs.length - show}`] : [])].join(" · ");
}

/** Rows the DAG takes top to bottom: Data/Inputs, each step, each measurement. */
export function dagRanks(g: WorkflowGraph): number {
	const depth = new Map<string, number>();
	const at = (id: string, seen = new Set<string>()): number => {
		if (depth.has(id)) return depth.get(id)!;
		if (seen.has(id)) return 0;
		seen.add(id);
		const ins = g.edges.filter((e) => e.target === id);
		const d = ins.length ? 1 + Math.max(...ins.map((e) => at(e.source, seen))) : 0;
		depth.set(id, d);
		return d;
	};
	return g.nodes.length ? 1 + Math.max(...g.nodes.map((n) => at(n.id))) : 0;
}

export function workflowDag(p: DagParts, direction: "LR" | "TB" = "LR"): WorkflowGraph {
	const g = emptyGraph("xpio", "workflow");
	g.direction = direction;
	g.layout = "dagre";
	g.meta = { tight: true };
	const nodes: WfNode[] = [];
	const edges: WfEdge[] = [];
	// Data and Inputs are where a run starts, never "not reached" by it: "declared" keeps them undimmed.
	const ran = [...(p.services ?? []), ...p.measures].some((x) => x.status);
	const start = ran ? { status: "declared" as const } : {};
	// Optional parts with nothing in them draw dashed (WfNodeCard's pill).
	const none = { params: { empty: true } };
	if (!p.bare) {
		const dataHover: NodeHover = { title: "Data", kind: ROLE_WORDS.data, lines: p.data.length ? p.data.map((d) => ["", d] as [string, string]) : [["", "None: its steps read only their inputs."]] };
		const inputsHover: NodeHover = { title: "Inputs", kind: ROLE_WORDS.inputs, lines: p.inputs.length
			? p.inputs.map((i) => [i.name, `${i.value.trim() ? i.value.split("\n")[0] : "its default"}${i.readBy.length ? ` · read by ${i.readBy.join(", ")}` : ""}`] as [string, string])
			: [["", "None: every step runs with its own defaults."]] };
		nodes.push(node(DAG_DATA, "data", "Data", p.data.length ? p.data.join(", ") : "optional · none", { ...start, ...(p.data.length ? { params: { hover: dataHover } } : { params: { empty: true, hover: dataHover } }) }));
		nodes.push(node(DAG_INPUTS, "inputs", "Inputs", inputsSubtitle(p.inputs, 1), { ...start, ...(p.inputs.length ? { params: { hover: inputsHover } } : { params: { empty: true, hover: inputsHover } }) }));
	}
	const sources = p.bare ? [] : [DAG_DATA, DAG_INPUTS];
	// The steps: entries (fed by Data + Inputs) and exits (feed the measurement).
	let entries: string[] = [], exits: string[] = [];
	// Measure → a step that runs after it, added once the measurement's node is there.
	const late: WfEdge[] = [];
	const drawnOps = (p.drawn?.nodes ?? []).filter((n) => n.kind.family !== "io" && !n.synthetic);
	if (p.services?.length) {
		// A graph: each step's parents are its needs (absent = the step before). Data and
		// Inputs feed the roots; the steps nothing else needs feed the measurement.
		const list = p.services;
		const known = new Set(list.map((s) => s.use));
		const measured = new Set(p.measures.map((m) => m.step));
		const all = (s: (typeof list)[number], i: number) => s.needs ?? (i ? [list[i - 1].use] : []);
		const parents = (s: (typeof list)[number], i: number) => all(s, i).filter((x) => known.has(x));
		// Steps that run after the measurement (they need its id, or need such a step):
		// the measurement feeds them, and they don't feed it.
		const after = new Set<string>();
		for (let changed = true; changed;) {
			changed = false;
			list.forEach((s, i) => { if (!after.has(s.use) && all(s, i).some((x) => measured.has(x) || after.has(x))) { after.add(s.use); changed = true; } });
		}
		const used = new Set<string>();
		list.forEach((s, i) => {
			const id = dagServiceId(s.use);
			const line = [s.said, s.badge].filter(Boolean).join(" · ");
			const runsAfter = all(s, i).map((x) => list.find((y) => y.use === x)?.title ?? (measured.has(x) ? "the measurement" : x));
			const hover: NodeHover = { title: s.title, kind: ROLE_WORDS[s.role ?? "service"], lines: [
				...(s.about ? [["", s.about] as [string, string]] : []),
				// `said` is the card's line ("reads task, base" or "Python · reads task…"): labelled when it is only the reads.
				...(s.said ? [/^reads\s+/i.test(s.said) ? ["Reads", s.said.replace(/^reads\s+/i, "")] as [string, string] : ["", s.said] as [string, string]] : []),
				...(s.badge ? [["Settings", s.badge] as [string, string]] : []),
				["Runs after", runsAfter.length ? runsAfter.join(", ") : "its inputs"],
			] };
			nodes.push(node(id, s.role ?? "service", s.title, line || undefined, { ...(s.status ? { status: s.status } : {}), params: { hover },
				...(s.measurement ? { badges: [{ kind: "measurement" as const, label: "measurement", title: `a separate measurement (${s.measurement}) scores the work` }] } : {}) }));
			for (const from of parents(s, i)) { edges.push(edge(dagServiceId(from), id)); if (!after.has(s.use)) used.add(from); }
			for (const m of all(s, i).filter((x) => measured.has(x))) late.push(edge(dagMeasureId(m), id));
		});
		entries = list.filter((s, i) => !all(s, i).length).map((s) => dagServiceId(s.use));
		exits = list.filter((s) => !used.has(s.use) && !after.has(s.use)).map((s) => dagServiceId(s.use));
	} else if (drawnOps.length) {
		const ids = new Set(drawnOps.map((n) => n.id));
		nodes.push(...drawnOps.map((n) => ({ ...n, inputs: IN, outputs: OUT })));
		const inner = (p.drawn?.edges ?? []).filter((e) => ids.has(e.source) && ids.has(e.target));
		edges.push(...inner.map((e) => ({ ...e, sourcePort: undefined, targetPort: undefined })));
		entries = drawnOps.filter((n) => !inner.some((e) => e.target === n.id)).map((n) => n.id);
		exits = drawnOps.filter((n) => !inner.some((e) => e.source === n.id)).map((n) => n.id);
	} else if (p.own) {
		nodes.push(node(DAG_OWN, "steps", p.own.title, p.own.words, { params: { hover: { title: p.own.title, kind: ROLE_WORDS.steps, lines: [["", p.own.words]] } } }));
		entries = exits = [DAG_OWN];
	} else if (p.placeholders) {
		nodes.push(node(DAG_ADD, "add", "Add a step", "a service, a step graph or code"));
		entries = exits = [DAG_ADD];
	}
	for (const s of sources) for (const t of entries) edges.push(edge(s, t));
	const measureIds = p.measures.map((m) => dagMeasureId(m.step));
	p.measures.forEach((m) => {
		const hover: NodeHover = { title: m.title, kind: ROLE_WORDS.measure, lines: [
			["", "Runs after the steps, on every run; its numbers are the run's results."],
			...(m.metrics?.length ? [["Reports", m.metrics.join(", ")] as [string, string]] : []),
			...(m.gate ? [["Goes on only if", m.gate] as [string, string]] : []),
		] };
		nodes.push(node(dagMeasureId(m.step), "measure", m.title, m.said ?? "measures each run", { ...(m.status ? { status: m.status } : {}), params: { hover } }));
	});
	if (!p.measures.length && p.placeholders) {
		nodes.push(node(DAG_MEASURE_NEW, "measure", "Measure each run", "optional"));
		measureIds.push(DAG_MEASURE_NEW);
	}
	// Measurements run one after another, after the steps.
	const from = exits.length ? exits : sources;
	measureIds.forEach((id, i) => {
		if (i === 0) for (const s of from) edges.push(edge(s, id));
		else edges.push(edge(measureIds[i - 1], id));
	});
	g.nodes = nodes;
	g.edges = [...edges, ...late.filter((e) => nodes.some((n) => n.id === e.source))];
	return g;
}

/** What a DAG node is, for the side panel. */
export type DagPick =
	| { k: "data" } | { k: "inputs" } | { k: "add" } | { k: "measure-new" }
	| { k: "measure"; step: string } | { k: "service"; use: string } | { k: "own" } | { k: "op"; id: string };
export function dagPick(id: string | null): DagPick | null {
	if (!id) return null;
	if (id === DAG_DATA) return { k: "data" };
	if (id === DAG_INPUTS) return { k: "inputs" };
	if (id === DAG_ADD) return { k: "add" };
	if (id === DAG_MEASURE_NEW) return { k: "measure-new" };
	if (id === DAG_OWN) return { k: "own" };
	if (id.startsWith("lumid:measure:")) return { k: "measure", step: id.slice("lumid:measure:".length) };
	if (id.startsWith("lumid:service:")) return { k: "service", use: id.slice("lumid:service:".length) };
	return { k: "op", id };
}


/** Where a node's hover card goes, kept INSIDE the canvas (`bounds`) so it never covers the form beside it
 *  (R15 UI/UX 10: editing a workflow, the card laid over the right-hand form). Beside the node where the canvas
 *  has room, else under it, clamped to the canvas. Rects are viewport coordinates. */
export function placeHoverCard(
	node: { left: number; right: number; top: number; bottom: number },
	bounds: { left: number; right: number } | null,
	view: { w: number; h: number },
	card: { w: number; gap?: number },
): { side: "right" | "left" | "below"; left: number; low: boolean } {
	const gap = card.gap ?? 8;
	const lo = Math.max(8, bounds?.left ?? 0), hi = Math.min(view.w - 8, bounds?.right ?? view.w);
	const side = hi - node.right >= card.w + gap ? "right" : node.left - lo >= card.w + gap ? "left" : "below";
	const left = side === "right" ? node.right + gap : side === "left" ? node.left - gap - card.w : Math.max(lo, Math.min(hi - card.w, node.left));
	return { side, left, low: (node.top + node.bottom) / 2 > view.h / 2 };
}
