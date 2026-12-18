import { humanMetric } from "./run-answer";
// measure-service — "Measure with a service" in New workflow (2026-12-06, round
// 11 step 3). A service is a compute module — this app's own, or another app's
// public one (MLSys Research's `simulate`) — that lum.id runs centrally, as you,
// with hard limits. A workflow measures with it in ONE step
// (`steps: {module, inputs}`); its top-level numbers become the run's metrics,
// and the metrics the module declares fill the workflow's Feedback, so nothing
// has to be guessed or coded. Listing: identity GET /me/measure/instruments
// ?app=&public=1. A module offered on a Lumid executor is listed as
// `kind: "service"` (Simulate, batch 2) and is offered the same way. Built-in
// instruments (mlsys-simulator, …) take raw payloads and can't be a workflow
// step, so they are not offered here.

import type { FeedbackStep } from "./app-spec";
import { inputGuess, inputLabel, isMeasurable, stepModuleRef, type ModuleListItem } from "./modules";

export interface ServiceInput { name: string; label: string; words: string; start: unknown }
export interface ServiceMetric { name: string; better: "higher" | "lower"; about?: string }
export interface ServiceKnob { name: string; title: string; in?: string; values: Array<string | number | boolean>; about?: string;
	/** Declared limits (`min`/`max`/`integer`/`strict` in the module's knobs), checked before anything is submitted. */
	min?: number; max?: number; integer?: boolean; strict?: boolean }

/** One service, ready to show as a card. */
export interface MeasureService {
	/** The instrument name: "<app>.<id>" or "<owner>/<app>.<id>". */
	name: string;
	/** What the workflow's `steps.module` says: the id for this app's own, else the full name. */
	ref: string;
	title: string;
	about: string;
	/** "this app", or the app it comes from by its title. */
	by: string;
	inputs: ServiceInput[];
	metrics: ServiceMetric[];
	/** The settings worth comparing, as the service declares them. */
	knobs: ServiceKnob[];
	/** "Everyone's results are shared" vs only yours, in words. */
	reuse: string;
	/** The services (full instrument names) its app runs, in order, before it measures. */
	stepsBefore: string[];
}

/** The services this app can measure with: its own modules first, then other
 *  apps' public ones; refused or malformed entries are left out. */
export function measureServices(app: string, listing?: ModuleListItem[] | null): MeasureService[] {
	const out: MeasureService[] = [];
	for (const it of listing ?? []) {
		if (!isMeasurable(it.kind) || it.refused || !it.name) continue;
		const own = !it.owner && it.name.startsWith(`${app}.`);
		if (!own && !(it.public && it.owner)) continue;
		const id = it.name.slice(it.name.lastIndexOf(".") + 1);
		out.push({
			name: it.name,
			ref: stepModuleRef(app, it.name),
			title: it.title?.trim() || inputLabel(id),
			about: it.about?.trim() ?? "",
			by: own ? "this app" : it.app_title?.trim() || inputLabel(it.app ?? ""),
			inputs: Object.entries(it.inputs ?? {}).map(([name, words]) => ({ name, label: inputLabel(name), words, start: inputGuess(words) })),
			metrics: (it.metrics ?? []).filter((m) => m && typeof m.name === "string" && (m.better === "higher" || m.better === "lower")),
			knobs: (it.knobs ?? []).filter((k) => k && typeof k.name === "string" && k.name.trim()).map((k) => ({
				name: k.name.trim(), title: k.title?.trim() || inputLabel(k.name), ...(k.in?.trim() ? { in: k.in.trim() } : {}),
				values: Array.isArray(k.values) ? k.values.filter((v) => ["string", "number", "boolean"].includes(typeof v)) : [], ...(k.about ? { about: k.about } : {}),
				...(Number.isFinite(k.min) ? { min: k.min } : {}), ...(Number.isFinite(k.max) ? { max: k.max } : {}),
				...(typeof k.integer === "boolean" ? { integer: k.integer } : {}), ...(k.strict === true ? { strict: true } : {}),
			})),
			stepsBefore: (it.steps_before ?? []).filter((x) => typeof x === "string" && /^[a-z][a-z0-9_-]*$/.test(x)).map((x) => `${it.name.slice(0, it.name.lastIndexOf("."))}.${x}`),
			reuse: it.share === "global" ? "Results are shared with everyone who asks the same question" : "Results are kept for you",
		});
	}
	return out.sort((a, b) => Number(b.by === "this app") - Number(a.by === "this app"));
}

/** Feedback for a workflow that measures with `service`: one step, "measure",
 *  reporting the service's declared metrics. None declared → no Feedback (say
 *  so on the screen rather than invent names). */
export function serviceFeedback(service: MeasureService): FeedbackStep[] {
	if (!service.metrics.length) return [];
	return [{ step: "measure", service: service.name, metrics: service.metrics.map((m) => ({ name: m.name, better: m.better })) }];
}

/** A form value back to what the service gets: numbers stay numbers, JSON
 *  objects and lists parse, empty means "leave it out". `null` + `problem`
 *  when JSON-looking text doesn't parse. */
export function serviceInputValue(text: string, start: unknown): { value?: unknown; problem?: string } {
	const t = text.trim();
	if (!t) return {};
	if (typeof start === "number" && /^-?\d+(\.\d+)?$/.test(t)) return { value: Number(t) };
	if (typeof start === "boolean" && (t === "true" || t === "false")) return { value: t === "true" };
	if (/^[[{]/.test(t)) {
		try { return { value: JSON.parse(t) }; } catch { return { problem: "This looks like JSON but doesn't parse." }; }
	}
	return { value: t };
}

/** A service's full name in words: "simulate, from mlsys-research" — never the
 *  owner's account id ("<owner>/<app>.<id>" is how the spec writes it). */
export function serviceRefWords(ref: string): string {
	const tail = ref.trim().slice(ref.trim().lastIndexOf("/") + 1);
	const dot = tail.lastIndexOf(".");
	return dot > 0 ? `${tail.slice(dot + 1)}, from ${tail.slice(0, dot)}` : tail;
}

/** A measurement's "Reports" line, read-only (2026-12-06, operator: "what to do
 *  with other inputs like goodput_tok_s?" — they are what the service REPORTS,
 *  not inputs): each metric in words with which way is better. */
export function reportsChips(metrics: Array<{ name: string; better: "higher" | "lower" }>): Array<{ name: string; label: string; better: "higher" | "lower" }> {
	return metrics.filter((m) => m.name.trim()).map((m) => ({ name: m.name, label: humanMetric(m.name).label, better: m.better }));
}

/** What a measurement is called with, on one line: "task 9.2 · base baseline". */
export function calledWithWords(inputs: Record<string, unknown> | undefined): string {
	const e = Object.entries(inputs ?? {});
	if (!e.length) return "the service's defaults";
	const word = (v: unknown) => (v === "" || v == null || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length) ? "—"
		: typeof v === "string" ? v : JSON.stringify(v));
	return e.map(([k, v]) => `${k} ${word(v)}`).join(" · ");
}

/** A workflow's measurements in words, for its panel (2026-12-06, operator:
 *  "where can I view the measurement? and its parameters?"). */
export function measurementSummaries(feedback: Array<{ module?: string; inputs?: Record<string, unknown>; gate?: string }>): Array<{ module: string; by: string; calledWith: string; gate?: string }> {
	return feedback.filter((f) => f.module?.trim()).map((f) => ({
		module: f.module!.trim(), by: serviceRefWords(f.module!.trim()), calledWith: calledWithWords(f.inputs),
		...(f.gate?.trim() ? { gate: f.gate.trim() } : {}),
	}));
}

/** What a run's measurement says it was measured on (a chain stage's
 *  `measured_on`: "MLSys simulator 1.24.0 · protocol-v1.21 · task 9.2, …"). */
export function stageMeasuredOn(summary: unknown): string | null {
	const stages = (summary as { stages?: unknown } | null)?.stages;
	if (!Array.isArray(stages)) return null;
	for (const st of stages) {
		const on = (st as { measured_on?: unknown } | null)?.measured_on;
		if (typeof on === "string" && on.trim()) return on.trim();
	}
	return null;
}

/** The starting text of an input's field. */
export function serviceInputText(start: unknown): string {
	if (start === "" || start == null) return "";
	return typeof start === "string" ? start : JSON.stringify(start);
}

/** "Reports goodput_tok_s (higher is better) and ttft_ms_p99 (lower is better)." */
export function serviceMetricWords(metrics: ServiceMetric[]): string {
	if (!metrics.length) return "It declares no metrics; its runs still record every number it returns.";
	const parts = metrics.map((m) => `${m.name} (${m.better} is better)`);
	return `Reports ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}.`;
}

/** The image a chat-made service runs on: Python 3.12, standard library only
 *  (no numpy), already cached on the machines that run services — MLSys
 *  Research's services run on it. The chat has no network to look an image up. */
export const SERVICE_BASE_IMAGE = "ghcr.io/mlsys-io/hello-mlsys-agent@sha256:3c9bbf55f6d9a69b929d3bfa6b614f9b60afa9c01ca604e5195e207305eedb46";

/** What "Ask the chat to register it" sends (2026-12-06: "Make a service — too
 *  complex" → describe it, the chat builds it). The chat writes ONE `modules:`
 *  entry on the base image with a one-line `python -c` command (≤ 512 chars,
 *  stdlib only) that reads the inputs as one JSON object and prints one JSON
 *  object whose top-level numbers are the metrics, and proposes it as a spec
 *  edit for approval. Nothing is saved or run unasked. */
export function makeServiceChatPrompt(appName: string, opts: { what?: string; metrics?: ServiceMetric[] } = {}): string {
	const what = opts.what?.trim().replace(/[.\s]+$/, "");
	const metrics = (opts.metrics ?? []).filter((m) => m.name.trim());
	return [
		`Help me register a service for ${appName}${what ? `: ${what}` : ""}.`,
		what ? "" : "Ask me what it should measure first.",
		metrics.length ? `It reports ${metrics.map((m) => `${m.name.trim()} (${m.better} is better)`).join(", ")}.` : "",
		`A service is a compute module lum.id runs centrally: it gets its inputs as ONE JSON object on stdin and prints ONE JSON object whose top-level numbers are the results.`,
		`Write it as one modules: entry — image ${SERVICE_BASE_IMAGE} (Python 3.12, standard library only, pinned by digest), a one-line run command \`python -c '...'\` of at most 512 characters, its inputs in words, and the metrics it reports with which way is better, share: you.`,
		`Propose it as an edit to this app's spec for my approval. Don't run anything.`,
	].filter(Boolean).join(" ");
}

// ── An input's choices and where its value comes from (2026-12-09, operator on the
// Inputs node: "protocol-v1.21 and 1.20 — if so why not choose from dropdown menu?
// but where those values (development, baseline etc) come from?"). The services say
// both: each lists its inputs in words with "(default X)", and a knob it declares
// lists the values it takes. Pure, tested in workflow-inputs.test.ts. ──

export interface InputChoice { value: string | number | boolean; words?: string }

/** What a knob's `about` says of one value: "protocol-v1.21 is an RTX 5080 (…);
 *  protocol-v1.20 an RX 9070 XT (…)" → "RTX 5080 (…)" for protocol-v1.21. */
export function valueWords(about: string | undefined, value: unknown, others: unknown[] = []): string | undefined {
	const a = about ?? "", v = String(value);
	// The value as a whole word: 0.9 is not the start of "0.95".
	const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const at = v ? a.search(new RegExp(`(?<![\\w.])${esc(v)}(?!\\w|\\.\\d)`)) : -1;
	if (!v || at < 0) return undefined;
	let end = a.length;
	const semi = a.indexOf(";", at + v.length);
	if (semi >= 0) end = semi;
	for (const o of others.map(String)) {
		if (o === v) continue;
		const i = a.indexOf(o, at + v.length);
		if (i >= 0 && i < end) end = i;
	}
	let w = a.slice(at + v.length, end).replace(/^[\s:–—-]+/, "").replace(/^(is|are)\s+/i, "").replace(/^(an?|the)\s+/i, "").replace(/[\s,;]+$/, "").trim();
	// A ")" closing a bracket the value sat in: "(llm-4b is downloaded on first use)".
	while (w.endsWith(")") && (w.match(/\)/g)?.length ?? 0) > (w.match(/\(/g)?.length ?? 0)) w = w.slice(0, -1).trim();
	// Only a joining word ("RTX 5080 and RTX 5090 are …") says nothing of this value.
	if (/^(and|or|with|to|,)?$/i.test(w)) return undefined;
	return w || undefined;
}

/** The values the services declare for the input `name` (a knob of that name that
 *  isn't inside another input), each with its words; empty when none does. */
export function inputChoices(name: string, services: Array<MeasureService | undefined>): InputChoice[] {
	const out: InputChoice[] = [];
	for (const svc of services) for (const k of svc?.knobs ?? []) {
		if (k.name !== name || k.in || !k.values.length) continue;
		for (const v of k.values) if (!out.some((x) => String(x.value) === String(v))) out.push({ value: v, ...(valueWords(k.about, v, k.values) ? { words: valueWords(k.about, v, k.values) } : {}) });
	}
	return out;
}

/** The knobs that live INSIDE the input `name` (`in: overrides`): one setting each. */
export function innerKnobs(name: string, services: Array<MeasureService | undefined>): ServiceKnob[] {
	const out: ServiceKnob[] = [];
	for (const svc of services) for (const k of svc?.knobs ?? []) if (k.in === name && !out.some((x) => x.name === k.name)) out.push(k);
	return out;
}

/** Where an input's value comes from, in words: "Default baseline — from Compose a
 *  design's description of it." Services that disagree are each named. */
export function inputOrigin(name: string, services: Array<MeasureService | undefined>): string | undefined {
	const by = new Map<string, string[]>();
	for (const svc of services) {
		const si = svc?.inputs.find((i) => i.name === name);
		const d = si?.words.match(/\(default ([^)]+)\)\s*$/)?.[1]?.trim();
		if (!svc || !d) continue;
		if (!by.has(d)) by.set(d, []);
		if (!by.get(d)!.includes(svc.title)) by.get(d)!.push(svc.title);
	}
	if (!by.size) return undefined;
	const names = (xs: string[]) => (xs.length < 2 ? xs[0] : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
	return [...by].map(([d, who]) => `Default ${d} — from ${names(who)}'s description of it.`).join(" ");
}
