// useExperimentDetail — one read of an experiment's detail (/me/apps/:app/experiments/:id), kept per app and id, and
// the experiments list said as that detail says it (`useServedExperiments`).
//
// Why (2026-12-20 onboarding pass, item 4): the LIST counts results from the state evaluate() last wrote; the DETAIL
// carries that state plus a curve identity rebuilds from the runs when the ledger can't be read. For evolve_case the
// list counted 0 while the curve held 3 + 3 runs, so the experiment panel (which read the detail) said "Strict
// structure is ahead, 85.4 vs 77.07", the map node "None of its versions has run yet" and Marketplace › Experiments
// "pending". Every surface now reads the experiment through `servedExperiment(list row, detail)` (lib/experiment-verdict),
// and only the rows that count nothing are read twice (`needsDetailRead`).

import { useEffect, useMemo, useState } from "react";
import { me, type MeExperiment, type MeExperimentDetail } from "@/api/me";
import { needsDetailRead, servedExperiment, triedFromDetail, type ExperimentDetailRead } from "@/lib/experiment-verdict";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";
import { installedAtNow, useInstalledAt } from "@/hooks/useInstalledAt";
import { seriesSinceInstall } from "@/lib/this-install";

export type SeriesData = { series: MeExperimentDetail["series"]; runningMean: boolean; tried: string[]; state: Record<string, unknown> | null;
	/** The versions the ledger rows name (this install's own ledger), apart from the curve's. */
	triedByRows?: string[] };

/** The detail as this install has it: identity rebuilds the curve from the run store when the ledger is empty, and that
 *  store keeps a deleted copy's runs under the same app name (2026-12-21 pass: "Strict structure is ahead, 85.4 vs
 *  77.07" on a re-take came from yesterday's copy, while the plot and the list said none had run). Only points since
 *  the install count; the same object when nothing is left out. */
export function sinceInstall(v: SeriesData | null, installed: number | null): SeriesData | null {
	if (!v || installed == null) return v;
	const series = seriesSinceInstall(v.series, installed);
	if (series.every((s, i) => s.points.length === v.series[i].points.length)) return v;
	const tried = new Set(v.triedByRows ?? []);
	for (const s of series) if (!(s as { arm_inferred?: boolean }).arm_inferred && s.points.length && s.variant_id) tried.add(s.variant_id);
	return { ...v, series: series.filter((s) => s.points.length), tried: [...tried] };
}

const cache = new Map<string, { v: SeriesData; at: number }>();
const inFlight = new Map<string, Promise<SeriesData | null>>();
const subs = new Set<() => void>();
let version = 0;
const bump = () => { version++; subs.forEach((f) => f()); };
/** A kept read is used as is for this long; a studio:data event (a run, a save) reads again at once. */
const FRESH_MS = 60_000;

const key = (app: string, id: string) => `${app}:${id}`;
export const keptDetail = (app: string, id: string): SeriesData | null => cache.get(key(app, id))?.v ?? null;

export function asSeriesData(d: MeExperimentDetail): SeriesData {
	return {
		series: d.series || [],
		runningMean: (d as { series_kind?: string }).series_kind === "running_mean",
		// A version with a point on its own curve ran too (the curve is rebuilt from the run store when the ledger can't
		// be read, and then `results` is empty).
		tried: triedFromDetail(d),
		triedByRows: [...new Set((d.results || []).map((r) => r?.variant_id).filter((x): x is string => !!x).map(String))],
		state: d.state && typeof d.state === "object" ? d.state : null,
	};
}

/** Read (or re-read with `fresh`) one experiment's detail; concurrent callers share one request. */
export function readExperimentDetail(app: string, id: string, fresh = false): Promise<SeriesData | null> {
	const k = key(app, id);
	const kept = cache.get(k);
	if (!fresh && kept && Date.now() - kept.at < FRESH_MS) return Promise.resolve(kept.v);
	const running = inFlight.get(k);
	if (running) return running;
	const p = me.experiment(app, id)
		.then((d) => { const v = asSeriesData(d); cache.set(k, { v, at: Date.now() }); bump(); return v; })
		.catch(() => kept?.v ?? null)
		.finally(() => { inFlight.delete(k); });
	inFlight.set(k, p);
	return p;
}

function useDetailVersion(): number {
	const [, set] = useState(0);
	useEffect(() => { const f = () => set(version); subs.add(f); return () => { subs.delete(f); }; }, []);
	return version;
}

/** One experiment's detail, read on mount and kept (the panel). */
export function useExperimentDetail(app: string, id: string): SeriesData | null {
	const v = useDetailVersion();
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let live = true;
		setFailed(false);
		void readExperimentDetail(app, id, true).then((d) => { if (live && !d) setFailed(true); });
		return () => { live = false; };
	}, [app, id]);
	useStudioRefetch(["experiments", "runs"], () => { void readExperimentDetail(app, id, true); });
	const installed = useInstalledAt(app);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	return useMemo(() => sinceInstall(keptDetail(app, id), installed) ?? (failed ? { series: [], runningMean: false, tried: [], state: null } : null), [app, id, v, failed, installed]);
}

/** Each row the way its detail says it, for rows the list counts nothing for (`needsDetailRead`); the rest unchanged
 *  (the same objects, so per-experiment caches downstream hold). Only what is kept: `readDetailsFor` reads. */
export function serveWithDetails(rows: Array<MeExperiment & { app?: string }>, appOf: (e: MeExperiment & { app?: string }) => string): MeExperiment[] {
	return rows.map((e) => {
		if (!needsDetailRead(e)) return e;
		const d = sinceInstall(keptDetail(appOf(e), e.id), installedAtNow(appOf(e)));
		return d ? servedExperiment(e, d as ExperimentDetailRead) : e;
	});
}

/** Read the details `serveWithDetails` needs: four at a time, at most `cap` experiments. */
export async function readDetailsFor(rows: Array<MeExperiment & { app?: string }>, appOf: (e: MeExperiment & { app?: string }) => string, fresh = false, cap = 24): Promise<void> {
	const want = rows.filter(needsDetailRead).slice(0, cap);
	let i = 0;
	const worker = async () => { while (i < want.length) { const e = want[i++]; await readExperimentDetail(appOf(e), e.id, fresh); } };
	await Promise.all([worker(), worker(), worker(), worker()]);
}

/** The app's experiments as their details say them (the map, the List, the panel read the same rows). */
export function useServedExperiments(app: string, exps: MeExperiment[]): MeExperiment[] {
	const v = useDetailVersion();
	const ids = exps.filter(needsDetailRead).map((e) => e.id).join(",");
	useEffect(() => { void readDetailsFor(exps, () => app); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [app, ids]);
	useStudioRefetch(["experiments", "runs"], () => { void readDetailsFor(exps, () => app, true); });
	const installed = useInstalledAt(app);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	return useMemo(() => serveWithDetails(exps, () => app), [exps, app, v, installed]);
}
