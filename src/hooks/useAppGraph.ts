// useAppGraph — what the research graph is made of, for one app:
//   the spec (structure: workflows, variants, nodes, feedback — lib/app-spec)
//   and the workflow rows (status: latest run, running, run strip).
//
// Edits are spec edits (text → text in lib/app-spec), saved with the sha they
// were made against: a 409 means someone else changed the spec — reload and
// reapply. Saves wait until the scheduler has applied the write
// (me.updateAppConfig → ownerWriteApplied), so the graph re-reads real state.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deletingIn, WORKFLOW_DELETING_EVENT } from "@/lib/delete-workflow";
import { me, type MeWorkflowRow } from "@/api/me";
import { readAppSpec, type AppSpec } from "@/lib/app-spec";
import { countsFailing } from "@/lib/last-result";
import { rememberLabels } from "@/lib/app-labels";
import { loopOfRow } from "@/hooks/useWorkflowColors";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";
import { APP_CHANGED_EVENT, type AppChanged } from "@/lib/app-refresh";
import { rowSinceInstall } from "@/lib/this-install";
import { installedAtOf } from "@/hooks/useInstalledAt";

export interface AppGraph {
	text: string;
	sha?: string;
	spec: AppSpec;
	rows: Map<string, MeWorkflowRow>;
	/** Owner can edit (false: operator-shared copy, or not loaded). */
	editable: boolean;
}

const cache = new Map<string, AppGraph>();
// An app installed again (or copied) is not the graph kept for it: drop it, so the page never draws the old install
// while the new one is read (2026-12-20: 7 old workflows and the old name for about a minute).
if (typeof window !== "undefined") {
	window.addEventListener(APP_CHANGED_EVENT, (e) => { const app = (e as CustomEvent<AppChanged>).detail?.app; if (app) cache.delete(app); });
}

/** The workflow rows are the same read twice (JSON equal): a refetch that found nothing new. */
function sameRows(a: Map<string, MeWorkflowRow>, b: Map<string, MeWorkflowRow>): boolean {
	if (a.size !== b.size) return false;
	for (const [k, v] of b) { const w = a.get(k); if (!w || (w !== v && JSON.stringify(w) !== JSON.stringify(v))) return false; }
	return true;
}

export function useAppGraph(app: string) {
	const [graph, setGraph] = useState<AppGraph | null>(() => cache.get(app) ?? null);
	const [error, setError] = useState<string | null>(null);
	const live = useRef(true);
	// Set on every mount: StrictMode mounts, unmounts and remounts, and a
	// cleanup-only flag would stay false and drop every result.
	useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
	// The app on screen NOW. Moving between apps keeps this page mounted, so a
	// slow answer for the app just left would land here and draw that app's
	// graph under this one's name (2026-12-04: TestApp0111 "flips to MBB
	// interview"). An answer for another app is cached, never shown.
	const onScreen = useRef(app);
	onScreen.current = app;

	const load = useCallback(async () => {
		const [cfg, wf, inst] = await Promise.allSettled([me.appConfig(app), me.listWorkflows("scheduled"), installedAtOf(app)]);
		// A last run from before this install (a deleted copy's) is not this workflow's last run (lib/this-install).
		const installed = inst.status === "fulfilled" ? inst.value : null;
		const prev = cache.get(app);
		const text = cfg.status === "fulfilled" ? cfg.value.yaml ?? "" : prev?.text ?? "";
		const sha = cfg.status === "fulfilled" ? cfg.value.sha : prev?.sha;
		const spec = prev && prev.text === text ? prev.spec : readAppSpec(text);
		const counting = new Set(spec.workflows.filter(countsFailing).map((w) => w.id));
		const rows = new Map<string, MeWorkflowRow>();
		if (wf.status === "fulfilled") {
			for (const r of wf.value.workflows || []) if ((r.app || "") === app) {
				const row = rowSinceInstall(r, installed), id = loopOfRow(r);
				rows.set(id, row.last_result ? { ...row, counts_failing: counting.has(id) } : row);
			}
		} else if (prev) {
			for (const [k, v] of prev.rows) rows.set(k, v);
		}
		// The same text is the same spec: re-reading it (a 480 KB spec is ~200 ms of YAML) and handing every memo a new
		// spec object on each runs / workflows refetch made every node click recompute the ranking of every experiment
		// (2026-12-17, My Serving Lab). Nothing changed at all: the same graph, so nothing downstream re-renders.
		const editable = cfg.status === "fulfilled";
		if (prev && prev.text === text && prev.sha === sha && prev.editable === editable && sameRows(prev.rows, rows)) {
			if (live.current && onScreen.current === app) { setGraph(prev); setError(cfg.status === "rejected" ? "Couldn't read this app's spec" : null); }
			return prev;
		}
		const g: AppGraph = { text, sha, spec, rows, editable };
		cache.set(app, g);
		if (cfg.status === "fulfilled") rememberLabels(app, g.spec.labels);
		if (live.current && onScreen.current === app) {
			setGraph(g);
			setError(cfg.status === "rejected" ? "Couldn't read this app's spec" : null);
		}
		return g;
	}, [app]);

	useEffect(() => { setGraph(cache.get(app) ?? null); void load(); }, [app, load]);
	useStudioRefetch(["workflows", "loops", "apps", "runs"], () => { void load(); });

	/**
	 * Save an edit made by `edit(text)` (a lib/app-spec function), with any
	 * definition files. Re-reads first so the edit applies to the newest spec;
	 * on 409 it re-reads and tries once more.
	 */
	const save = useCallback(async (edit: (text: string) => string, files?: Array<{ path: string; content: string }>) => {
		for (let attempt = 0; attempt < 2; attempt++) {
			const cur = await load();
			const next = edit(cur.text);
			try {
				await me.updateAppConfig(app, next, cur.sha, files);
				window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["workflows", "loops"] } }));
				return await load();
			} catch (e) {
				const status = (e as { status?: number }).status;
				if (status === 409 && attempt === 0) continue;
				throw e;
			}
		}
		throw new Error("The spec kept changing while saving — try again");
	}, [app, load]);

	// A workflow whose delete is on its way is already gone from the graph
	// (lib/delete-workflow): the spec still lists it until the scheduler applies it.
	const [hidden, setHidden] = useState<string[]>(() => deletingIn(app));
	useEffect(() => {
		setHidden(deletingIn(app));
		const on = (e: Event) => { if ((e as CustomEvent<{ app?: string }>).detail?.app === app) setHidden(deletingIn(app)); };
		window.addEventListener(WORKFLOW_DELETING_EVENT, on);
		return () => window.removeEventListener(WORKFLOW_DELETING_EVENT, on);
	}, [app]);
	const shown = useMemo(() => (graph && hidden.length
		? { ...graph, spec: { ...graph.spec, workflows: graph.spec.workflows.filter((w) => !hidden.includes(w.id)) } }
		: graph), [graph, hidden]);
	return { graph: shown, error, reload: load, save };
}
