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
import { knobRule, type ValueRule } from "./form-checks";
import { gridDescription, inSentenceName } from "./setup-grid";

export interface SetupChoice {
	key: string;
	title: string;
	about?: string;
	/** What the picker shows when two settings share a title ("GPU" from the service and "GPU" from a step): the
	 *  title plus where it comes from. Absent when the title is already unique; descriptions keep `title`. */
	label?: string;
	/** Where the setting comes from: the service or step that declares it, else "workflow input". */
	source?: string;
	/** The input a version sets. */
	input: string;
	/** A key inside that (object) input, when the knob lives there. */
	path?: string;
	/** Suggested values, as text. */
	values: string[];
	/** What the knob declares about its values (range, whole number, only-the-listed). */
	rule?: ValueRule;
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
		// A bare name is the spec's `services:` alias (`simulate: {use: mlsys-research.simulate}`): the one service by
		// that id. Matching only the full ref hid the simulator's knobs from GPU check (2026-12-14).
		const sameId = !/[./]/.test(mod) ? services.filter((x) => x.name.slice(x.name.lastIndexOf(".") + 1) === mod) : [];
		const s = services.find((x) => x.ref === mod || x.name === mod) ?? (sameId.length === 1 ? sameId[0] : undefined);
		for (const k of s?.knobs ?? []) {
			const key = k.in ? `${k.in}.${k.name}` : k.name;
			if (out.some((c) => c.key === key)) continue;
			const base = k.in && isObj(f.inputs?.[k.in]) ? { ...(f.inputs![k.in] as Record<string, unknown>) } : k.in ? {} : undefined;
			out.push({ key, title: k.title, source: s?.title ?? mod, ...(k.about ? { about: k.about } : {}), input: k.in ?? k.name, ...(k.in ? { path: k.name } : {}),
				values: k.values.map(String), ...(knobRule(k) ? { rule: knobRule(k) } : {}), ...(base ? { base } : {}) });
			covered.add(k.in ?? k.name);
		}
	}
	for (const name of inputs) {
		if (covered.has(name) || out.some((c) => c.key === name)) continue;
		out.push({ key: name, title: inputLabel(name), source: "workflow input", input: name, values: [] });
	}
	return withLabels(out);
}

/** Give two settings with the same title a `label` that says where each comes from — "GPU (Run a design on a real GPU)"
 *  and "GPU (Compose a design)" — so a picker never lists the same words twice. Unique titles get no label. */
export function withLabels(choices: SetupChoice[]): SetupChoice[] {
	const n = new Map<string, number>();
	for (const c of choices) n.set(c.title, (n.get(c.title) ?? 0) + 1);
	return choices.map((c) => ((n.get(c.title) ?? 0) > 1 && c.source ? { ...c, label: `${c.title} (${c.source})` } : c));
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

/** The question, written for the reader: "Which max concurrency gives the most goodput?"; with a second setting,
 *  "Which max concurrency and model give the most goodput?" */
export function setupQuestion(title: string, metric: string, better: "higher" | "lower", second?: string): string {
	const what = second ? `${inSentenceName(title)} and ${inSentenceName(second)} give` : `${inSentenceName(title)} gives`;
	return `Which ${what} the ${better === "lower" ? "lowest" : "most"} ${humanMetric(metric).label.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}?`;
}

const cleanValues = (values: string[]) => { const seen = new Set<string>(); return values.map((v) => v.trim()).filter((v) => v && !seen.has(v) && seen.add(v)); };

/**
 * One version per COMBINATION of two settings' values (2026-12-14, operator: "so as GPU runs, at least covering 2d
 * parameters"): the goal landscape draws a surface only over a grid. The first setting is the outer loop. Two knobs in
 * the same object input (the simulator's `overrides`) share one object, their values over the measurement's own;
 * the description keeps both ("Max concurrency = 8 · Model = llm-0.6b", `setup-grid`).
 */
export function setupGridArms(a: SetupChoice, aValues: string[], b: SetupChoice, bValues: string[]): Array<Record<string, unknown> & { id: string; description: string }> {
	if (a.key === b.key) return setupArms(a, aValues);
	const short = (c: SetupChoice) => (c.path ? c.path.slice(c.path.lastIndexOf(".") + 1) : c.input);
	const ids = new Set<string>();
	const out: Array<Record<string, unknown> & { id: string; description: string }> = [];
	for (const va of cleanValues(aValues)) for (const vb of cleanValues(bValues)) {
		let id = slug(`${short(a)}_${va}_${short(b)}_${vb}`) || "v";
		for (let k = 2; ids.has(id); k++) id = `${id.slice(0, 36)}_${k}`;
		ids.add(id);
		const arm: Record<string, unknown> & { id: string; description: string } = { id, description: gridDescription([[a.title, va], [b.title, vb]]) };
		for (const [c, v] of [[a, va], [b, vb]] as const) {
			if (!c.path) { arm[c.input] = v; continue; }
			const have = isObj(arm[c.input]) ? (arm[c.input] as Record<string, unknown>) : {};
			// The measurement's own value of the object stays under both knobs; what the first knob wrote wins over
			// the second's base, so a base never undoes the other knob's value.
			arm[c.input] = { ...(c.base ?? {}), ...have, [c.path]: typedValue(v) };
		}
		out.push(arm);
	}
	return out;
}

/** What a run is judged on unless the reader changes it: the workflow goal's
 *  metric, else the first it declares. */
export function defaultJudgedOn(goalMetric: string | undefined, feedback: FeedbackStep[]): string {
	return goalMetric?.trim() || feedback.flatMap((f) => f.metrics.map((m) => m.name)).find((n) => n.trim()) || "";
}

// ── the experiment's name (round 15) ─────────────────────────────────────
// The tester saw "Simulate serving max concurrency deploym" (cut mid-word) and a name ending "…gfys" (a random
// suffix that happened to read as an insult). The id IS the name on screen (`humanId`) unless the server keeps a
// title, so: cut at a word, no random letters, a number only when the name is taken, and the reader may type one.

/** Cut at a word (underscore) boundary at most `max` long; a single long word is cut hard. */
export function cutAtWord(s: string, max: number): string {
	if (s.length <= max) return s;
	const cut = s.slice(0, max);
	const at = cut.lastIndexOf("_");
	return at >= Math.floor(max / 2) ? cut.slice(0, at) : cut;
}

/** The experiment's id from what the reader typed, else from the workflow and what it varies; `taken` are the ids that exist. */
export function experimentId(o: { name?: string; workflow: string; settings: string[]; taken?: Iterable<string> }, max = 44): string {
	const typed = slug(o.name ?? "");
	const base = cutAtWord(typed || slug(`${o.workflow}_${o.settings.join("_")}`), max - 3).replace(/_+$/g, "") || "experiment";
	const taken = new Set(o.taken ?? []);
	if (!taken.has(base)) return base;
	for (let k = 2; k < 1000; k++) if (!taken.has(`${base}_${k}`)) return `${base}_${k}`;
	return `${base}_${taken.size + 1}`;
}

/** The name as the page will show it, so the form can say it before saving: "Simulate serving design max concurrency". */
export function experimentNameWords(id: string): string {
	const t = id.replace(/_/g, " ").trim();
	return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

// ── Add versions speaks like New experiment (round 15) ───────────────────

/** The choice New experiment offers for a setting field of Add versions: ["overrides", "serving.max_concurrency"] → "Max concurrency". */
export function choiceForPath(path: readonly string[], choices: readonly SetupChoice[]): SetupChoice | undefined {
	const dotted = path.join(".");
	return choices.find((c) => c.key === dotted || dotted === (c.path ? `${c.input}.${c.path}` : c.input));
}

/** Settings a service declares that a version may also set: its knobs (not the workflow's own inputs, which the form
 *  already lists), minus those `have` already covers. `path` is where the value sits in a version: the knob's `in`
 *  object holds it under its (dotted) name. */
export function serviceKnobAdditions(choices: readonly SetupChoice[], have: Iterable<string>): Array<{ key: string; path: string[]; choice: SetupChoice }> {
	const taken = new Set(have);
	const out: Array<{ key: string; path: string[]; choice: SetupChoice }> = [];
	for (const c of choices) {
		if (!c.source || c.source === "workflow input" || taken.has(c.key) || out.some((o) => o.key === c.key)) continue;
		out.push({ key: c.key, path: c.path ? [c.input, c.path] : [c.input], choice: c });
	}
	return out;
}

/** An example name for a new version that matches the experiment's own setting ("Max concurrency 64"), never another app's. */
export function versionNameExample(choices: readonly SetupChoice[]): string {
	const c = choices.find((x) => x.values.length > 0);
	if (!c) return "A short name for this version";
	return `e.g. ${c.title} ${c.values[c.values.length - 1]}`;
}
