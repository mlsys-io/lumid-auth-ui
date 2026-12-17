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

/** Warm an experiment before it is opened (the pointer rests on its node): its rows are read and kept, and the app's
 *  queue, which its answer table asks for on mount, is read and held a few seconds. Nothing is drawn by this. */
export function warmExperiment(app: string, id: string): void {
	readRows(app, id).catch(() => {});
	void queueSoon(app);
}

const queueKept = new Map<string, { at: number; p: ReturnType<typeof me.appQueue> }>();
/** The app's queue, the last read if it is under `maxAgeMs` old (default 6 s), else a fresh one. A refetch after a
 *  studio event passes 0: a run just pressed must show at once. */
export function queueSoon(app: string, maxAgeMs = 6000): ReturnType<typeof me.appQueue> {
	const hit = queueKept.get(app);
	if (hit && Date.now() - hit.at < maxAgeMs) return hit.p;
	const p = me.appQueue(app);
	queueKept.set(app, { at: Date.now(), p });
	p.catch(() => { if (queueKept.get(app)?.p === p) queueKept.delete(app); });
	return p;
}
