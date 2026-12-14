// agent-loop — words for one pass of improving an agent (Round 12, 2026-12-14): Propose a fix → Try it as a version →
// Compare (C4) → Keep, plus what a run costs and how long it waits. Pure and tested; no MBB words live here — they
// come from the data (a pattern's words, a card's name, the service's metrics).

import { aboutDuration, type MyServiceItem } from "./service-line";

// ── cost and waiting ─────────────────────────────────────────────────────────

/** "41k tokens", "820 tokens", "1.2M tokens". */
export function tokensWords(n: number | undefined | null): string {
	if (n == null || !Number.isFinite(n) || n < 0) return "";
	const t = Math.round(n);
	if (t < 1000) return `${t} token${t === 1 ? "" : "s"}`;
	if (t < 1_000_000) return `${t < 10_000 ? (t / 1000).toFixed(1).replace(/\.0$/, "") : Math.round(t / 1000)}k tokens`;
	return `${(t / 1_000_000).toFixed(1).replace(/\.0$/, "")}M tokens`;
}

/** "$0.31", "under $0.01", "free". */
export function usdWords(usd: number | undefined | null): string {
	if (usd == null || !Number.isFinite(usd)) return "";
	if (usd <= 0) return "free";
	if (usd < 0.01) return "under $0.01";
	return `$${usd < 10 ? usd.toFixed(2) : usd.toFixed(1)}`;
}

/** What a run cost: "$0.31 · 41k tokens · 4 answers reused free". */
export function costLine(u: { cost_usd?: number; tokens?: number; tokens_in?: number; tokens_out?: number; reused?: number } | null | undefined): string {
	if (!u) return "";
	const tokens = u.tokens ?? ((u.tokens_in ?? 0) + (u.tokens_out ?? 0) || undefined);
	const bits = [usdWords(u.cost_usd), tokensWords(tokens)].filter(Boolean);
	if (u.reused) bits.push(`${u.reused} reused free`);
	return bits.join(" · ");
}

/** Before a run: "About $0.30 for 2 cases, from the service's earlier runs". Nothing to go on → "". */
export function estimateLine(est: { cost_usd?: number; from_runs?: number } | null | undefined, scopeWords?: string): string {
	if (!est || est.cost_usd == null || !Number.isFinite(est.cost_usd)) return "";
	const what = scopeWords ? ` for ${scopeWords.charAt(0).toLowerCase()}${scopeWords.slice(1)}` : "";
	const from = est.from_runs ? `, from ${est.from_runs} earlier run${est.from_runs === 1 ? "" : "s"}` : "";
	return `About ${usdWords(est.cost_usd)}${what}${from}`;
}

/** A short wait: "about 40 s" under a minute, else the service line's "about 4 min". */
export function waitWords(seconds: number | undefined | null): string | null {
	if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
	if (seconds < 60) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} s`;
	return aboutDuration(seconds);
}

/** Is this line item a call to the LLM? (the platform's model line, whatever its id) */
export function isLlmItem(it: Pick<MyServiceItem, "service" | "title">): boolean {
	return /(^|[^a-z])llm([^a-z]|$)/i.test(`${it.service} ${it.title}`);
}

/** Under a run that asks the LLM: "#2 in line for the LLM · about 40 s", "3 answers being written now · 2 waiting". */
export function llmLineWords(items: MyServiceItem[]): string | null {
	const llm = items.filter(isLlmItem);
	if (!llm.length) return null;
	const waiting = llm.filter((it) => !it.line.admitted);
	const running = llm.length - waiting.length;
	if (waiting.length) {
		const first = waiting.reduce((a, b) => ((a.line.position ?? 1e9) <= (b.line.position ?? 1e9) ? a : b));
		const eta = waitWords(first.line.eta_s);
		const more = waiting.length > 1 ? ` · ${waiting.length} calls waiting` : "";
		return `#${first.line.position ?? "?"} in line for the LLM${eta ? ` · ${eta}` : ""}${more}${running ? ` · ${running} running` : ""}`;
	}
	return `${running} call${running === 1 ? "" : "s"} to the LLM running now`;
}

// ── propose a fix (C5) ───────────────────────────────────────────────────────

export interface ProposedFix {
	card: string;
	new_card: boolean;
	text: string;
	previous: string;
	why: string;
	based_on?: { pattern?: string; words?: string; evidence?: string[] };
	warnings: string[];
}

/** The fixer's output in one shape (null = it didn't draft one). */
export function asProposedFix(raw: unknown): ProposedFix | null {
	const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const v = (o.value && typeof o.value === "object" ? o.value : o) as Record<string, unknown>;
	const card = typeof v.card === "string" ? v.card.trim() : "";
	const text = typeof v.text === "string" ? v.text : "";
	if (!card || !text.trim()) return null;
	const bo = (v.based_on && typeof v.based_on === "object" ? v.based_on : null) as Record<string, unknown> | null;
	return {
		card, new_card: v.new_card === true, text, previous: typeof v.previous === "string" ? v.previous : "",
		why: typeof v.why === "string" ? v.why.trim() : "",
		...(bo ? { based_on: { ...(typeof bo.pattern === "string" ? { pattern: bo.pattern } : {}), ...(typeof bo.words === "string" ? { words: bo.words } : {}), ...(Array.isArray(bo.evidence) ? { evidence: bo.evidence.map(String) } : {}) } } : {}),
		warnings: Array.isArray(v.warnings) ? v.warnings.map(String).filter(Boolean) : [],
	};
}

/** Its heading: "A new card: numbers_check" / "A change to the card numbers". */
export function fixHeading(f: Pick<ProposedFix, "card" | "new_card">): string {
	return f.new_card ? `A new card: ${f.card}` : `A change to the card ${f.card}`;
}

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** A line diff (longest common subsequence), for "previous → text". Long unchanged runs fold to 2 lines each side. */
export function lineDiff(before: string, after: string, context = 2): Array<DiffLine | { kind: "fold"; n: number }> {
	const a = before ? before.replace(/\r\n/g, "\n").split("\n") : [];
	const b = after ? after.replace(/\r\n/g, "\n").split("\n") : [];
	const n = a.length, m = b.length;
	const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
	for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
	const raw: DiffLine[] = [];
	let i = 0, j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) { raw.push({ kind: "same", text: a[i] }); i++; j++; }
		else if (L[i + 1][j] >= L[i][j + 1]) raw.push({ kind: "del", text: a[i++] });
		else raw.push({ kind: "add", text: b[j++] });
	}
	while (i < n) raw.push({ kind: "del", text: a[i++] });
	while (j < m) raw.push({ kind: "add", text: b[j++] });
	const out: Array<DiffLine | { kind: "fold"; n: number }> = [];
	const near = (k: number) => raw.slice(Math.max(0, k - context), k + context + 1).some((x) => x.kind !== "same");
	let folded = 0;
	raw.forEach((x, k) => {
		if (x.kind === "same" && !near(k)) { folded++; return; }
		if (folded) { out.push({ kind: "fold", n: folded }); folded = 0; }
		out.push(x);
	});
	if (folded) out.push({ kind: "fold", n: folded });
	return out;
}

/** A version id from a fix: "fix_profit_equation" (the pattern's words, short), unique among `taken`. */
export function fixVersionId(words: string, taken: Iterable<string>): string {
	const base = `fix_${words.toLowerCase().replace(/^((missed|gave|no|the|a|an)\s+)+/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").split("_").slice(0, 3).join("_")}`.replace(/_+$/, "") || "fix";
	const used = new Set(taken);
	let id = base.slice(0, 40), i = 2;
	const root = id;
	while (used.has(id)) id = `${root}_${i++}`;
	return id;
}

/** A fixed version's name in words — what Compare and Keep say: "Fixed structure card", "New card: numbers". */
export function fixVersionTitle(f: Pick<ProposedFix, "card" | "new_card">): string {
	return f.new_card ? `New card: ${f.card}` : `Fixed ${f.card} card`;
}

// ── compare (C4) ─────────────────────────────────────────────────────────────

export interface CompareSide { run?: string; label?: string; score?: number; cost_usd?: number; tokens?: number; reused?: number; questions?: number }
export interface CompareReply {
	/** Paired questions (both runs answered them). */
	n: number;
	/** b − a, in points (0–100); `delta` on the 0–1 scale is read too. */
	delta_points?: number;
	delta?: number;
	low?: number; high?: number;
	ci?: [number, number];
	better?: number; worse?: number; same?: number;
	cases?: number;
	a?: CompareSide; b?: CompareSide;
	/** The interval wasn't worked out (too few cases): why, in identity's words. */
	ci_withheld?: boolean; ci_reason?: string;
	/** Questions only one run answered (left out of the pairing). */
	only_a?: number; only_b?: number;
}

/** Identity's reply (#305: {paired_delta, ci_low, ci_high, wins, losses, ties, n_pairs, cases, cost_a, cost_b, only_a,
 *  only_b, by_type, ci_withheld?, ci_reason?}; scores 0–1) in one shape. The shape above is read as it is. */
export function asCompareReply(raw: unknown): CompareReply {
	const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
	if (!("paired_delta" in o) && !("n_pairs" in o)) return o as unknown as CompareReply;
	const side = (v: unknown): CompareSide | undefined => {
		if (typeof v === "number") return { cost_usd: v };
		if (v && typeof v === "object") return v as CompareSide;
		return undefined;
	};
	const out: CompareReply = { n: n(o.n_pairs) ?? 0 };
	if (n(o.paired_delta) != null) out.delta = n(o.paired_delta);
	if (n(o.ci_low) != null) out.low = n(o.ci_low);
	if (n(o.ci_high) != null) out.high = n(o.ci_high);
	if (n(o.wins) != null) out.better = n(o.wins);
	if (n(o.losses) != null) out.worse = n(o.losses);
	if (n(o.ties) != null) out.same = n(o.ties);
	if (n(o.cases) != null) out.cases = n(o.cases);
	if (side(o.cost_a)) out.a = side(o.cost_a);
	if (side(o.cost_b)) out.b = side(o.cost_b);
	if (n(o.only_a)) out.only_a = n(o.only_a);
	if (n(o.only_b)) out.only_b = n(o.only_b);
	if (o.ci_withheld === true) { out.ci_withheld = true; delete out.low; delete out.high; }
	if (typeof o.ci_reason === "string" && o.ci_reason.trim()) out.ci_reason = o.ci_reason.trim();
	return out;
}

const pts = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : "±"}${Math.abs(x).toFixed(1)}`;

/** The change and its interval in points, whatever scale the reply used. */
export function compareNumbers(r: CompareReply): { delta: number; low?: number; high?: number } | null {
	const scale = r.delta_points != null ? 1 : 100;
	const d = r.delta_points ?? r.delta;
	if (d == null || !Number.isFinite(d)) return null;
	const [lo, hi] = r.ci ?? [r.low, r.high];
	return { delta: d * scale, ...(lo != null && Number.isFinite(lo) ? { low: lo * scale } : {}), ...(hi != null && Number.isFinite(hi) ? { high: hi * scale } : {}) };
}

/** "+6.2 points, likely between +1.0 and +11.4 · 14 better, 3 worse". */
export function compareWords(r: CompareReply): string {
	const x = compareNumbers(r);
	if (!x) return r.n ? `${r.n} questions in common, but no change was worked out.` : "The two runs share no questions.";
	const interval = x.low != null && x.high != null ? `, likely between ${pts(x.low)} and ${pts(x.high)}` : "";
	const counts = [r.better != null ? `${r.better} better` : "", r.worse != null ? `${r.worse} worse` : ""].filter(Boolean).join(", ");
	const withheld = r.ci_withheld ? ` · no range yet${r.ci_reason ? `: ${r.ci_reason.replace(/\.$/, "")}` : ""}` : "";
	return `${pts(x.delta)} points${interval}${counts ? ` · ${counts}` : ""}${withheld}`;
}

export type CompareVerdict = "better" | "worse" | "tied";
/** Better only when the whole interval is above zero; worse below; otherwise they can't be told apart yet. */
export function compareVerdict(r: CompareReply): CompareVerdict {
	const x = compareNumbers(r);
	if (!x || x.low == null || x.high == null) return "tied";
	if (x.low > 0) return "better";
	if (x.high < 0) return "worse";
	return "tied";
}

/** The verdict's sentence: "v3 is better than the agent." / "… can't tell them apart yet — widen the scope." */
export function verdictWords(r: CompareReply, version: string): string {
	const v = compareVerdict(r);
	if (v === "better") return `${version} is better than the agent. Keep it to make it the agent.`;
	if (v === "worse") return `${version} is worse than the agent.`;
	if (r.ci_withheld) return `Too few cases to tell ${version} and the agent apart — widen the scope, then compare again.`;
	return `Can't tell ${version} and the agent apart yet — try a wider scope for more questions.`;
}

/** Each side's cost: "The agent: $0.00 (its answers reused, free) · v3: $0.31 · 41k tokens". */
export function compareCostWords(r: CompareReply, version: string): string {
	const side = (s: CompareSide | undefined, name: string) => {
		if (!s) return "";
		const c = costLine(s);
		const reusedAll = (s.reused != null && s.questions != null && s.reused >= s.questions) || (!s.cost_usd && (s.reused ?? 0) > 0);
		return `${name}: ${reusedAll ? "free, its answers reused" : c || "—"}`;
	};
	return [side(r.a, "The agent"), side(r.b, version)].filter(Boolean).join(" · ");
}

/** A refusal in words (409 = judged differently; anything else says what to do). */
export function compareRefusalWords(e: unknown): string {
	const status = (e as { status?: number })?.status;
	const msg = e instanceof Error ? e.message : String(e ?? "");
	if (status === 409) return msg && !/^HTTP|conflict$/i.test(msg) ? msg : "These two runs were judged differently, so their scores can't be compared. Run both again.";
	if (status === 404) return "One of the two runs has no questions to compare yet — wait for both to finish.";
	return msg ? msg.charAt(0).toUpperCase() + msg.slice(1) : "Couldn't compare them.";
}

/** Before Compare runs: what it will do, said once. */
export function compareRunWords(version: string, scopeWords: string): string {
	return `Runs the agent and ${version} on ${scopeWords.charAt(0).toLowerCase()}${scopeWords.slice(1)}, with the same judge. Answers the agent already gave are reused for free — you pay only for ${version}'s.`;
}

/** After Keep: "Kept v3 — My analyst is now v4." */
export function keptWords(agentTitle: string, version: string, newNumber: number): string {
	return `Kept ${version} — ${agentTitle} is now v${newNumber}.`;
}
