import { useCallback, useEffect, useState } from "react";
import { me, type MeExperimentRow } from "@/api/me";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";

// One read per experiment, shared and kept (2026-12-09, "the experiment panel
// flickers when selecting the node"): the panel, its answer and its cost each
// read the same rows, and every click on the node started over — the answer
// arrived 350-550 ms after the panel and pushed everything under it down. Kept
// rows show at once on a revisit; a fresh read replaces them when it lands.
const rowsKept = new Map<string, MeExperimentRow[]>();
const rowsReading = new Map<string, Promise<MeExperimentRow[]>>();
/** The rows last read for an experiment this session, if any (drawn at once while a fresh read runs). */
export function keptRows(app: string, id: string): MeExperimentRow[] | undefined {
	return rowsKept.get(`${app}\u0000${id}`);
}

export function readRows(app: string, id: string): Promise<MeExperimentRow[]> {
	const key = `${app}\u0000${id}`;
	const busy = rowsReading.get(key);
	if (busy) return busy;
	const p = me.experiment(app, id)
		.then((d) => { const rows = d.results || []; rowsKept.set(key, rows); return rows; })
		.finally(() => { rowsReading.delete(key); });
	rowsReading.set(key, p);
	return p;
}

export function useExperimentRows(app: string, id: string): MeExperimentRow[] | null {
	const key = `${app}\u0000${id}`;
	const [got, setGot] = useState<{ key: string; rows: MeExperimentRow[] } | null>(() => {
		const kept = rowsKept.get(key);
		return kept ? { key, rows: kept } : null;
	});
	const load = useCallback(() => {
		let live = true;
		readRows(app, id)
			.then((rows) => { if (live) setGot({ key, rows }); })
			.catch(() => { if (live) setGot((g) => (g?.key === key ? g : { key, rows: [] })); });
		return () => { live = false; };
	}, [app, id, key]);
	useEffect(() => load(), [load]);
	const rows = got?.key === key ? got.rows : rowsKept.get(key) ?? null;
	useStudioRefetch(["experiments", "runs"], () => { load(); });
	return rows;
}
