// research-list — what the List view's Status column and its filters say about
// runs in flight and runs that failed (R15 bugs 8 and 13). Pure; tested in
// research-list.test.ts.
//
// Bug 13: "Running" listed everything when nothing ran, because a tone of
// "running" also means "in progress" (an experiment that leads, a version being
// tried). Running now means a run is going or queued RIGHT NOW (the runs feed).
// "Winning" found nothing beside versions marked "leading".
// Bug 8: a version whose run failed read "passed Hardware" in the colour of a
// healthy one (its ledger shows the last step it passed). The runs feed knows
// the run failed: the row says where, in red, and "Failing" finds it.

import type { MeExperiment, MeRunRow } from "@/api/me";
import { plainCause } from "@/lib/activity";
import { bestResult, bestResultValue } from "@/lib/research-dashboard";
import { bestOf, humanId, tiedOf, versionLabel, type Tone } from "@/lib/research-map";
import { fmtMetricValue, humanMetric } from "@/lib/run-answer";

export type ListFilter = "all" | "running" | "failing" | "winning" | "idle";
type RunLite = Pick<MeRunRow, "workflow_slug" | "state"> & Partial<Pick<MeRunRow, "app" | "version" | "reason" | "started_at">>;

const key = (loop: string, version: string) => `${loop}\u0000${version}`;
const loopOf = (slug: string) => (slug.includes(":") ? slug.slice(slug.indexOf(":") + 1) : slug);
const inApp = (r: RunLite, app: string) => r.app === app || r.workflow_slug.startsWith(`${app}:`);

export interface RunFacts {
	/** Workflows with a run going or queued. */
	loops: Set<string>;
	/** loop+version pairs with a run going or queued. */
	versions: Set<string>;
	/** Latest run per loop+version when it failed: its reason. */
	failed: Map<string, string>;
}

/** What the runs feed says about this app: what is running now, what last failed. */
export function runFacts(runs: readonly RunLite[] | null | undefined, app: string): RunFacts {
	const out: RunFacts = { loops: new Set(), versions: new Set(), failed: new Map() };
	const newest = new Map<string, RunLite>();
	for (const r of runs ?? []) {
		if (!inApp(r, app)) continue;
		const loop = loopOf(r.workflow_slug);
		if (r.state === "running" || r.state === "queued") {
			out.loops.add(loop);
			if (r.version) out.versions.add(key(loop, r.version));
			continue;
		}
		if (!r.version) continue;
		const k = key(loop, r.version);
		const cur = newest.get(k);
		if (!cur || (r.started_at ?? 0) >= (cur.started_at ?? 0)) newest.set(k, r);
	}
	for (const [k, r] of newest) if (r.state === "failed" && !out.versions.has(k)) out.failed.set(k, r.reason ?? "");
	return out;
}

/** "failed at Simulate — <why>" from a run's reason ("Stage 5 (simulate) failed: …"), else "failed — <why>".
 *  The why is the run's own words through `plainCause` (never a raw code); with no reason recorded it is "failed". */
export function failedWords(reason: string): string {
	const r = (reason || "").trim();
	const m = /^Stage \d+ \(([^)]+)\) failed:?\s*([\s\S]*)$/i.exec(r);
	const rest = (m ? m[2] : r).trim();
	const why = rest ? plainCause(rest, 80) : "";
	const head = m ? `failed at ${humanId(m[1])}` : "failed";
	return why && why !== "No reason recorded" ? `${head} — ${why}` : head;
}

/** A version's row: its tag and tone, said by what the runs feed knows. */
export function versionListStatus(tag: string, tone: Tone, loop: string, version: string, facts: RunFacts, overWhy?: string): { text: string; tone: Tone; match: ListFilter[] } {
	const k = key(loop, version);
	if (facts.versions.has(k)) return { text: "running now", tone: "running", match: ["running"] };
	const bad = facts.failed.get(k);
	// A run that failed is not "passed <step>": the tag only says how far its results got.
	if (bad !== undefined && !/^(winning|leading|tied)$/.test(tag)) return { text: failedWords(bad), tone: "failing", match: ["failing"] };
	if (tag === "over limit") return { text: overWhy ? `over the limit — ${overWhy}` : "over the limit", tone: "failing", match: ["failing"] };
	return { text: tag, tone, match: tag === "winning" || tag === "leading" ? ["winning"] : tag === "not run yet" ? ["idle"] : ["all"] };
}

/** The experiment's loop and version ids (its own). */
function ownKeys(e: MeExperiment, versionIds: string[]): { loop: string; ids: string[] } {
	return { loop: e.dispatch?.loop || e.loops?.[0] || "", ids: versionIds };
}

/** Which filters an experiment row answers to. */
export function experimentMatches(e: MeExperiment, statusTone: Tone, versionIds: string[], facts: RunFacts): ListFilter[] {
	const { loop, ids } = ownKeys(e, versionIds);
	const out: ListFilter[] = [];
	if (ids.some((v) => facts.versions.has(key(loop, v)))) out.push("running");
	if (statusTone === "failing" || ids.some((v) => facts.failed.has(key(loop, v)))) out.push("failing");
	if (statusTone === "ok" || !!bestOf(e) || tiedOf(e).length > 0) out.push("winning");
	if (!e.n_results) out.push("idle");
	return out.length ? out : ["all"];
}

/** A family row (versions that differ in one setting): any member running or failed, or its state. */
export function familyMatches(tag: string, members: string[], loop: string, facts: RunFacts): ListFilter[] {
	const out: ListFilter[] = [];
	if (members.some((v) => facts.versions.has(key(loop, v)))) out.push("running");
	if (members.some((v) => facts.failed.has(key(loop, v)))) out.push("failing");
	if (tag === "winning" || tag === "leading") out.push("winning");
	if (tag === "not run yet") out.push("idle");
	return out.length ? out : ["all"];
}

/** A workflow row: running only when a run is, failing when its last run failed. */
export function workflowMatches(tone: Tone | "ok", running: boolean, hasRun: boolean): ListFilter[] {
	if (running) return ["running"];
	if (tone === "failing" || tone === "attention") return ["failing"];
	if (!hasRun) return ["idle"];
	return ["all"];
}

/** The List's Best result cell: the leader and its number, or the tie listed, or "none within the limit". */
export function bestCellWords(e: MeExperiment): string | undefined {
	const b = bestResult(e);
	if (b) return `${b.leader}: ${bestResultValue(b)}`;
	const tied = tiedOf(e);
	if (tied.length) {
		const metric = e.metric?.name || e.metric_name || "";
		const mean = e.variants?.[tied[0]]?.mean;
		const num = metric && mean != null && Number.isFinite(mean) ? ` · ${humanMetric(metric).label} ${fmtMetricValue(mean, humanMetric(metric).unit, metric)}` : "";
		return `Tied: ${tied.map((id) => versionLabel(e, id)).join(", ")}${num}`;
	}
	if (e.ranked && !e.ranked.best && e.ranked.over.length) return "None within the limit";
	return undefined;
}
