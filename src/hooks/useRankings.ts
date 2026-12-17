import { useEffect, useMemo, useRef, useState } from "react";
import type { MeExperiment } from "@/api/me";
import type { AppSpec } from "@/lib/app-spec";
import { evidenceForExperiment, rankingOf, withRanking, type Ranked } from "@/lib/rankings";
import { keptRows, readRows } from "@/hooks/useExperimentRows";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";

/** The experiments with the evidence's ranking laid over each (lib/rankings): the
 *  map card, the List, the evolution and the panel then name ONE best version
 *  (R15 bug 7). Rows are the panel's shared, kept read; an experiment whose rows
 *  are not read yet shows the server's answer until they land. */
export function useRankedExperiments(app: string, exps: MeExperiment[], spec: AppSpec | null | undefined, specText?: string): MeExperiment[] {
	const [rows, setRows] = useState(0);
	const bump = () => setRows((n) => n + 1);
	// Which experiments to read: those with results (the rest have no ranking to give).
	const ids = useMemo(() => exps.filter((e) => e.n_results > 0 && e.comparable !== false).map((e) => e.id), [exps]);
	const idsKey = ids.join(",");
	const alive = useRef(true);
	useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
	const read = () => {
		let i = 0;
		// Four at a time: a long list must not open a request per experiment at once.
		const worker = async () => {
			while (alive.current && i < ids.length) {
				const id = ids[i++];
				try { await readRows(app, id); } catch { /* the server's answer stays */ }
			}
			if (alive.current) bump();
		};
		void Promise.all([worker(), worker(), worker(), worker()]);
	};
	useEffect(() => { read(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [app, idsKey]);
	useStudioRefetch(["experiments", "runs"], read);
	return useMemo(() => exps.map((e) => {
		const r = keptRows(app, e.id);
		if (!r || !r.length || !spec) return e;
		// The same experiment, rows, spec and text give the same answer, and the SAME object: a new object per recompute
		// threw away every per-experiment cache downstream (versionsOf, experimentSettings), which on Serving Lab's
		// 300- and 550-version experiments cost ~1 s at 4x CPU on each node click (2026-12-17).
		const hit = rankedKept.get(e);
		if (hit && hit.r === r && hit.spec === spec && hit.specText === specText) return hit.out;
		let ranked: Ranked | null = null;
		try { ranked = rankingOf(evidenceForExperiment(e, r, spec, specText)); } catch { ranked = null; }
		const out = withRanking(e, ranked);
		rankedKept.set(e, { r, spec, specText, out });
		return out;
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}), [exps, app, spec, specText, rows]);
}

const rankedKept = new WeakMap<MeExperiment, { r: unknown; spec: AppSpec; specText: string | undefined; out: MeExperiment }>();
