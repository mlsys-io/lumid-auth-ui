// service-steps — a workflow as real steps, each a service (2026-12-07, round 11,
// operator: "how to setup the workflow, how the hardware and workload looks like?
// simulator is at the end of an workflow, and is not the only node" → "Real steps").
//
// A chain stage may be a service (`{module, id?, inputs}`, LumidOS #211). Adding
// one wires its inputs so nobody writes `{{ … }}` by hand:
//   - an input named like a number an EARLIER step reports → `{{ steps.<id>.<name> }}`
//     (LumidOS #216: compose's input_tokens_p99 ← the workload step's);
//   - anything else with a default → a workflow input of that name, passed as
//     `{{ args.<name> }}` — so an experiment varies it once and every step sees it.
//     Its default is what the workflow's measurement already says, else the
//     service's own; an input with no default is left to the service.
// A lifted input the measurement's service also takes is added to the
// measurement too: a run's value reaches a measurement only through a name it
// already lists (LumidOS feedback inputs_are_defaults).

import { measureStepId, type FeedbackStep } from "./app-spec";
import type { MeasureService } from "./measure-service";
import { inputLabel } from "./modules";
import { addNode, ancestors, fixStepRefs as fixGraphRefs, isBranched, removeNode, type Stage } from "./step-graph";

export type { Stage } from "./step-graph";
export type NamedValue = { name: string; value: string };

/** The service a stage or measurement names (this app's id, or the full name). */
export function serviceOf(module: string | undefined, services: MeasureService[]): MeasureService | undefined {
	const m = module?.trim();
	if (!m) return undefined;
	return services.find((s) => s.ref === m || s.name === m) ?? services.find((s) => s.name.endsWith(`/${m}`) || m.endsWith(`/${s.name}`));
}

const text = (v: unknown): string => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** One wire, said for the editor: "Input tokens p99 ← Workload". */
export interface Wire { input: string; from: "step" | "input"; step?: string }

export interface AddedStep {
	stages: Stage[];
	inputs: NamedValue[];
	/** The measurement with any input it now takes; null = unchanged. */
	feedback: FeedbackStep[] | null;
	wires: Wire[];
}

/** Where a new step goes on the graph: a child of `parent` (null = a new root),
 *  on the link `parent` → `before` when `before` is given. Absent = after the last. */
export interface StepPlace { parent?: string | null; before?: string | null }

/** Add `service` as the chain's next step, its inputs wired (see the file note).
 *  With `at`, it goes there and only the steps that run before it can feed it. */
export function addServiceStep(
	current: { stages: Stage[]; inputs: NamedValue[]; feedback: FeedbackStep[] },
	service: MeasureService,
	services: MeasureService[],
	at?: StepPlace,
): AddedStep {
	const taken = new Set(current.stages.map((s) => s.use));
	const base = measureStepId(service.ref);
	let id = base;
	for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;

	const inputs = current.inputs.map((i) => ({ ...i }));
	const have = new Set(inputs.map((i) => i.name.trim()));
	const stageInputs: Record<string, unknown> = {};
	const wires: Wire[] = [];
	const lifted = new Map<string, unknown>();
	const measured = current.feedback.find((f) => f.module?.trim() && f.inputs);

	// The steps that will run before it: all of them on a line, else its parent's ancestry.
	const up = !at ? null : at.parent ? new Set([...ancestors(current.stages, at.parent), at.parent]) : new Set<string>();
	const before = up ? current.stages.filter((st) => up.has(st.use)) : current.stages;
	for (const inp of service.inputs) {
		// The newest earlier step that reports this number feeds it.
		const from = [...before].reverse().find((st) => serviceOf(st.module, services)?.metrics.some((m) => m.name === inp.name));
		if (from) {
			stageInputs[inp.name] = `{{ steps.${from.use}.${inp.name} }}`;
			wires.push({ input: inp.name, from: "step", step: from.use });
			continue;
		}
		if (!have.has(inp.name)) {
			const fromMeasure = measured?.inputs?.[inp.name];
			const start = fromMeasure !== undefined && !/^\{\{/.test(text(fromMeasure)) ? fromMeasure : inp.start;
			if (start === undefined) continue;
			inputs.push({ name: inp.name, value: text(start) });
			have.add(inp.name);
			lifted.set(inp.name, start);
		}
		stageInputs[inp.name] = `{{ args.${inp.name} }}`;
		wires.push({ input: inp.name, from: "input" });
	}

	let feedback: FeedbackStep[] | null = null;
	if (lifted.size) {
		const next = current.feedback.map((f) => {
			const svc = serviceOf(f.module, services);
			if (!svc) return f;
			const add = [...lifted.keys()].filter((n) => !(n in (f.inputs ?? {})) && svc.inputs.some((i) => i.name === n));
			if (!add.length) return f;
			const more: Record<string, unknown> = {};
			for (const n of add) more[n] = lifted.get(n);
			return { ...f, inputs: { ...(f.inputs ?? {}), ...more } };
		});
		if (next.some((f, i) => f !== current.feedback[i])) feedback = next;
	}

	const node: Stage = { use: id, inputs: stageInputs, module: service.ref };
	return { stages: at ? addNode(current.stages, node, at) : [...current.stages, node], inputs, feedback, wires };
}

/** Add several services as the chain's next steps, in order (one save). With
 *  `place`, the first goes there and each next one after the one before. */
export function addServiceSteps(
	current: { stages: Stage[]; inputs: NamedValue[]; feedback: FeedbackStep[] },
	list: MeasureService[],
	services: MeasureService[],
	place?: StepPlace,
): AddedStep {
	let at = { ...current };
	let feedback: FeedbackStep[] | null = null;
	const wires: Wire[] = [];
	let where = place;
	for (const svc of list) {
		const a = addServiceStep(at, svc, services, where);
		if (where) where = { parent: a.stages.find((st) => !at.stages.some((x) => x.use === st.use))?.use ?? null, before: where.before };
		if (a.feedback) feedback = a.feedback;
		wires.push(...a.wires);
		at = { stages: a.stages, inputs: a.inputs, feedback: a.feedback ?? at.feedback };
	}
	return { stages: at.stages, inputs: at.inputs, feedback, wires };
}

/** The steps the measurement's app runs before it (its `steps_before`), and the
 *  ones this workflow doesn't have yet — so "How it's built" can offer them in
 *  one click (operator 2026-12-07: "step 3 too complex"). Null when the
 *  measurement suggests none, or the workflow already has them all. */
export interface SuggestedSteps { measure: MeasureService; steps: MeasureService[]; missing: MeasureService[] }
export function suggestedSteps(feedback: FeedbackStep[], stages: Stage[], services: MeasureService[]): SuggestedSteps | null {
	for (const f of feedback) {
		const measure = serviceOf(f.module, services);
		if (!measure?.stepsBefore.length) continue;
		const steps = measure.stepsBefore.map((n) => services.find((s) => s.name === n)).filter((s): s is MeasureService => !!s);
		if (!steps.length) continue;
		const have = new Set(stages.map((st) => serviceOf(st.module, services)?.name).filter(Boolean));
		const missing = steps.filter((s) => !have.has(s.name));
		return missing.length ? { measure, steps, missing } : null;
	}
	return null;
}

/** What a new workflow still needs when its measurement runs after steps and none of them is there: "its steps
 *  (Workload → Hardware → Compose a design)". Null when the measurement declares no steps before it, or some are in. */
export function stepsStillNeeded(feedback: FeedbackStep[], stages: Stage[], services: MeasureService[]): string | null {
	const sg = suggestedSteps(feedback, stages, services);
	return sg && sg.missing.length === sg.steps.length ? `its steps (${sg.steps.map((x) => x.title).join(" → ")})` : null;
}

/** "Hardware and Compose a design" / "Workload, Hardware and Compose". */
export function andWords(xs: string[]): string {
	return xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/** "Input tokens p99 ← Workload" / "Task ← the workflow's input". */
export function wireWords(w: Wire): string {
	return w.from === "step" ? `${inputLabel(w.input)} ← ${inputLabel(w.step ?? "")}` : `${inputLabel(w.input)} ← the workflow's input`;
}

/** Where a stage input comes from, read back from what is written. */
export function stageInputSource(v: unknown): Wire["from"] | "fixed" {
	const t = typeof v === "string" ? v.trim() : "";
	if (/^\{\{\s*steps\./.test(t)) return "step";
	if (/^\{\{\s*args\./.test(t)) return "input";
	return "fixed";
}

/** One step of a run, for the workflow's step strip. */
export interface StepFacts {
	id: string;
	title: string;
	status: "done" | "reused" | "failed" | "skipped" | "held" | "filtered" | "waiting";
	/** The service's own sentence about what it measured, if it said one. */
	measuredOn?: string;
	/** Up to three numbers, the ones the service lists first. */
	numbers: Array<{ name: string; value: number }>;
	/** Why it was skipped ("hardware failed"), or "2nd try" when it took more than one. */
	note?: string;
}

/** The facts each step reported on a run (`summary.stages`), in the chain's order;
 *  a step the run has no row for is "waiting". */
export function stepFacts(stages: Stage[], rows: unknown, services: MeasureService[]): StepFacts[] {
	const list = Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
	return stages.map((st) => {
		const row = list.find((r) => String(r.loop ?? r.step ?? "") === st.use);
		const svc = serviceOf(st.module, services);
		const metrics = row && row.metrics && typeof row.metrics === "object" ? (row.metrics as Record<string, unknown>) : {};
		const order = [...(svc?.metrics.map((m) => m.name) ?? []), ...Object.keys(metrics)];
		const numbers: StepFacts["numbers"] = [];
		for (const n of order) {
			const v = metrics[n];
			if (typeof v !== "number" || !Number.isFinite(v) || numbers.some((x) => x.name === n)) continue;
			numbers.push({ name: n, value: v });
			if (numbers.length === 3) break;
		}
		const s = String(row?.status ?? "");
		const status: StepFacts["status"] = !row ? "waiting" : (["done", "reused", "failed", "skipped", "held", "filtered"] as const).find((x) => x === s) ?? (row.ok === false ? "failed" : "done");
		const said = typeof row?.measured_on === "string" ? row.measured_on.trim() : "";
		// LumidOS #217 rows: a skipped step says why; a retried one, how many tries it took.
		const tries = typeof row?.attempts === "number" ? row.attempts : 1;
		const why = typeof row?.reason === "string" && row.reason.trim() ? `skipped: ${row.reason.trim()}` : "";
		const note = status === "skipped" && why ? why : tries > 1 ? `${tries === 2 ? "2nd" : tries === 3 ? "3rd" : `${tries}th`} try` : "";
		return { id: st.use, title: svc?.title || inputLabel(st.use), status, ...(said ? { measuredOn: said } : {}), numbers, ...(note ? { note } : {}) };
	});
}

// ── Editing a chain in place (2026-12-08, operator: "Inputs is not configurable?",
// "need more configurability" → wire each step's inputs, edit the graph freely). ──
// Every edit keeps the references consistent: a reference the edit would break
// is dropped, so that input falls back to the service's own default, and the
// caller says which ones.

const ARG_REF = (name: string) => new RegExp(`^\\{\\{\\s*args\\.${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\}\\}$`);
const STEP_REF = /^\{\{\s*steps\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)\s*\}\}$/;
const mapInputs = (inputs: Record<string, unknown>, fn: (k: string, v: unknown) => unknown | typeof DROP): Record<string, unknown> => {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(inputs)) { const n = fn(k, v); if (n !== DROP) out[k] = n; }
	return out;
};
const DROP = Symbol("drop");

/** A workflow input renamed: every `{{ args.from }}` becomes `{{ args.to }}`. */
export function renameArg(stages: Stage[], feedback: FeedbackStep[], from: string, to: string): { stages: Stage[]; feedback: FeedbackStep[] } {
	const re = ARG_REF(from);
	const fix = (k: string, v: unknown) => (typeof v === "string" && re.test(v.trim()) ? `{{ args.${to} }}` : v);
	return {
		stages: stages.map((st) => ({ ...st, inputs: mapInputs(st.inputs, fix) })),
		feedback: feedback.map((f) => (f.inputs ? { ...f, inputs: mapInputs(f.inputs, fix) } : f)),
	};
}

/** A workflow input removed: what read it falls back to its own default. Returns who did. */
export function dropArg(stages: Stage[], feedback: FeedbackStep[], name: string): { stages: Stage[]; feedback: FeedbackStep[]; dropped: string[] } {
	const re = ARG_REF(name);
	const dropped: string[] = [];
	const fix = (who: string) => (k: string, v: unknown) => (typeof v === "string" && re.test(v.trim()) ? (dropped.push(`${who}.${k}`), DROP) : v);
	return {
		stages: stages.map((st) => ({ ...st, inputs: mapInputs(st.inputs, fix(st.use)) })),
		feedback: feedback.map((f) => (f.inputs ? { ...f, inputs: mapInputs(f.inputs, fix(f.step)) } : f)),
		dropped,
	};
}

/** Drop every `{{ steps.<id>.x }}` that no longer points at a step that runs
 *  BEFORE it (an ancestor; on a line, an earlier step) — after a move, a removal or
 *  an insertion. Returns the stages and the inputs dropped. */
export function fixStepRefs(stages: Stage[]): { stages: Stage[]; dropped: string[] } {
	return fixGraphRefs(stages);
}

/** Move a step `by` places (−1 up, +1 down); references it would break are dropped.
 *  A chain's order is its links (each stage runs after the one listed before it, the rule
 *  adapters/xpio `stageParents` draws by), so stages the editor carries with explicit `needs`
 *  are moved only while they form one line, and are re-linked in their new order. Steps that
 *  branch (or run after the measurement) are refused in words: change what a step runs after. */
export function moveStage(stages: Stage[], use: string, by: -1 | 1): { stages: Stage[]; dropped: string[]; error?: string } {
	const i = stages.findIndex((s) => s.use === use);
	const j = i + by;
	if (i < 0 || j < 0 || j >= stages.length) return { stages, dropped: [] };
	if (isBranched(stages)) return { stages, dropped: [], error: "These steps branch, so change what a step runs after instead." };
	const next = [...stages];
	[next[i], next[j]] = [next[j], next[i]];
	const linked = stages.some((s) => s.needs) ? next.map((s, k) => ({ ...s, needs: k ? [next[k - 1].use] : [] })) : next;
	return fixStepRefs(linked);
}

/** What a move says, at the move (2026-12-20 onboarding pass: Act moved above Hypothesize with no word at all — Act
 *  reads Observe's `work`, so no reference broke and nothing was dropped, yet Act no longer saw Hypothesize's plan).
 *  It always names the new order. A reference the move broke (`dropped`, "<stage>.<input>") is said as what that stage
 *  read and from which step, now its own default. Two steps that read the same thing from an earlier step (a shared
 *  work folder) may hand each other work through it unseen: that is said too, as an "if". `warn` = something may
 *  now be missing; Undo puts it back. Null for no move (an edge, or a refusal the caller says itself). */
export function moveWords(before: Stage[], use: string, by: -1 | 1, r: { dropped: string[]; error?: string },
	title: (s: Stage) => string = (s) => inputLabel(s.use)): { text: string; detail: string; warn: boolean } | null {
	const i = before.findIndex((s) => s.use === use);
	const j = i + by;
	if (r.error || i < 0 || j < 0 || j >= before.length) return null;
	const [first, second] = by < 0 ? [before[i], before[j]] : [before[j], before[i]];
	const byId = new Map(before.map((s) => [s.use, s]));
	const name = (id: string) => { const s = byId.get(id); return s ? title(s) : inputLabel(id); };
	const text = `${title(first)} now runs before ${title(second)}.`;
	const lines: string[] = [];
	for (const d of r.dropped) {
		const dot = d.indexOf(".");
		const st = byId.get(d.slice(0, dot)), k = d.slice(dot + 1);
		const v = st?.inputs[k];
		const src = typeof v === "string" ? v.trim().match(STEP_REF)?.[1] : undefined;
		lines.push(st && src
			? `${title(st)} read ${k} from ${name(src)}, which now runs after it, so ${k} uses its own default.`
			: `${d} now uses its own default.`);
	}
	if (!lines.length) {
		const reads = (s: Stage) => new Map(Object.entries(s.inputs).flatMap(([k, v]) => {
			const m = typeof v === "string" ? v.trim().match(STEP_REF) : null;
			return m ? [[`${m[1]}.${m[2]}`, { k, from: m[1] }] as const] : [];
		}));
		const a = reads(first), b = reads(second);
		const shared = [...a.keys()].find((x) => b.has(x));
		if (shared) {
			const s = a.get(shared)!;
			lines.push(`Both read ${s.k} from ${name(s.from)}: if ${title(second)} adds to it, ${title(first)} won't see that now.`);
		}
	}
	const warn = lines.length > 0;
	return { text, detail: [...lines, "Undo puts it back."].join(" "), warn };
}

/** Remove any step (not only the last); what ran after it runs after its parents,
 *  and steps that read it fall back to their defaults. */
export function removeStage(stages: Stage[], use: string): { stages: Stage[]; dropped: string[] } {
	if (!stages.some((s) => s.needs)) return fixStepRefs(stages.filter((s) => s.use !== use));
	return removeNode(stages, use);
}

/** Put the LAST stage (just added) right after `after`; references are re-checked. */
export function placeLastAfter(stages: Stage[], after: string): { stages: Stage[]; dropped: string[] } {
	const at = stages.findIndex((s) => s.use === after);
	if (at < 0 || at >= stages.length - 2) return { stages, dropped: [] };
	const last = stages[stages.length - 1];
	const next = [...stages.slice(0, at + 1), last, ...stages.slice(at + 1, -1)];
	return fixStepRefs(next);
}

/** Where one stage input comes from, for the wiring editor. */
export type WireSource = { k: "default" } | { k: "input"; name: string } | { k: "step"; step: string; metric: string } | { k: "fixed"; value: string };
export function wireOf(v: unknown): WireSource {
	if (v === undefined) return { k: "default" };
	const t = typeof v === "string" ? v.trim() : "";
	const a = t.match(/^\{\{\s*args\.([A-Za-z0-9_]+)\s*\}\}$/);
	if (a) return { k: "input", name: a[1] };
	const s = t.match(STEP_REF);
	if (s) return { k: "step", step: s[1], metric: s[2] };
	return { k: "fixed", value: typeof v === "object" ? JSON.stringify(v) : String(v) };
}
/** The value to write for a source; undefined = leave the input out (its default). */
export function wireValue(w: WireSource, was?: unknown): unknown {
	if (w.k === "default") return undefined;
	if (w.k === "input") return `{{ args.${w.name} }}`;
	if (w.k === "step") return `{{ steps.${w.step}.${w.metric} }}`;
	const t = w.value.trim();
	if (typeof was === "number" && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
	if (/^[[{]/.test(t)) { try { return JSON.parse(t); } catch { /* text */ } }
	return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : w.value;
}
