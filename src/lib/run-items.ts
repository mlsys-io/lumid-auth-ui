// run-items — a run's QUESTIONS (Round 12, 2026-12-14; contract C3). A measurement that grades answers one by one
// may return `items` (one per question it scored) and `patterns` (misses that repeat). Any app can emit them; the run
// panel's Questions section reads only this shape, through these pure words:
//
//   item:    {id: "<case>/<q>", case, q, type, score (0..1), possible, covered[], partial[], missed[], reason,
//             answer (omitted for the holdout), judge, cost_usd, tokens_in, tokens_out, reused, pattern?,
//             top_line_first?, error?}
//   holdout: covered_n / partial_n / missed_n with empty lists, and no answer, reason or pattern
//   pattern: {id, words ("missed the profit equation"), card | null, items: [id…], cases: n}
//
// GET /me/runs/items?app=&loop=&run= → {items, patterns, judge, next?, usage?, scope?, agent?, warnings?}.

export interface RunItem {
	id: string;
	case?: string;
	q?: string | number;
	type?: string;
	score?: number | null;
	possible?: number;
	covered?: string[];
	partial?: string[];
	missed?: string[];
	covered_n?: number;
	partial_n?: number;
	missed_n?: number;
	reason?: string;
	answer?: string;
	judge?: string;
	cost_usd?: number;
	tokens_in?: number;
	tokens_out?: number;
	reused?: boolean;
	pattern?: string;
	top_line_first?: boolean;
	/** A question that couldn't be scored: why. */
	error?: string;
	/** The question itself, when the measurement sends it. */
	question?: string;
}
export interface RunPattern { id: string; words: string; card?: string | null; items: string[]; cases: number }
export interface RunJudge { model?: string; prompt_sha?: string; panel?: number }
export interface RunUsage { cost_usd?: number; tokens?: number; tokens_in?: number; tokens_out?: number; reused?: number; calls?: number }
export interface RunItems {
	items: RunItem[];
	patterns: RunPattern[];
	judge?: RunJudge | string | null;
	/** The measurement's own one-line next step (preferred over ours). */
	next?: string;
	usage?: RunUsage;
	scope?: { split?: string; cases?: number; types?: string[] };
	agent?: { id?: string; version?: number; fingerprint?: string; model?: string };
	warnings?: string[];
	items_file?: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean) : []);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The reply in one shape (an older or partial reply never throws). null = the run graded no questions. */
export function asRunItems(raw: unknown): RunItems | null {
	const r = obj(raw);
	const src = Array.isArray(r.items) ? r : obj(r.data);
	const list = Array.isArray(src.items) ? src.items : [];
	const items: RunItem[] = list.map(obj).filter((o) => str(o.id) || str(o.case)).map((o) => {
		const it: RunItem = { id: str(o.id) ?? `${str(o.case)}/${String(o.q ?? "")}` };
		for (const k of ["case", "type", "reason", "answer", "judge", "pattern", "error", "question"] as const) { const v = str(o[k]); if (v) it[k] = v; }
		if (o.q != null) it.q = o.q as string | number;
		for (const k of ["possible", "covered_n", "partial_n", "missed_n", "cost_usd", "tokens_in", "tokens_out"] as const) { const v = num(o[k]); if (v != null) it[k] = v; }
		const sc = num(o.score);
		it.score = sc != null ? Math.max(0, Math.min(1, sc > 1 && sc <= 100 ? sc / 100 : sc)) : null;
		for (const k of ["covered", "partial", "missed"] as const) { const v = strs(o[k]); if (v.length) it[k] = v; }
		if (o.reused === true) it.reused = true;
		if (typeof o.top_line_first === "boolean") it.top_line_first = o.top_line_first;
		return it;
	});
	if (!items.length) return null;
	const patterns: RunPattern[] = (Array.isArray(src.patterns) ? src.patterns : []).map(obj).filter((p) => str(p.words)).map((p, i) => ({
		id: str(p.id) ?? `p${i + 1}`, words: str(p.words)!, card: str(p.card) ?? null, items: strs(p.items), cases: num(p.cases) ?? 0,
	}));
	const out: RunItems = { items, patterns };
	if (src.judge != null) out.judge = typeof src.judge === "string" ? src.judge : obj(src.judge) as RunJudge;
	if (str(src.next)) out.next = str(src.next);
	if (src.usage && typeof src.usage === "object") out.usage = obj(src.usage) as RunUsage;
	else if (num(src.cost_usd) != null) out.usage = { cost_usd: num(src.cost_usd) };
	if (src.scope && typeof src.scope === "object") out.scope = obj(src.scope) as RunItems["scope"];
	if (src.agent && typeof src.agent === "object") out.agent = obj(src.agent) as RunItems["agent"];
	if (strs(src.warnings).length) out.warnings = strs(src.warnings);
	if (str(src.items_file)) out.items_file = str(src.items_file);
	return out;
}

/** A holdout question: scored, but its text, answer and reasons stay inside the measurement. */
export function isHoldout(it: RunItem): boolean {
	return !it.answer && !it.reason && !it.covered?.length && !it.partial?.length && !it.missed?.length
		&& (it.covered_n != null || it.partial_n != null || it.missed_n != null);
}

/** "52%" (one question's or a mean score); "—" when it couldn't be scored. */
export function pctWords(score: number | null | undefined): string {
	return score == null || !Number.isFinite(score) ? "—" : `${Math.round(score * 100)}%`;
}

/** The question's place: "case 3 · question 2", from its id when the fields are missing. */
export function itemPlace(it: RunItem): string {
	const [c, q] = it.case != null ? [it.case, it.q] : it.id.split("/");
	const cs = String(c ?? "").replace(/^case[_-]?/i, "");
	return q != null && String(q) !== "" ? `case ${cs} · question ${String(q).replace(/^q/i, "")}` : `case ${cs}`;
}

/** A question type in words: "quantitative" → "Quantitative". */
export function typeWords(t: string | undefined): string {
	if (!t) return "";
	const w = t.replace(/[_-]+/g, " ").trim();
	return w.charAt(0).toUpperCase() + w.slice(1);
}

export type ItemTone = "full" | "partial" | "miss" | "error";
export function itemTone(it: RunItem): ItemTone {
	if (it.error || it.score == null) return "error";
	if (it.score >= 0.999) return "full";
	return it.score > 0 ? "partial" : "miss";
}

/** What the judge looked for, in rows: missed first, then partly covered. A holdout question gives counts only. */
export function keypointRows(it: RunItem): Array<{ label: string; items: string[] }> {
	if (isHoldout(it)) {
		const parts = [
			it.missed_n ? `${it.missed_n} missed` : "", it.partial_n ? `${it.partial_n} partly` : "", it.covered_n ? `${it.covered_n} covered` : "",
		].filter(Boolean);
		return parts.length ? [{ label: "Key points", items: [parts.join(" · ")] }] : [];
	}
	const out: Array<{ label: string; items: string[] }> = [];
	if (it.missed?.length) out.push({ label: "Missed", items: it.missed });
	if (it.partial?.length) out.push({ label: "Partly", items: it.partial });
	return out;
}

/** A question's one line: "62% · missed 2 key points · partly 1". */
export function itemLine(it: RunItem): string {
	if (it.error) return `Couldn't be scored: ${it.error}`;
	const missed = it.missed?.length ?? it.missed_n ?? 0;
	const partly = it.partial?.length ?? it.partial_n ?? 0;
	const bits = [pctWords(it.score)];
	if (missed) bits.push(`missed ${missed} key point${missed === 1 ? "" : "s"}`);
	if (partly) bits.push(`partly ${partly}`);
	if (!missed && !partly && it.score != null && it.score >= 0.999) bits.push("every key point");
	if (it.top_line_first === false) bits.push("no top line first");
	if (it.reused) bits.push("answer reused");
	return bits.join(" · ");
}

/** The judge in words: "Judged by claude-sonnet-4-6 · judge 3f9a1c" — every row names its judge. */
export function judgeWords(judge: RunItems["judge"], items: RunItem[] = []): string {
	if (typeof judge === "string" && judge.trim()) return `Judged by ${judge.trim()}`;
	const j = (judge && typeof judge === "object" ? judge : {}) as RunJudge;
	if (j.model) {
		const sha = j.prompt_sha ? ` · judge ${j.prompt_sha.slice(0, 6)}` : "";
		const panel = j.panel && j.panel > 1 ? ` · panel of ${j.panel}` : "";
		return `Judged by ${j.model}${sha}${panel}`;
	}
	const named = items.find((i) => i.judge)?.judge;
	return named ? `Judged by ${named}` : "";
}

/** A pattern's counts: "3 questions · 2 cases". */
export function patternCounts(p: RunPattern): string {
	const n = p.items.length;
	return `${n} question${n === 1 ? "" : "s"}${p.cases ? ` · ${p.cases} case${p.cases === 1 ? "" : "s"}` : ""}`;
}

/** Patterns, the most questions first. */
export function sortedPatterns(ps: RunPattern[]): RunPattern[] {
	return [...ps].sort((a, b) => b.items.length - a.items.length || b.cases - a.cases);
}

/** Questions to read first: those that couldn't be scored, then lowest score first; the order is stable. */
export function sortedItems(items: RunItem[]): RunItem[] {
	const rank = (it: RunItem) => (it.error || it.score == null ? -1 : it.score);
	return items.map((it, i) => ({ it, i })).sort((a, b) => rank(a.it) - rank(b.it) || a.i - b.i).map((x) => x.it);
}

/** The header line: "6 questions · 2 cases · 52% on average". */
export function itemsSummary(r: RunItems): string {
	const scored = r.items.filter((i) => i.score != null && !i.error);
	const cases = new Set(r.items.map((i) => i.case ?? i.id.split("/")[0])).size;
	const mean = scored.length ? scored.reduce((s, i) => s + (i.score ?? 0), 0) / scored.length : null;
	const bits = [`${r.items.length} question${r.items.length === 1 ? "" : "s"}`, `${cases} case${cases === 1 ? "" : "s"}`];
	if (mean != null) bits.push(`${pctWords(mean)} on average`);
	const errs = r.items.length - scored.length;
	if (errs) bits.push(`${errs} not scored`);
	return bits.join(" · ");
}

export interface NextStep { text: string; action: "propose" | "widen" | "rerun" | null; pattern?: string }

/**
 * ONE next step for the run (every run panel names one). The measurement's own `next` wins; otherwise:
 *   a pattern with 2+ questions → "3 questions missed the profit equation → Propose a fix" (or "→ edit a card" when
 *   the app offers no fixer); questions that couldn't be scored → run again; every question full → widen the scope;
 *   misses that don't repeat → "No misses repeat — widen the scope".
 */
export function nextStep(r: RunItems, o: { canPropose: boolean; canWiden?: boolean }): NextStep {
	const top = sortedPatterns(r.patterns)[0];
	const verb = o.canPropose ? "Propose a fix" : "edit a card";
	if (r.next) {
		const proposes = /propose a fix\s*$/i.test(r.next);
		const text = proposes && !o.canPropose ? r.next.replace(/propose a fix\s*$/i, "edit a card") : r.next;
		return { text, action: proposes && o.canPropose ? "propose" : /widen|wider|more cases|scope/i.test(r.next) ? "widen" : null, ...(proposes && top ? { pattern: top.id } : {}) };
	}
	if (top && top.items.length >= 2) {
		return { text: `${top.items.length} questions ${top.words} → ${verb}`, action: o.canPropose ? "propose" : null, pattern: top.id };
	}
	const errs = r.items.filter((i) => i.error || i.score == null).length;
	if (errs) return { text: `${errs} question${errs === 1 ? "" : "s"} couldn't be scored → run it again`, action: "rerun" };
	const widen = o.canWiden === false ? "" : " — widen the scope";
	if (r.items.every((i) => (i.score ?? 0) >= 0.999)) return { text: `Every question scored full marks${widen}`, action: widen ? "widen" : null };
	if (top) return { text: `Only one question ${top.words} → ${verb}`, action: o.canPropose ? "propose" : null, pattern: top.id };
	return { text: `No misses repeat${widen}`, action: widen ? "widen" : null };
}
