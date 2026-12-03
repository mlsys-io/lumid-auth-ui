// draft-bus — the chat ↔ an open New workflow draft (2026-11-30, operator: "I just
// typed something in chat … how can I see and apply the suggestion back to the
// workflow canvas?").
//
// While a draft form is open it registers here; the chat then puts "Use in the
// form" under each code block it writes. Pressing it sends the block to the form,
// which works out what it is (a steps file, Python code, or the workflow's
// data / compute / feedback / name) and fills that tab. Nothing is saved: the
// person still reviews the tabs and presses Create.

import { useSyncExternalStore } from "react";
import { parse as parseYaml } from "yaml";

let open = 0;
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };

/** Call when a draft form mounts; the returned function unregisters it. */
export function markDraftOpen(): () => void {
	open += 1; emit();
	return () => { open = Math.max(0, open - 1); emit(); };
}

export function useDraftOpen(): boolean {
	return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => open > 0, () => false);
}

export const DRAFT_APPLY_EVENT = "studio:draft-apply";

export function applyToDraft(text: string, lang: string): void {
	window.dispatchEvent(new CustomEvent(DRAFT_APPLY_EVENT, { detail: { text, lang } }));
}

export interface DraftFields {
	title?: string; id?: string; data?: string[];
	compute?: { site?: string; gpu?: string };
	feedback?: Array<{ step: string; metrics: Array<{ name: string; better: "higher" | "lower" }> }>;
}

export type DraftPiece =
	| { kind: "code"; text: string }
	| { kind: "steps"; text: string }
	| { kind: "fields"; fields: DraftFields }
	| { kind: "unknown"; why: string };

const better = (v: unknown): "higher" | "lower" => (String(v ?? "").toLowerCase().startsWith("low") || v === false ? "lower" : "higher");
const metricOf = (m: unknown) => {
	if (typeof m === "string") return { name: m, better: "higher" as const };
	const o = (m ?? {}) as Record<string, unknown>;
	const name = String(o.name ?? o.metric ?? "").trim();
	return name ? { name, better: better(o.better ?? (o.higher_is_better === false ? "lower" : o.direction)) } : null;
};

/** What a chat code block is, for the form. Pure; tested in workflow.test. */
export function classifyDraftPiece(text: string, lang: string): DraftPiece {
	const l = lang.toLowerCase();
	if (l === "python" || l === "py" || (!l && /^\s*(import |from \S+ import |def )/m.test(text))) return { kind: "code", text };
	let doc: unknown;
	try { doc = parseYaml(text); } catch (e) { return { kind: "unknown", why: `It isn't YAML the form can read (${String((e as Error).message).split("\n")[0]}).` }; }
	if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { kind: "unknown", why: "The form takes a steps file or a list of the workflow's fields." };
	const o = doc as Record<string, unknown>;
	// A workflow's own fields (what the tabs hold).
	if (["feedback", "data", "compute", "title", "id"].some((k) => k in o) && !("ops" in o || "tasks" in o || "apiVersion" in o || "nodes" in o)) {
		const f: DraftFields = {};
		if (typeof o.title === "string") f.title = o.title;
		if (typeof o.id === "string") f.id = o.id;
		if (Array.isArray(o.data)) f.data = o.data.map((d) => (typeof d === "string" ? d : String((d as Record<string, unknown>)?.id ?? ""))).filter(Boolean);
		else if (typeof o.data === "string") f.data = [o.data];
		if (o.compute && typeof o.compute === "object") {
			const c = o.compute as Record<string, unknown>;
			f.compute = { ...(c.site ? { site: String(c.site) } : {}), ...(c.gpu ? { gpu: String(c.gpu) } : {}) };
		}
		if (Array.isArray(o.feedback)) {
			const steps = o.feedback.flatMap((s) => {
				const so = (s ?? {}) as Record<string, unknown>;
				if (Array.isArray(so.metrics)) {
					const ms = so.metrics.map(metricOf).filter((m): m is NonNullable<typeof m> => !!m);
					return ms.length ? [{ step: String(so.step ?? so.name ?? "score"), metrics: ms }] : [];
				}
				return [];
			});
			const bare = o.feedback.map(metricOf).filter((m): m is NonNullable<typeof m> => !!m && !(o.feedback as unknown[]).some((s) => Array.isArray((s as Record<string, unknown>)?.metrics)));
			f.feedback = steps.length ? steps : bare.length ? [{ step: "score", metrics: bare }] : [];
		}
		return { kind: "fields", fields: f };
	}
	return { kind: "steps", text };
}

// ── The chat's draft_workflow results (2026-11-30, n8n-style builder) ──────
// The tool returns a whole draft; Studio drops it into the New workflow canvas,
// opening the canvas first if needed. A draft that arrives with no canvas on
// screen waits here until one opens (any app's New workflow takes it).

export interface ChatWorkflowDraft {
	app?: string; title: string; about?: string; steps_yaml: string;
	steps?: Array<{ id: string; op: string; inputs?: string[]; note?: string }>;
	data?: string[]; compute?: { site?: string; gpu?: string };
	feedback?: Array<{ step: string; metrics: Array<{ name: string; better: "higher" | "lower" }> }>;
	problems?: string[];
	/** A variant: the id of the workflow it is made from (draft_workflow `parent`). */
	parent?: string;
}

export const WORKFLOW_DRAFT_EVENT = "studio:workflow-draft";
let pending: ChatWorkflowDraft | null = null;

/** Hand a chat draft to the canvas: kept until a canvas takes it, and announced now. */
export function deliverWorkflowDraft(d: ChatWorkflowDraft): void {
	pending = d;
	window.dispatchEvent(new CustomEvent<ChatWorkflowDraft>(WORKFLOW_DRAFT_EVENT, { detail: d }));
}

/** Keep a draft for the canvas that is about to open (the page opening it calls this). */
export function holdWorkflowDraft(d: ChatWorkflowDraft): void { pending = d; }

/** The waiting draft, once (a canvas that applies it takes it). */
export function takeWorkflowDraft(): ChatWorkflowDraft | null {
	const d = pending;
	pending = null;
	return d;
}

/** A tool result → a draft, or null when it isn't one. */
export function asChatDraft(r: unknown): ChatWorkflowDraft | null {
	const o = (r ?? {}) as Record<string, unknown>;
	if (o.kind !== "workflow_draft" || typeof o.steps_yaml !== "string" || typeof o.title !== "string") return null;
	return o as unknown as ChatWorkflowDraft;
}

// The open draft, in words, for the chat's context on every turn (the backend
// renders context.workflow_draft into the prompt), so "add a step" edits it.
let snapshot: string | null = null;
export function setDraftSnapshot(text: string | null): void { snapshot = text; }
export function getDraftSnapshot(): string | null { return snapshot; }
