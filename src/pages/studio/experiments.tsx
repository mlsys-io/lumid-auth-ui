// /studio/experiments — cross-app experiments (Workstream F).
//
// Experiments are inherently cross-app ("which hypotheses are winning
// anywhere?"), so they get a top-level destination; the per-app native
// tab (app-experiments) stays as the drill-in. Cards reuse the same
// ExperimentCard the per-app panel renders, plus an app chip + chat
// affordance with structured grounding.

import { useEffect, useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import { me, type MeExperiment } from "@/api/me";
import IndexList, { type IndexRow } from "@/components/studio/IndexList";
import { askExperiment } from "@/lib/grounded-asks";
import { appTitle } from "@/components/workflow/AppCard";
import { type ToneKey } from "@/lib/tones";
import { cn } from "@/lib/utils";
import { plural } from "@/lib/activity";
import { EmptyStudies } from "@/components/illustrations/scenes";
import { experimentLabel } from "@/lib/research-map";
import { studyVerdict } from "@/lib/study-verdict";
import { experimentHref } from "@/lib/selection-url";

type Row = MeExperiment & { app: string };

export default function StudioExperiments() {
	const [rows, setRows] = useState<Row[] | null>(null);
	const [filter, setFilter] = useState<"all" | "decided" | "running">("all");

	useEffect(() => {
		me.experimentsAll().then((r) => setRows((r.experiments || []) as Row[])).catch(() => setRows([]));
	}, []);

	const filtered = useMemo(() => {
		if (!rows) return [];
		if (filter === "decided") return rows.filter((r) => r.criteria_met);
		if (filter === "running") return rows.filter((r) => !r.criteria_met && r.n_results > 0);
		return rows;
	}, [rows, filter]);

	// One row per experiment, grouped by app — clicking opens it on its app's research map; "ask" (on hover)
	// still opens the grounded chat.
	//
	// Forks inherit the parent app's experiments[], so the same experiment id
	// (e.g. "ai_minds") recurs across every fork you've installed — producing
	// rows that read identically apart from the faint app section header.
	// Disambiguate: when an id appears under more than one app, show the app
	// inline in the title ("ai_minds · my-fork") so forks read distinctly.
	const idCounts = new Map<string, number>();
	for (const e of filtered) idCounts.set(e.id, (idCounts.get(e.id) ?? 0) + 1);
	const indexRows: IndexRow[] = filtered.map((e) => {
		// A decided experiment leads with its name and says the verdict in
		// words (studyVerdict) — the raw server verdict ("llm_0_6b_c12 by +0.3pp
		// estimated_energy_j_per_tok vs …") pushed the name off the row and named
		// winners by zero (2026-11-28 sweep, #5).
		const verdict = studyVerdict(e);
		const tone: ToneKey = verdict ? verdict.tone : e.n_results > 0 ? "running" : "idle";
		const statusLabel = verdict ? verdict.status : e.n_results > 0 ? plural(e.n_results, "result") : "pending";
		const ambiguous = (idCounts.get(e.id) ?? 0) > 1;
		const name = experimentLabel(e);
		return {
			id: `${e.app}:${e.id}`,
			title: ambiguous ? `${name} · ${appTitle(e.app)}` : name,
			icon: FlaskConical,
			tone, statusLabel,
			meta: verdict ? verdict.text : e.hypothesis,
			metaLines: verdict ? 2 : 1,
			section: appTitle(e.app),
			ask: askExperiment(e.app, `${e.app}:${e.id}`, e.id),
			// A row opens the experiment on its app's research map (its panel). It used to fire a chat ask, which
			// has no chat on this page, so it parked the ask and landed on the Studio home (2026-12-20 pass, #5).
			navTo: experimentHref(e.app, e.id),
		} as IndexRow;
	});

	const toolbar = (
		<div className="flex items-center gap-1">
			{(["all", "decided", "running"] as const).map((f) => (
				<button
					key={f}
					onClick={() => setFilter(f)}
					className={cn(
						"px-2.5 py-1 text-micro rounded-full border transition-colors",
						filter === f
							? "border-ink-300 bg-muted text-foreground"
							: "border-border bg-card text-muted-foreground hover:bg-muted",
					)}
				>
					{f}
				</button>
			))}
		</div>
	);

	return (
		<IndexList
			showTitle={false}
			title="Experiments"
			rows={indexRows}
			search={indexRows.length > 6}
			searchPlaceholder="Search experiments…"
			toolbar={toolbar}
			loading={rows === null}
			emptyArt={<EmptyStudies />}
			emptyTitle="No experiments yet"
			empty="Apps declare experiments (a question, the versions that answer it, one metric); results accumulate as workflows run. Ask what experiments could help your agents."
		/>
	);
}
