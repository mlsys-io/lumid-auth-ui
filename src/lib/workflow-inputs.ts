// workflow-inputs — a workflow's inputs, in one place (2026-12-01, operator:
// "need a better way to identify, specify inputs").
//
// A step graph's inputs are its top-level `inputs:` (name → rows). A step that
// reads a name that is neither a step nor a declared input is an input nobody
// declared — the canvas only showed it as a red diagnostic, and no run could
// set it. The Inputs tab lists the declared ones (name · default · kind) and
// offers "Make it an input" for the undeclared; Run asks for their values.
//
// Kinds are read from the value, never stored: a `fetch:https://…` row is web
// data (lum.id fetches it when the run starts); several rows are a list; a
// numeric single value is a number; anything else is text.

import { parseDocument, isMap, isScalar, isSeq, type Document } from "yaml";

export type InputKind = "text" | "number" | "list" | "web";
export interface WfInput { name: string; kind: InputKind; /** text/number/web: one value; list: one per line */ value: string }

const WEB = "fetch:";
// Keep untouched lines as people wrote them: [city], not [ city ].
const OUT = { flowCollectionPadding: false } as const;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function inputNameProblem(name: string, taken: string[] = []): string | null {
	if (!name.trim()) return "Give it a name.";
	if (!NAME_RE.test(name)) return "Letters, digits and _ only, starting with a letter.";
	if (taken.includes(name)) return `There's already a step or input called ${name}.`;
	return null;
}

function rowsOf(v: unknown): string[] {
	if (Array.isArray(v)) return v.map((x) => (x == null ? "" : String(x)));
	if (v == null) return [];
	return [String(v)];
}

export function kindOf(rows: string[]): InputKind {
	if (rows.length > 1) return "list";
	const v = rows[0] ?? "";
	if (v.trim().startsWith(WEB)) return "web";
	if (v.trim() !== "" && Number.isFinite(Number(v))) return "number";
	return "text";
}

function toInput(name: string, raw: unknown): WfInput {
	const rows = rowsOf(raw);
	const kind = kindOf(rows);
	const value = kind === "list" ? rows.join("\n") : kind === "web" ? rows[0].trim().slice(WEB.length) : rows[0] ?? "";
	return { name, kind, value };
}

/** What a workflow's measurements are called with, as inputs a run (or a setup
 *  of an experiment) can set (2026-12-06, step 4 of My Serving Lab: Simulate has
 *  no steps, so "Vary" offered nothing — not even the simulator's `overrides`).
 *  A run's value of the same name wins over the measurement's (LumidOS #213).
 *  `{{ prev.x }}` / `{{ args.x }}` wiring is not offered; an object is shown as
 *  JSON ({} as empty); the first measurement to name an input sets its default. */
export function measurementInputs(feedback: Array<{ module?: string; inputs?: Record<string, unknown> }>): WfInput[] {
	const out: WfInput[] = [];
	for (const f of feedback) {
		if (!f.module?.trim()) continue;
		for (const [name, v] of Object.entries(f.inputs ?? {})) {
			if (!NAME_RE.test(name) || out.some((i) => i.name === name)) continue;
			if (typeof v === "string" && v.includes("{{")) continue;
			if (v !== null && typeof v === "object" && !Array.isArray(v)) {
				out.push({ name, kind: "text", value: Object.keys(v).length ? JSON.stringify(v) : "" });
				continue;
			}
			out.push(toInput(name, v));
		}
	}
	return out;
}

/** Rows for a graph's `inputs:` from one input as edited. */
export function rowsFor(i: WfInput): string[] {
	if (i.kind === "list") return i.value.split("\n").map((s) => s.trim()).filter(Boolean);
	if (i.kind === "web") return [WEB + i.value.trim()];
	return [i.value];
}

function parse(text: string): Document | null {
	try {
		const d = parseDocument(text || "");
		return d.errors.length ? null : d;
	} catch { return null; }
}

/** The graph's declared inputs, in file order. */
export function readGraphInputs(text: string): WfInput[] {
	const d = parse(text);
	const js = d?.toJS() as { inputs?: Record<string, unknown> } | null | undefined;
	if (!js || typeof js.inputs !== "object" || js.inputs == null || Array.isArray(js.inputs)) return [];
	return Object.entries(js.inputs).map(([k, v]) => toInput(k, v));
}

/** Names steps read that are neither a step nor a declared input, in first-read order. */
export function undeclaredReads(text: string): Array<{ name: string; readBy: string[] }> {
	const d = parse(text);
	const js = d?.toJS() as { inputs?: Record<string, unknown>; ops?: Array<{ id?: string; inputs?: unknown }> } | null | undefined;
	const ops = Array.isArray(js?.ops) ? js!.ops : [];
	const ids = new Set(ops.map((o) => String(o?.id ?? "")));
	const declared = new Set(Object.keys(js?.inputs && typeof js.inputs === "object" ? js.inputs : {}));
	const out = new Map<string, string[]>();
	for (const o of ops) {
		const ins = Array.isArray(o?.inputs) ? o.inputs : o?.inputs != null ? [o.inputs] : [];
		for (const raw of ins) {
			const n = String(raw);
			// "route.branch" style refs point at a step.
			const base = n.split(".")[0];
			if (ids.has(n) || ids.has(base) || declared.has(n)) continue;
			out.set(n, [...(out.get(n) ?? []), String(o?.id ?? "?")]);
		}
	}
	return [...out].map(([name, readBy]) => ({ name, readBy }));
}

/**
 * Write the graph's `inputs:` (comment-preserving; the rest untouched). An empty
 * list removes the block. A new block goes above `ops:`, where people read it.
 */
export function writeGraphInputs(text: string, inputs: WfInput[]): string {
	const d = parse(text);
	if (!d) return text;
	if (!inputs.length) {
		d.delete("inputs");
		return d.toString(OUT);
	}
	const block: Record<string, string[]> = {};
	for (const i of inputs) if (i.name.trim()) block[i.name.trim()] = rowsFor(i);
	const had = d.has("inputs");
	d.set("inputs", d.createNode(block));
	if (!had && isMap(d.contents)) {
		// Move the new pair above ops: (after name/description, if any).
		const items = d.contents.items;
		// A pair added with set() has a plain-string key; parsed ones are Scalars.
		const keyOf = (p: { key: unknown }) => (isScalar(p.key) ? p.key.value : p.key);
		const at = items.findIndex((p) => keyOf(p) === "ops");
		const mine = items.findIndex((p) => keyOf(p) === "inputs");
		if (at >= 0 && mine > at) {
			const [pair] = items.splice(mine, 1);
			items.splice(at, 0, pair);
			// The file's header comment hangs on the first key (ops:); keep it at the top.
			const opsKey = items[at + 1]?.key;
			if (at === 0 && isScalar(opsKey) && opsKey.commentBefore && !d.commentBefore) {
				d.commentBefore = opsKey.commentBefore;
				opsKey.commentBefore = undefined;
			}
		}
	}
	// Flow style for short single-value rows keeps the block readable.
	const node = d.get("inputs", true);
	if (isMap(node)) for (const p of node.items) if (isSeq(p.value) && p.value.items.length <= 1) p.value.flow = true;
	return d.toString(OUT);
}

/** What a run sends for the inputs a person can set (web data keeps its default). */
export function runArgs(inputs: WfInput[]): Record<string, string | string[]> {
	const out: Record<string, string | string[]> = {};
	for (const i of inputs) {
		if (i.kind === "web" || !i.name) continue;
		out[i.name] = i.kind === "list" ? rowsFor(i) : i.value;
	}
	return out;
}

/** A run's inputs in words: "city=Singapore · days=3". */
export function inputsWords(args: Record<string, unknown> | null | undefined, max = 3): string {
	if (!args) return "";
	const parts = Object.entries(args).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(", ") : String(v)}`);
	const shown = parts.slice(0, max).join(" · ");
	return parts.length > max ? `${shown} · +${parts.length - max} more` : shown;
}
