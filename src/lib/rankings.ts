// rankings — ONE rule for "the best version" on every surface (R15 bug 7).
//
// The experiment panel's title followed the evidence (lib/evidence: goal limits
// keep a version out, ties narrow on the next metric and are listed), while the
// map card, the List and How it evolved named the server's `best_variant` — a
// different version each ("RTX 5080 0.5" / "0.7" / "GB10 0.5"). Here the
// evidence's answer is laid over the experiment (`e.ranked`), and every reader
// of `best_variant` goes through bestOf() (lib/research-map). Pure; tested in rankings.test.ts.

import type { MeExperiment, MeExperimentRow } from "@/api/me";
import type { AppSpec } from "@/lib/app-spec";
import { chainStages } from "@/lib/app-spec";
import { evidenceOf, experimentSteps, limitsOf, type Evidence } from "@/lib/evidence";
import { experimentLoop, versionsOf } from "@/lib/research-map";

export type Ranked = NonNullable<MeExperiment["ranked"]>;

/** What an evidence grid says about who is best: one version, or a tie (listed,
 *  no star), or nobody (all over a limit). Over-limit versions are never best. */
export function rankingOf(ev: Evidence | null | undefined): Ranked | null {
	if (!ev) return null;
	const b = ev.best;
	const tied = b && !b.decidedBy && (b.tied?.length ?? 0) > 1 ? [...b.tied!] : [];
	return {
		best: b && !tied.length ? b.version : null,
		tied,
		over: [...ev.over.keys()],
		...(ev.over.size ? { overWhy: Object.fromEntries(ev.over) } : {}),
		...(b?.decidedBy ? { decidedBy: { ...b.decidedBy, arm: b.version } } : {}),
	};
}

/** The evidence of one experiment from its ledger rows, as the panel builds it. */
export function evidenceForExperiment(e: MeExperiment, rows: MeExperimentRow[], spec: AppSpec | null | undefined, specText?: string): Evidence {
	const steps = experimentSteps(spec, e, specText);
	const limits = limitsOf(spec, e);
	const wf = spec?.workflows.find((w) => w.id === experimentLoop(e));
	const quiet = wf ? chainStages(wf.steps).filter((s) => s.module).map((s) => s.use) : [];
	const metric = e.metric?.name || e.metric_name;
	return evidenceOf({
		steps, rows, metric, higherIsBetter: !(e.higher_is_better === false || e.metric?.higher_is_better === false),
		...(quiet.length ? { quietStages: new Set(quiet) } : {}),
		...(limits.length ? { limits } : {}),
		versions: versionsOf(e).map((v) => ({ id: v.id, label: v.label })),
		aggregates: e.comparable === false ? undefined : e.variants ?? undefined,
	});
}

/** The experiment with the evidence's ranking laid over it (same object when nothing changes). */
export function withRanking(e: MeExperiment, ranked: Ranked | null): MeExperiment {
	if (!ranked) return e;
	return { ...e, ranked };
}
