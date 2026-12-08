// workflow-graph — every workflow is one graph: Inputs → its steps → its
// measurement (2026-12-08, operator on My Serving Lab: "Force everything into a
// workflow, even with only measurement. Like in this case, input node connected
// to a simulator node"; and of the Run pop-up: "where those parameters come
// from? how should I fill in? … would rather show/set the input parameters of
// the input node").
//
// The Inputs node holds what a run starts from: the step graph's or Python
// step's own inputs, a chain's `inputs:` (its service steps read them as
// `{{ args.x }}`), then the values its measurements are called with. Each says
// what it is (the service's own words) and which step reads it. Run uses these
// values as they are; Edit → Inputs changes them.

import type { MeasureService } from "@/lib/measure-service";
import { serviceOf, type Stage } from "@/lib/service-steps";
import { measurementInputs, type WfInput } from "@/lib/workflow-inputs";

export interface NodeInput {
	name: string;
	/** As shown: "" means the step's own default applies. */
	value: string;
	kind: WfInput["kind"];
	/** What it is, in the service's words ("the simulated GPU: …"), when one says. */
	about?: string;
	/** The steps that read it, by title, in run order. */
	readBy: string[];
}

const ARGS = (name: string) => new RegExp(`\\{\\{\\s*args\\.${name}\\s*\\}\\}`);
const reads = (inputs: Record<string, unknown>, name: string) =>
	Object.entries(inputs).some(([k, v]) => (typeof v === "string" ? ARGS(name).test(v) : false) || k === name);

/** The Inputs node of a workflow. `own`: its step graph's / Python step's inputs
 *  (read from the file by the caller); `stepsTitle`: what to call those steps. */
export function inputsNode(
	wf: { inputs?: Record<string, unknown>; feedback: Array<{ step: string; module?: string; inputs?: Record<string, unknown> }> },
	stages: Stage[],
	own: WfInput[],
	services: MeasureService[],
	stepsTitle = "the steps",
): NodeInput[] {
	const chain = stages.some((s) => s.module);
	const list: WfInput[] = [...own];
	const add = (i: WfInput) => { if (!list.some((x) => x.name === i.name)) list.push(i); };
	if (chain) for (const [name, v] of Object.entries(wf.inputs ?? {})) add(asInput(name, v));
	for (const i of measurementInputs(wf.feedback)) add(i);
	const measures = wf.feedback.filter((f) => f.module?.trim());
	return list.filter((i) => i.kind !== "web").map((i) => {
		const readBy: string[] = [];
		let about: string | undefined;
		if (own.some((o) => o.name === i.name)) readBy.push(stepsTitle);
		for (const st of stages) {
			if (!st.module || !reads(st.inputs, i.name)) continue;
			const svc = serviceOf(st.module, services);
			readBy.push(svc?.title ?? st.use);
			about ??= svc?.inputs.find((x) => x.name === i.name)?.words;
		}
		for (const f of measures) {
			if (!reads(f.inputs ?? {}, i.name)) continue;
			const svc = serviceOf(f.module, services);
			readBy.push(svc?.title ?? f.step);
			about ??= svc?.inputs.find((x) => x.name === i.name)?.words;
		}
		return { name: i.name, value: i.value, kind: i.kind, ...(about ? { about } : {}), readBy: [...new Set(readBy)] };
	});
}

function asInput(name: string, v: unknown): WfInput {
	if (Array.isArray(v)) return { name, kind: "list", value: v.map(String).join("\n") };
	const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
	return { name, kind: s.trim() !== "" && Number.isFinite(Number(s)) ? "number" : "text", value: s };
}

/** A measurement's inputs after one is set on the Inputs node: the value goes
 *  where the measurement already lists it (it stays a number where it was one);
 *  "" leaves it out, so the service's own default applies. */
export function setMeasureInput(inputs: Record<string, unknown>, name: string, text: string, start?: unknown): Record<string, unknown> {
	const out = { ...inputs };
	const t = text.trim();
	if (!t) { delete out[name]; return out; }
	// The type it should keep: the service's own default's, else what was saved.
	const was = start !== undefined && start !== "" && start !== null ? start : inputs[name];
	if (typeof was === "number" && /^-?\d+(\.\d+)?$/.test(t)) out[name] = Number(t);
	else if (was !== null && typeof was === "object") { try { out[name] = JSON.parse(t); } catch { out[name] = t; } }
	else out[name] = t;
	return out;
}
