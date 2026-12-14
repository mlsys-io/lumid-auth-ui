// agent-grow — widen what a measurement covers, one change per pass (Round 12, 2026-12-14): the SCOPE (how many
// cases, which question types) and the NUMBERS it reports (score per type, cost per answer, tokens per answer). Both
// come from what the service declares — its knobs and its metrics — and are written into the workflow's measurement
// (`feedback[].inputs.scope`, `feedback[].metrics`) by the same comment-preserving spec edit as every other change.
// No YAML for the person; nothing app-specific here (the split names and counts are the service's words).

import type { FeedbackMetric, FeedbackStep } from "./app-spec";
import { valueWords, type MeasureService } from "./measure-service";
import { humanMetric } from "./run-answer";
import { estimateLine } from "./agent-loop";

export interface Scope { split: string; n?: number; types?: string[] }

/** The splits in widening order when the service names none (contract C2): first 2 → screen → dev → all. */
export const DEFAULT_LADDER: Scope[] = [{ split: "first", n: 2 }, { split: "screen" }, { split: "dev" }, { split: "all" }];

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

/** The measurement's scope as written (absent → the first rung). */
export function scopeOf(fb: FeedbackStep | undefined): Scope {
	const s = obj(fb?.inputs?.scope);
	const split = typeof s.split === "string" && s.split ? s.split : "first";
	const n = typeof s.n === "number" && s.n > 0 ? s.n : split === "first" ? 2 : undefined;
	const types = Array.isArray(s.types) ? s.types.map(String).filter(Boolean) : undefined;
	return { split, ...(n ? { n } : {}), ...(types?.length ? { types } : {}) };
}

const knob = (svc: MeasureService | undefined, name: string) => svc?.knobs.find((k) => k.name === name && (!k.in || k.in === "scope"));

/** The service's words for one split. Its `about` lists them as "first: 2 cases · about 3 min; screen: 8 cases · …",
 *  so a segment that starts with the value is read whole (a value's name inside another's words — "the first time" —
 *  must not cut it); otherwise the shared reader. */
export function splitWords(about: string | undefined, value: string, values: string[]): string | undefined {
	for (const seg of (about ?? "").split(";")) {
		const m = new RegExp(`^\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:–—-]\\s*(.+)$`).exec(seg);
		if (m) return m[1].trim().replace(/[\s,.]+$/, "") || undefined;
	}
	return valueWords(about, value, values);
}

/** The scope choices, narrowest first, each in words: the service's `split` knob, else the default ladder. The
 *  holdout, when offered, is last and says that only its scores come back. */
export function scopeChoices(svc: MeasureService | undefined): Array<{ scope: Scope; words: string }> {
	const k = knob(svc, "split");
	const values = k?.values.map(String) ?? [];
	const ladder: Scope[] = values.length ? values.map((v) => (v === "first" ? { split: v, n: 2 } : { split: v })) : DEFAULT_LADDER;
	return ladder.map((scope) => ({ scope, words: scopeWords(scope, k ? splitWords(k.about, scope.split, values) : undefined) }));
}

/** "First 2 cases", "Screen — 8 cases", "All cases", "Holdout — scores only"; `about` = the service's words for it. */
export function scopeWords(s: Scope, about?: string): string {
	const name = s.split === "first" ? `First ${s.n ?? 2} case${(s.n ?? 2) === 1 ? "" : "s"}`
		: s.split === "all" ? "All cases"
		: `${s.split.charAt(0).toUpperCase()}${s.split.slice(1)}`;
	const extra = about ?? (s.split === "holdout" ? "scores only" : "");
	const types = s.types?.length ? ` · ${s.types.join(", ")} only` : "";
	return `${name}${extra ? ` — ${extra}` : ""}${types}`;
}

/** What a run of this scope will cost, before it runs. The service's own words for the split when they name a price
 *  ("About 8 cases · about 9 min · about $0.80 the first time"); else its one estimate, but only for the first rung it
 *  was measured on — never stretched to a wider scope. "" = nothing honest to say. */
export function scopeEstimate(svc: MeasureService | undefined, s: Scope): string {
	const k = knob(svc, "split");
	const words = k ? splitWords(k.about, s.split, k.values.map(String)) : undefined;
	if (words && /\$\d/.test(words)) return `${scopeWords(s)}: ${words.replace(/^\d+ cases? · /, "")}`;
	return s.split === "first" ? estimateLine(svc?.estimate, scopeWords(s)) : "";
}

/** The next rung up, or null at the top (the holdout is never "the next" — it is chosen on purpose). */
export function widerScope(cur: Scope, svc: MeasureService | undefined): Scope | null {
	const ladder = scopeChoices(svc).map((c) => c.scope).filter((s) => s.split !== "holdout");
	const i = ladder.findIndex((s) => s.split === cur.split && (s.split !== "first" || (s.n ?? 2) === (cur.n ?? 2)));
	const next = i >= 0 ? ladder[i + 1] : ladder.find((s) => s.split !== cur.split);
	return next ? { ...next, ...(cur.types?.length ? { types: cur.types } : {}) } : null;
}

/** The question types the service can narrow to (its `types` knob). */
export function typeChoices(svc: MeasureService | undefined): string[] {
	return knob(svc, "types")?.values.map(String) ?? [];
}

/** The measurement with a new scope (`inputs.scope`); the rest is untouched. */
export function withScope(fb: FeedbackStep, scope: Scope): FeedbackStep {
	const out: Obj = { split: scope.split };
	if (scope.n) out.n = scope.n;
	if (scope.types?.length) out.types = scope.types;
	return { ...fb, inputs: { ...(fb.inputs ?? {}), scope: out } };
}

/** A group of numbers the person adds in one tick. */
export interface MetricGroup { id: "per_type" | "cost" | "tokens" | "other"; words: string; metrics: FeedbackMetric[] }

/** The service's numbers, grouped as the person picks them: the goal's per-type numbers ("score per type"), cost per
 *  answer, tokens per answer; anything else one by one. The goal metric itself is always on, never a choice. */
export function metricGroups(svc: MeasureService | undefined, goal: string): MetricGroup[] {
	const all = svc?.metrics ?? [];
	const out: MetricGroup[] = [];
	const perType = all.filter((m) => m.name !== goal && m.name.startsWith(`${goal}_`));
	if (perType.length) out.push({ id: "per_type", words: `${humanMetric(goal).label} per type (${perType.map((m) => m.name.slice(goal.length + 1)).join(", ")})`, metrics: perType.map(({ name, better }) => ({ name, better })) });
	const cost = all.find((m) => m.name === "cost_per_answer");
	if (cost) out.push({ id: "cost", words: "Cost per answer", metrics: [{ name: cost.name, better: cost.better }] });
	const tok = all.find((m) => m.name === "tokens_per_answer");
	if (tok) out.push({ id: "tokens", words: "Tokens per answer", metrics: [{ name: tok.name, better: tok.better }] });
	return out;
}

/** Which groups the measurement reports now. */
export function groupsOn(fb: FeedbackStep | undefined, groups: MetricGroup[]): Set<MetricGroup["id"]> {
	const have = new Set((fb?.metrics ?? []).map((m) => m.name));
	return new Set(groups.filter((g) => g.metrics.every((m) => have.has(m.name))).map((g) => g.id));
}

/** The measurement with a group's numbers added or taken away (the goal metric stays first). */
export function withGroup(fb: FeedbackStep, g: MetricGroup, on: boolean): FeedbackStep {
	const names = new Set(g.metrics.map((m) => m.name));
	const rest = fb.metrics.filter((m) => !names.has(m.name));
	return { ...fb, metrics: on ? [...rest, ...g.metrics] : rest };
}
