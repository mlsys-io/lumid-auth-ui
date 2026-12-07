// What New experiment ("Try setups") offers to compare, and the versions it
// writes (2026-12-06, operator: "this setup is still too complex, not user
// friendly" → chose a tidier form + "the service lists its knobs").
//
// A workflow measured by a service offers the service's knobs in words
// ("Max concurrency", with suggested values); a knob inside an object input
// (the simulator's `overrides`) is written as that object — the service
// refuses `path=value` text. The workflow's own inputs follow, by their names
// in words; an input a knob already covers is not offered raw.

import type { FeedbackStep } from "./app-spec";
import type { MeasureService } from "./measure-service";
import { inputLabel } from "./modules";
import { humanMetric } from "./run-answer";

export interface SetupChoice {
	key: string;
	title: string;
	about?: string;
	/** The input a version sets. */
	input: string;
	/** A key inside that (object) input, when the knob lives there. */
	path?: string;
	/** Suggested values, as text. */
	values: string[];
	/** The measurement's own value of the object input, kept under the knob. */
	base?: Record<string, unknown>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** What a workflow can compare: its services' knobs first — the measurement's,
 *  then each service step's in order (2026-12-07: Workload, Hardware, …) — then
 *  its own inputs. A step's input is the workflow's (`{{ args.x }}`), so one
 *  version's value reaches every step that takes it. */
export function setupChoices(feedback: FeedbackStep[], services: MeasureService[], inputs: string[], stages: Array<{ module?: string; inputs: Record<string, unknown> }> = []): SetupChoice[] {
	const out: SetupChoice[] = [];
	const covered = new Set<string>();
	for (const f of [...feedback, ...stages]) {
		const mod = f.module?.trim();
		if (!mod) continue;
		const s = services.find((x) => x.ref === mod || x.name === mod);
		for (const k of s?.knobs ?? []) {
			const key = k.in ? `${k.in}.${k.name}` : k.name;
			if (out.some((c) => c.key === key)) continue;
			const base = k.in && isObj(f.inputs?.[k.in]) ? { ...(f.inputs![k.in] as Record<string, unknown>) } : k.in ? {} : undefined;
			out.push({ key, title: k.title, ...(k.about ? { about: k.about } : {}), input: k.in ?? k.name, ...(k.in ? { path: k.name } : {}),
				values: k.values.map(String), ...(base ? { base } : {}) });
			covered.add(k.in ?? k.name);
		}
	}
	for (const name of inputs) {
		if (covered.has(name) || out.some((c) => c.key === name)) continue;
		out.push({ key: name, title: inputLabel(name), input: name, values: [] });
	}
	return out;
}

/** A value as typed into the form, as the service should get it. */
export function typedValue(text: string): string | number | boolean {
	const t = text.trim();
	if (t === "true" || t === "false") return t === "true";
	if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
	return t;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

/** One version per value: `{id, description, <input>: value}` — for a knob in an
 *  object input, `<input>: {...base, <path>: value}`. Plain inputs keep text. */
export function setupArms(choice: SetupChoice, values: string[]): Array<Record<string, unknown> & { id: string; description: string }> {
	const short = choice.path ? choice.path.slice(choice.path.lastIndexOf(".") + 1) : choice.input;
	const seen = new Set<string>();
	return values.map((v) => v.trim()).filter((v) => v && !seen.has(v) && seen.add(v)).map((v) => ({
		id: slug(`${short}_${v}`) || slug(v) || "v",
		description: `${choice.title} = ${v}`,
		[choice.input]: choice.path ? { ...(choice.base ?? {}), [choice.path]: typedValue(v) } : v,
	}));
}

/** The question, written for the reader: "Which max concurrency gives the most goodput?" */
export function setupQuestion(title: string, metric: string, better: "higher" | "lower"): string {
	return `Which ${title.split(" ").map((w) => (/[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase())).join(" ")} gives the ${better === "lower" ? "lowest" : "most"} ${humanMetric(metric).label.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}?`;
}

/** What a run is judged on unless the reader changes it: the workflow goal's
 *  metric, else the first it declares. */
export function defaultJudgedOn(goalMetric: string | undefined, feedback: FeedbackStep[]): string {
	return goalMetric?.trim() || feedback.flatMap((f) => f.metrics.map((m) => m.name)).find((n) => n.trim()) || "";
}
