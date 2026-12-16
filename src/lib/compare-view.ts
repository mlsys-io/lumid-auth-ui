// compare-view — what the Compare page puts first, what it will not rank, how a simulator is set against a real
// GPU, and how the table leaves the page as text (round 15, 2026-12-16; tester doc "UI/UX 2", "Features 4 and 5").
// Pure functions over the rows `compareSides` already made; the page only draws them. Tested in r15-ux.test.ts.

import type { GoalLimit } from "@/lib/app-spec";
import { isTiny, type MetricRow, type SideStats } from "@/lib/compare";
import type { CompareSide } from "@/lib/compare-sides";
import { deltaWords, meanWords, mLabel, mVal } from "@/lib/compare-sides";
import type { MeasuredBy } from "@/lib/measured-by";

// ── what comes first ─────────────────────────────────────────────────────

/** The metrics the goal and its limits are about, goal first: "goodput" then "ttft_ms_p99". */
export function focusMetrics(goal: { metric?: string; limits?: GoalLimit[] } | null | undefined): string[] {
	const out: string[] = [];
	if (goal?.metric) out.push(goal.metric);
	for (const l of goal?.limits ?? []) if (!out.includes(l.metric)) out.push(l.metric);
	return out;
}

/** Rows split into the ones that matter for the goal (in the goal's order) and the rest (in their own order).
 *  No focus (the app states no goal), or none of them measured: everything is "first" and nothing folds. */
export function splitRows<R extends MetricRow>(rows: R[], focus: readonly string[]): { first: R[]; rest: R[] } {
	const mine = focus.map((m) => rows.find((r) => r.metric === m)).filter((r): r is R => !!r);
	if (!mine.length) return { first: rows, rest: [] };
	return { first: mine, rest: rows.filter((r) => !mine.includes(r)) };
}

// ── what is not ranked ───────────────────────────────────────────────────

/** Numbers that say how a run was served, not how it did: a cache saving is not a result to win. */
const NEVER_RANKED = /(^|_)(saved|savings|cache|cached|reuse|reused|hit|hits)(_|$)/i;
export const isRanked = (metric: string): boolean => !NEVER_RANKED.test(metric);

const mixedWays = (sides: Pick<CompareSide, "measuredBy">[]): boolean => {
	const by = new Set(sides.map((s) => s.measuredBy).filter(Boolean));
	return by.has("sim") && by.has("gpu");
};

/** The rows as the page should rank them: no best and no better/worse where
 *  - the metric is a bookkeeping number (cache saving),
 *  - every side reads the same to a reader (16.58 vs 16.58, or within 0.5%),
 *  - a simulated side stands beside a measured one (they are not racing; a simulator's $0 is not a win).
 *  A gap that is tiny reads "same" (delta 0). */
export type CalmRow = MetricRow & { unranked: boolean };
export function calmRows(sides: Pick<CompareSide, "measuredBy">[], rows: MetricRow[]): CalmRow[] {
	const mixed = mixedWays(sides);
	return rows.map((r) => {
		const means = r.cells.map((c) => c.stats?.mean).filter((x): x is number => x != null);
		const allTiny = means.length >= 2 && isTiny(Math.min(...means), Math.max(...means));
		const unranked = !isRanked(r.metric) || mixed || allTiny;
		const base = r.cells.find((c) => c.delta == null && c.stats)?.stats?.mean;
		const cells = r.cells.map((c) => {
			let x = c;
			if (unranked && x.best) x = { ...x, best: false };
			if (x.delta != null && x.stats && base != null && isTiny(x.stats.mean, base)) x = { ...x, delta: 0, deltaPct: 0 };
			return x;
		});
		return unranked ? { ...r, best: null, cells, unranked } : { ...r, cells, unranked };
	});
}

// ── simulator against a real GPU ─────────────────────────────────────────

export interface SimRealRow { metric: string; label: string; sim: string; real: string; deviationPct: number | null; deviation: string }
export interface SimReal { simulated: CompareSide; real: CompareSide; sameDesign: boolean | null; rows: SimRealRow[] }

const nowords = (s: CompareSide, m: string): SideStats | null => {
	const v = s.values[m];
	if (v && v.length) return { n: v.length, mean: v.reduce((a, x) => a + x, 0) / v.length, sd: 0, min: Math.min(...v), max: Math.max(...v), latest: v[v.length - 1] };
	return s.stats?.[m] ?? null;
};

/** "+74%", "−44%", "0%": how far the simulator is from the real number, in the real number's terms. */
export function deviationWords(sim: number, real: number): { pct: number | null; text: string } {
	if (isTiny(sim, real)) return { pct: 0, text: "0%" };
	if (real === 0) return { pct: null, text: "—" };
	const pct = ((sim - real) / Math.abs(real)) * 100;
	const r = Math.round(pct);
	return { pct, text: `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}%` };
}

const designOf = (s: CompareSide): Array<[string, string]> => s.settings.filter(([k]) => k.startsWith("Changes:") || k.startsWith("Input:")).sort(([a], [b]) => a.localeCompare(b));

/** One simulated and one measured side → the deviation table. The first simulated and the first measured side
 *  are taken; `sameDesign` says whether what each changes (or was asked) matches, null when neither says. */
export function simVsReal(sides: CompareSide[], metrics: readonly string[], order: readonly string[] = []): SimReal | null {
	const simulated = sides.find((s) => s.measuredBy === "sim");
	const real = sides.find((s) => s.measuredBy === "gpu");
	if (!simulated || !real) return null;
	const a = designOf(simulated), b = designOf(real);
	const sameDesign = !a.length && !b.length ? null : JSON.stringify(a) === JSON.stringify(b);
	const names = [...new Set([...order, ...metrics])];
	const rows: SimRealRow[] = [];
	for (const m of names) {
		if (!isRanked(m) || m === "cost_usd") continue;
		const x = nowords(simulated, m), y = nowords(real, m);
		if (!x || !y) continue;
		const d = deviationWords(x.mean, y.mean);
		rows.push({ metric: m, label: mLabel(m), sim: mVal(m, x.mean), real: mVal(m, y.mean), deviationPct: d.pct, deviation: d.text });
	}
	return { simulated, real, sameDesign, rows };
}

// ── leaving the page: copy and download ──────────────────────────────────

const csvCell = (s: string): string => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const mdCell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

function tableOf(sides: CompareSide[], rows: MetricRow[], base: number): string[][] {
	const order = [base, ...sides.map((_, i) => i).filter((i) => i !== base)];
	const head = ["Metric", "Better", ...order.map((i) => `${sides[i].letter}${i === base ? " (baseline)" : ""}: ${sides[i].name}`)];
	const body = rows.map((r) => [
		r.label, r.better === "higher" ? "higher" : "lower",
		...order.map((i) => {
			const c = r.cells[i];
			if (!c.stats) return "—";
			const d = c.delta != null ? deltaWords(r.metric, c) : "";
			return `${meanWords(r.metric, c.stats)}${d ? ` · ${d}` : ""}${c.best ? " · best" : ""}`;
		}),
	]);
	return [head, ...body];
}

/** The comparison as CSV (numbers with their units, one row a metric). */
export function compareCsv(sides: CompareSide[], rows: MetricRow[], base: number): string {
	return tableOf(sides, rows, base).map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** The comparison as a Markdown table, with a title line the reader can paste into a report. */
export function compareMarkdown(sides: CompareSide[], rows: MetricRow[], base: number, title = "Comparison", simReal: SimReal | null = null): string {
	const t = tableOf(sides, rows, base);
	const line = (r: string[]) => `| ${r.map(mdCell).join(" | ")} |`;
	const out = [`# ${title}`, "", line(t[0]), `| ${t[0].map(() => "---").join(" | ")} |`, ...t.slice(1).map(line)];
	if (simReal) {
		out.push("", `## Simulator vs real GPU${simReal.sameDesign === false ? " (the designs differ)" : ""}`, "",
			"| Metric | Simulated | Real | Deviation |", "| --- | --- | --- | --- |",
			...simReal.rows.map((r) => `| ${mdCell(r.label)} | ${mdCell(r.sim)} | ${mdCell(r.real)} | ${r.deviation} |`));
	}
	return out.join("\n") + "\n";
}

/** A file name for the export: "compare-3-versions-2026-12-16.csv". */
export function exportName(kind: string, n: number, ext: "csv" | "md", day = new Date()): string {
	const d = day.toISOString().slice(0, 10);
	return `compare-${n}-${kind.replace(/\s+/g, "-")}-${d}.${ext}`;
}

export type { MeasuredBy };
