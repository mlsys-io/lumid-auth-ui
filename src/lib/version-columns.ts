// version-columns — the List view's extra columns, sort and "meets the limits" filter (round 15, tester feature 3:
// "only Goodput is a column; at least TTFT p99, and show only the versions that meet the limits").
// A version's number is the mean of its ledger rows at its LAST step (a version measured by the simulator and then on a
// GPU shows the GPU's), discarded rows left out. Pure; tested in r15-ux.test.ts.

import type { MeExperimentRow } from "@/api/me";
import type { GoalLimit } from "@/lib/app-spec";
import { holds } from "@/lib/evidence";
import { rowStep, stepOrder } from "@/lib/evolution";
import { humanMetric, isFindingKey } from "@/lib/run-answer";

export type Nums = Record<string, number>;

/** version id → metric → mean at the version's last step. */
export function versionNumbers(rows: readonly MeExperimentRow[] | null | undefined): Map<string, Nums> {
	const by = new Map<string, MeExperimentRow[]>();
	for (const r of rows ?? []) {
		if (r.dims?.discarded === "1" || !r.variant_id) continue;
		by.set(r.variant_id, [...(by.get(r.variant_id) ?? []), r]);
	}
	const out = new Map<string, Nums>();
	for (const [id, rs] of by) {
		const order = stepOrder(rs);
		const last = order.length > 1 ? order[order.length - 1] : null;
		const at = last === null ? rs : rs.filter((r) => rowStep(r) === last);
		const sums = new Map<string, { s: number; n: number }>();
		for (const r of at) for (const [k, v] of Object.entries(r.metrics ?? {})) {
			if (typeof v !== "number" || !Number.isFinite(v)) continue;
			const c = sums.get(k) ?? { s: 0, n: 0 };
			c.s += v; c.n++; sums.set(k, c);
		}
		out.set(id, Object.fromEntries([...sums].map(([k, c]) => [k, c.s / c.n])));
	}
	return out;
}

/** true: every limit holds; false: one is broken; null: a limited metric was not measured (nothing to say). */
export function meetsLimits(nums: Nums | undefined, limits: readonly GoalLimit[]): boolean | null {
	if (!nums || !limits.length) return null;
	let unknown = false;
	for (const l of limits) {
		const x = nums[l.metric];
		if (typeof x !== "number") { unknown = true; continue; }
		if (!holds(x, l)) return false;
	}
	return unknown ? null : true;
}

/** The metrics a column can show: the limited ones first, then the rest by name; only real findings that at least one version has. */
export function columnChoices(all: Iterable<Nums>, limits: readonly GoalLimit[] = []): Array<{ name: string; label: string }> {
	const seen = new Set<string>();
	for (const n of all) for (const k of Object.keys(n)) if (isFindingKey(k)) seen.add(k);
	const lim = limits.map((l) => l.metric).filter((m) => seen.has(m));
	const rest = [...seen].filter((m) => !lim.includes(m)).sort((a, b) => humanMetric(a).label.localeCompare(humanMetric(b).label));
	return uniqueLabels([...new Set([...lim, ...rest])].map((name) => {
		const h = humanMetric(name);
		return { name, label: h.label, unit: h.unit };
	}));
}

/** Two metrics that read the same ("Capacity" for capacity_tok_s and capacity_req_s) are told apart in a picker: by
 *  their unit when that differs, else by the metric's own name. A label that is already unique is left alone, and no
 *  metric or app is named here (round 15, tester: "2 Capacity, 3 Energy in Add a column"). */
export function uniqueLabels(items: ReadonlyArray<{ name: string; label: string; unit?: string }>): Array<{ name: string; label: string }> {
	const count = (key: (i: { name: string; label: string; unit?: string }) => string) => {
		const m = new Map<string, number>();
		for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
		return m;
	};
	const byLabel = count((i) => i.label);
	const withUnit = (i: { label: string; unit?: string }) => (i.unit ? `${i.label} (${i.unit})` : i.label);
	const byUnit = count(withUnit);
	return items.map((i) => {
		if ((byLabel.get(i.label) ?? 0) < 2) return { name: i.name, label: i.label };
		const u = withUnit(i);
		return { name: i.name, label: (byUnit.get(u) ?? 0) < 2 ? u : `${i.label} (${i.name})` };
	});
}

/** A cell: "560.1 ms", or "—" when not measured. */
export function cellWords(metric: string, v: number | undefined | null): string {
	if (typeof v !== "number") return "—";
	const h = humanMetric(metric);
	const t = Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : String(Number(v.toPrecision(3)));
	return h.unit ? `${t} ${h.unit}` : t;
}

/** Reorder runs of consecutive sibling rows (same parent, `sortable`) by a number, keeping the tree: a version never leaves its experiment.
 *  Rows with no number go last in either direction. Stable. */
export function sortSiblings<T>(rows: readonly T[], parentOf: (r: T) => string | undefined, sortable: (r: T) => boolean, num: (r: T) => number | null | undefined, dir: "asc" | "desc"): T[] {
	const out: T[] = [];
	let i = 0;
	while (i < rows.length) {
		if (!sortable(rows[i])) { out.push(rows[i++]); continue; }
		let j = i;
		while (j < rows.length && sortable(rows[j]) && parentOf(rows[j]) === parentOf(rows[i])) j++;
		const group = rows.slice(i, j).map((r, k) => ({ r, k, v: num(r) }));
		group.sort((a, b) => {
			const an = typeof a.v === "number", bn = typeof b.v === "number";
			if (an !== bn) return an ? -1 : 1;
			if (!an) return a.k - b.k;
			return (dir === "asc" ? a.v! - b.v! : b.v! - a.v!) || a.k - b.k;
		});
		out.push(...group.map((g) => g.r));
		i = j;
	}
	return out;
}
