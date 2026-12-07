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

export type Stage = { use: string; inputs: Record<string, unknown>; module?: string };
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

/** Add `service` as the chain's next step, its inputs wired (see the file note). */
export function addServiceStep(
	current: { stages: Stage[]; inputs: NamedValue[]; feedback: FeedbackStep[] },
	service: MeasureService,
	services: MeasureService[],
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

	for (const inp of service.inputs) {
		// The newest earlier step that reports this number feeds it.
		const from = [...current.stages].reverse().find((st) => serviceOf(st.module, services)?.metrics.some((m) => m.name === inp.name));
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

	return { stages: [...current.stages, { use: id, inputs: stageInputs, module: service.ref }], inputs, feedback, wires };
}

/** Add several services as the chain's next steps, in order (one save). */
export function addServiceSteps(
	current: { stages: Stage[]; inputs: NamedValue[]; feedback: FeedbackStep[] },
	list: MeasureService[],
	services: MeasureService[],
): AddedStep {
	let at = { ...current };
	let feedback: FeedbackStep[] | null = null;
	const wires: Wire[] = [];
	for (const svc of list) {
		const a = addServiceStep(at, svc, services);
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
		return { id: st.use, title: svc?.title || inputLabel(st.use), status, ...(said ? { measuredOn: said } : {}), numbers };
	});
}
