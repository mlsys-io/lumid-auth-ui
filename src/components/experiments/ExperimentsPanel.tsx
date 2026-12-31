// ExperimentsPanel — observability for the xpio Experiments opinion:
// a hypothesis tested by rolling out variants over a dataset/casebook,
// measured by a metric.
//
// Card per experiment (hypothesis, metric, verdict, per-arm aggregates);
// expanding a card loads the detail: per-variant series chart, the
// CASEBOOK view (per-case score history from dims.case_id rows — the
// operator's "observability into the casebooks/metrics, not just run
// logs"), and a per-case drill of per-question latest scores.
// Honest empty states; no synthetic data, ever.

import { useAppWords } from "@/hooks/useAppWords";
import { useTrackedExperiments } from "@/hooks/useTerminals";
import { WORK_TONE } from "@/components/research/WorkStatus";
import type { AppWords } from "@/lib/app-labels";
import ClaudeCodeButton from "@/components/claude-code/ClaudeCodeButton";
import { refForExperiment } from "@/lib/claude-code";
import { comparabilityNote } from "@/lib/research-map";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SpiralOverlay } from "@/components/BrandLoader";
import {
	FlaskConical, ChevronDown, ChevronRight, Loader2, TrendingUp, TrendingDown, AlertTriangle,
} from "lucide-react";
import { me, waitForIntent, MeApiError, type MeExperiment, type MeStudyDefinition, type MeExperimentArm, type MeExperimentDetail, type MeExperimentCase, type MeRunRow } from "@/api/me";
import { askOrStash } from "@/components/chat/askBus";
import { fetchCasebook } from "@/api/casebook";
import { cn } from "@/lib/utils";
import { Link, useSearchParams } from "react-router-dom";
import { runPath, runRowHref, workflowPath } from "@/lib/run-routes";
import { cycleStatus } from "@/lib/runStatus";
import NewExperiment from "./NewExperiment";
import { ink, gold, brick, lagoon, plum, chart } from "@/styles/palette";

// An arm's runs, read from the loop's cycle list: each cycle carries the
// `branch_label` it was dispatched under, which IS the arm id. This is what
// lets an arm row link to the runs that fed it — before, the only path from
// "tape_covered · 3 runs" to those three runs was reading timestamps by eye.
type RunRef = { n: number; latest: string; latestOk?: boolean };
type ArmRuns = { all: RunRef | null; arms: Record<string, RunRef> };
// One cycle-list read per app:loop per 30s, however many cards ask for it.
const armRunsCache = new Map<string, { at: number; p: Promise<ArmRuns> }>();
function loadArmRuns(app: string, loop: string): Promise<ArmRuns> {
	const key = `${app} ${loop}`;
	const hit = armRunsCache.get(key);
	if (hit && Date.now() - hit.at < 30_000) return hit.p;
	const p = me.cyclesList(app, loop, 200).then(({ cycles: all }) => {
		const cycles = (all || []).filter((c) => !c.in_flight); // a run in flight has no result yet
		const out: ArmRuns = { all: null, arms: {} };
		const add = (cur: RunRef | null | undefined, ts: string, ok: boolean): RunRef => {
			if (!cur) return { n: 1, latest: ts, latestOk: ok };
			cur.n += 1;
			if (ts > cur.latest) { cur.latest = ts; cur.latestOk = ok; }
			return cur;
		};
		for (const c of cycles || []) {
			if (!c.ts) continue;
			const ok = cycleStatus(c).status === "succeeded";
			out.all = add(out.all, c.ts, ok);
			if (c.branch_label) out.arms[c.branch_label] = add(out.arms[c.branch_label], c.ts, ok);
		}
		return out;
	});
	armRunsCache.set(key, { at: Date.now(), p });
	p.catch(() => armRunsCache.delete(key));
	return p;
}
function useArmRuns(app: string, loop: string): ArmRuns | null {
	const [m, setM] = useState<ArmRuns | null>(null);
	useEffect(() => {
		if (!loop) { setM({ all: null, arms: {} }); return; }
		let live = true;
		loadArmRuns(app, loop)
			.then((r) => { if (live) setM(r); })
			.catch(() => { if (live) setM({ all: null, arms: {} }); });
		return () => { live = false; };
	}, [app, loop]);
	return m;
}
// The loop an experiment's runs come from: the declared dispatch loop when it
// is attached, else the first attached loop (same rule as ArmsBlock).
function expLoop(e: MeExperiment): string {
	const hinted = e.dispatch?.loop;
	return (hinted && e.loops?.includes(hinted) ? hinted : e.loops?.[0]) || "";
}

/** The runs behind an experiment, always visible on the card (outside the
 *  collapse): the workflow page, one link per arm filtered to it, and the
 *  latest run. */
function ExperimentRunLinks({ app, e }: { app: string; e: MeExperiment }) {
	const L = useAppWords(app);
	const loop = expLoop(e);
	const runs = useArmRuns(app, loop);
	if (!loop) return null;
	const armIds = [...new Set([...(e.arms || []).map((a) => String(a.id)), ...Object.keys(runs?.arms || {})])];
	return (
		<div className="flex items-center gap-x-2.5 gap-y-1 flex-wrap px-4 pb-2.5 -mt-1 text-micro">
			<Link to={workflowPath(app, loop)} className="text-gold-700 hover:underline font-medium" title={`The ${loop} ${L.one("workflow")}'s ${L.many("run")}`}>
				{L.Many("run")} of {loop}{runs?.all ? ` (${runs.all.n})` : ""} →
			</Link>
			{armIds.map((id) => (
				<Link key={id} to={workflowPath(app, loop, { arm: id })} className="font-mono text-ink-600 hover:text-ink-900 hover:underline"
					title={`${L.Many("run")} of ${L.one("experiment")} "${id}"`}>
					{id}{runs?.arms[id] ? ` · ${runs.arms[id].n}` : " · 0"}
				</Link>
			))}
			{runs?.all && (
				<Link to={runPath(app, loop, runs.all.latest)} className={cn("hover:underline", runs.all.latestOk ? "text-ink-600" : "text-brick-600")}
					title={`Open the latest ${L.one("run")} of this ${L.one("workflow")}`}>
					latest {L.one("run")}{runs.all.latestOk ? "" : " (failed)"}
				</Link>
			)}
		</div>
	);
}

const KIND_LABEL: Record<string, string> = {
	regression: "regression",
	explore: "exploration",
	arms: "compares versions",
};

/** The engine's criteria_reason in words: "below min_samples (12/20)" →
 *  "Needs more results: 12 of 20". Anything unrecognised passes through. */
function criteriaReasonInWords(r: string): string {
	const below = r.match(/below min_samples \((\d+)\/(\d+)\)/);
	if (below) return `Needs more results: ${below[1]} of ${below[2]}`;
	if (/^no success_criteria declared/.test(r)) return "No rule for when it is done";
	if (/unevaluable/.test(r)) return "Its done-when rule can't be checked (unknown name)";
	return r;
}

function fmtV(v: number | null | undefined): string {
	if (v == null || Number.isNaN(v)) return "—";
	if (Number.isInteger(v)) return String(v);
	return Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
}

/** "4d" / "3h" / "just now" — how old the SERVED state is.
 *
 * evaluate() runs once per loop RUN, so a quiet experiment serves a number that
 * is arbitrarily old and nothing said so. Measured 2026-09-09: a panel and a
 * chat both quoted a four-day-old figure as current. */
function ageOf(iso: string): string {
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return "";
	const s = (Date.now() - t) / 1000;
	if (s < 120) return "just now";
	if (s < 3600) return `${Math.round(s / 60)}m ago`;
	if (s < 86400) return `${Math.round(s / 3600)}h ago`;
	return `${Math.round(s / 86400)}d ago`;
}

/** One arm's difference from the best arm, with its interval.
 *
 * Greyed when the interval crosses zero — that arm is NOT separable from the
 * winner, and the doc had to say so in prose because the card could not. The
 * tooltip carries what the number is made of: paired or not, how many units,
 * and how many pairs it would take to resolve a difference this size (usually
 * the number that argues against running more).
 */
function DeltaVsBest({ e, vid }: { e: MeExperiment; vid: string }) {
	const best = e.best_variant;
	if (!best || !e.pairwise?.length) return <td className="px-2 py-1.5 text-right text-ink-600">—</td>;
	if (vid === best) return <td className="px-2 py-1.5 text-right text-ink-600">—</td>;
	const direct = e.pairwise.find((p) => p.a === vid && p.b === best);
	const flip = e.pairwise.find((p) => p.a === best && p.b === vid);
	const p = direct ?? flip;
	if (!p) return <td className="px-2 py-1.5 text-right text-ink-600">—</td>;
	const sign = direct ? 1 : -1;
	const d = p.delta * sign;
	const ci = p.ci95 ? ([p.ci95[0] * sign, p.ci95[1] * sign].sort((x, y) => x - y) as [number, number]) : null;
	const tip = [
		ci ? `95% CI [${ci[0].toFixed(3)}, ${ci[1].toFixed(3)}]` : null,
		p.paired ? `paired over ${p.n_pairs} shared units` : "unpaired" + (p.pairs_available ? ` (${p.pairs_available} shared units, but the unpaired estimate is tighter)` : ""),
		p.separated ? null : "can't tell apart yet from the best version",
		p.n_for_80pct_power && !p.separated ? `~${p.n_for_80pct_power} pairs would be needed to resolve a difference this size` : null,
	].filter(Boolean).join(" · ");
	return (
		<td className={cn("px-2 py-1.5 text-right tabular-nums", p.separated ? "text-ink-700" : "text-ink-600")} title={tip}>
			{d >= 0 ? "+" : ""}{fmtV(d)}
			{!p.separated && <span className="ml-1 text-nano">ns</span>}
		</td>
	);
}

/** What the dispatched run actually DID.
 *
 * The surface used to stop at "queued ✓": dispatch was the last thing it ever
 * reported, so a run that failed looked identical to one that succeeded. A user
 * whose four runs all died reported it as "跑不起来" — won't run. They ran. Each
 * recorded ok=0 with an exact error, in this service's own store, and no
 * surface read it.
 *
 * Polls the run ledger for a run of this workflow started after we dispatched,
 * and reports its state — including WHY, when it failed. Stops as soon as the
 * run is terminal, and gives up quietly after ~12 minutes rather than polling
 * forever: a cycle that has not started by then is a scheduler question, not
 * something this badge can answer.
 */
function ArmRunStatus(
	{ app, loop, sentAt, inChat }: { app: string; loop?: string; sentAt?: number; inChat?: boolean },
) {
	// "ran ✓" / "failed" are links to THE run they report on.
	const [row, setRow] = useState<MeRunRow | null>(null);
	const [gaveUp, setGaveUp] = useState(false);

	useEffect(() => {
		if (inChat || !loop || !sentAt) return;
		let live = true;
		let tries = 0;
		const tick = () => {
			if (!live) return;
			tries += 1;
			if (tries > 36) { setGaveUp(true); return; }   // ~12 min at 20s
			me.listRuns({ workflow: `${app}:${loop}`, limit: 5 })
				.then((r) => {
					if (!live) return;
					// The run we caused: this workflow, started at or after the
					// dispatch. A few seconds of slack for clock skew between
					// this browser and the runtime that stamps the cycle.
					const mine = (r.runs || [])
						.filter((x) => (x.started_at || 0) >= sentAt - 10)
						.sort((a, b) => (b.started_at || 0) - (a.started_at || 0))[0];
					if (mine) setRow(mine);
					if (!mine || mine.state === "running") window.setTimeout(tick, 20_000);
				})
				.catch(() => { if (live) window.setTimeout(tick, 20_000); });
		};
		const t = window.setTimeout(tick, 4_000);
		return () => { live = false; window.clearTimeout(t); };
	}, [app, loop, sentAt, inChat]);

	if (inChat) return <span className="text-micro text-gold-700 whitespace-nowrap">in the chat →</span>;
	if (!row) {
		return (
			<span className="text-micro text-ink-600 whitespace-nowrap"
				title={gaveUp
					? "Dispatched, but no run has appeared. The runner may be busy or the loop may not be picked up."
					: "Dispatched. Waiting for the runner to start the cycle."}>
				{gaveUp ? "queued — not started yet" : "queued…"}
			</span>
		);
	}
	if (row.state === "running") {
		return <span className="text-micro text-plum-600 whitespace-nowrap">running…</span>;
	}
	if (row.state === "succeeded") {
		return <Link to={runRowHref(row.run_id)} className="text-micro text-gold-700 whitespace-nowrap hover:underline" title="Open this run">ran ✓</Link>;
	}
	// THE PART THAT WAS MISSING. `reason` carries the cycle's own error.
	return (
		<Link to={runRowHref(row.run_id)} className="text-micro text-brick-600 whitespace-nowrap max-w-[220px] truncate hover:underline"
			title={row.reason || "The run failed; the cycle recorded no reason."}>
			failed{row.reason ? ` — ${row.reason}` : ""}
		</Link>
	);
}

/** The lifecycle controls, as one menu.
 *
 * conclude / checkpoint / fork / revert existed only in chat: the card could
 * READ `status: concluded|archived` and nothing could write it, so an
 * experiment that was finished stayed "collecting" forever — while the cycle
 * hook emitted an offer saying "Consider promoting the winning variant or
 * concluding the experiment", naming an action no button could reach.
 *
 * One overflow, not a row of buttons: these are rare, deliberate acts and a
 * card is not a toolbar.
 */
function ControlMenu({ app, e, onDone }: { app: string; e: MeExperiment; onDone: () => void }) {
	const L = useAppWords(app);
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState("");
	const [err, setErr] = useState("");
	// Close on Escape or a click outside. Without these the menu stayed open
	// until its own button was clicked again (found 2026-09-25).
	const wrapRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const onDown = (ev: MouseEvent) => {
			if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) setOpen(false);
		};
		const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setOpen(false); };
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	const run = useCallback(async (op: Parameters<typeof me.experimentControl>[2]["op"], extra?: Record<string, string>) => {
		setErr(""); setBusy(op);
		try {
			// A checkpoint FENCES every row measured so far out of the
			// comparison — rows stay on disk, they stop counting. Asking for the
			// reason here is not politeness: the two apps doing this by hand had
			// to write paragraphs of YAML comments to make it readable later.
			if (op === "checkpoint") {
				const reason = window.prompt(
					"Why? A checkpoint stops everything measured so far from counting toward the " +
					"comparison (the rows stay). The reason is recorded beside them.");
				if (!reason?.trim()) { setBusy(""); return; }
				extra = { ...extra, reason: reason.trim() };
			}
			// Conclude / archive / revert act on the first click, and none is
			// trivially undone from here — ask once, like checkpoint and fork do.
			const confirmText: Record<string, string> = {
				conclude: `Conclude "${e.id}" and record its verdict now?`,
				archive: `Archive "${e.id}"? It stops collecting and leaves the list.`,
				revert: `Revert "${e.id}" to its definition before the last change?`,
			};
			if (confirmText[op] && !window.confirm(confirmText[op])) { setBusy(""); return; }
			if (op === "fork") {
				const id = window.prompt(`New ${L.one("experiment")} id — the original is left untouched.`);
				if (!id?.trim()) { setBusy(""); return; }
				extra = { ...extra, new_id: id.trim() };
			}
			const r = await me.experimentControl(app, e.id, { op, ...extra });
			if (r.intent_id) await waitForIntent(r.intent_id, { timeoutMs: 60_000 });
			setOpen(false); onDone();
		} catch (ex) {
			setErr(ex instanceof MeApiError ? ex.message : String(ex));
		} finally { setBusy(""); }
	}, [app, e.id, onDone]);

	const terminal = e.status === "concluded" || e.status === "archived";
	const items: Array<[string, string, () => void]> = terminal
		? [["Reopen", "back to collecting", () => run("reopen")]]
		: [
			["Conclude", "done — record the verdict", () => run("conclude")],
			["Archive", "done and out of the way", () => run("archive")],
			["Checkpoint…", "fence the rows so far; they stay on disk", () => run("checkpoint")],
			["Fork…", `same metric and scope, new ${L.many("experiment")}, original untouched`, () => run("fork")],
		];
	items.push(["Revert", "restore the definition before the last change", () => run("revert")]);

	return (
		<div className="relative" ref={wrapRef}>
			{/* LABELLED, not a bare glyph. Fork/conclude/checkpoint/revert all
			    live behind this control, and it rendered as an unadorned "⋯" —
			    so a user looking for a way to fork an experiment reported that
			    no such button existed, tried three times, and gave up
			    (2026-09-15). The actions were there; nothing said so. */}
			<button type="button" aria-label={`${L.one("experiment")} controls`}
				title={`Conclude, archive, checkpoint, fork or revert this ${L.one("experiment")}`}
				onClick={(ev) => { ev.stopPropagation(); setOpen((o) => !o); }}
				className="px-1.5 py-0.5 rounded text-micro text-ink-600 hover:bg-ink-100 hover:text-ink-700 leading-none whitespace-nowrap">
				Actions <span aria-hidden="true">⌄</span>
			</button>
			{open && (
				<div className="absolute right-0 z-20 mt-1 w-64 rounded-lg border border-ink-200 bg-card shadow-lg py-1"
					onClick={(ev) => ev.stopPropagation()}>
					{items.map(([label, hint, fn]) => (
						<button key={label} type="button" disabled={!!busy} onClick={fn}
							className="w-full text-left px-3 py-1.5 hover:bg-ink-50 disabled:opacity-50">
							<div className="text-caption text-ink-800">{busy === label.toLowerCase().replace("…", "") ? "working…" : label}</div>
							<div className="text-micro text-ink-600">{hint}</div>
						</button>
					))}
					{err && <div className="px-3 py-1.5 text-micro text-brick-600">{err}</div>}
				</div>
			)}
		</div>
	);
}

function VerdictChip({ e }: { e: MeExperiment }) {
	if (e.status === "concluded" || e.status === "archived")
		return <span className="px-2 py-0.5 rounded-full text-micro border bg-ink-50 text-ink-700 border-ink-200">{e.status}</span>;
	if (e.criteria_met)
		return <span className="px-2 py-0.5 rounded-full text-micro border bg-gold-50 text-gold-700 border-gold-200 font-medium">criteria met</span>;
	// "running" on an experiment with zero results claimed activity where
	// there was none — an active declaration with no rows is collecting,
	// not running.
	// A metric that matches nothing is not "no results yet" — that phrasing
	// reads as patience being the fix, and it is not.
	//
	// And a zero with a reason is not always a MISMATCH: when the loop ran,
	// succeeded, and recorded no row at all (backend `unrecorded`), the
	// declared name is right and patience is still not the fix. Both are
	// amber and both carry the reason on hover; only the label differs, so
	// the badge never claims a diagnosis the server did not make.
	if (!e.n_results && e.work_status)
		return <span className={cn("px-2 py-0.5 rounded-full text-micro border border-ink-200 bg-ink-50 font-medium", WORK_TONE[e.work_status.tone])}>{e.work_status.text}</span>;
	if (!e.n_results && e.n_zero_reason)
		return <span className="px-2 py-0.5 rounded-full text-micro border bg-ember-50 text-ember-800 border-ember-200 font-medium" title={e.n_zero_reason}>{e.unrecorded ? "measures it, records nothing" : "metric mismatch"}</span>;
	if (!e.n_results)
		return <span className="px-2 py-0.5 rounded-full text-micro border bg-ink-50 text-ink-700 border-ink-200">no results yet</span>;
	return <span className="px-2 py-0.5 rounded-full text-micro border bg-plum-50 text-plum-700 border-plum-200">collecting</span>;
}

function DeltaChip({ e }: { e: MeExperiment }) {
	if (e.delta_pp == null || !e.best_variant) return null;
	const up = e.delta_pp >= 0;
	return (
		<span className={cn(
			"inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-micro border font-medium",
			up ? "bg-gold-50 text-gold-700 border-gold-200" : "bg-brick-50 text-brick-700 border-brick-200",
		)}>
			{up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
			best vs baseline {e.delta_pp >= 0 ? "+" : ""}{e.delta_pp.toFixed(1)}pp
		</span>
	);
}

// Minimal inline sparkline (no deps): polyline over the points.
function Spark({ points, className }: { points: Array<{ ts: string; v: number }>; className?: string }) {
	if (!points || points.length < 2) return null;
	const vs = points.map((p) => p.v);
	const min = Math.min(...vs), max = Math.max(...vs);
	const span = max - min || 1;
	const W = 72, H = 18;
	const pts = points.map((p, i) =>
		`${(i / (points.length - 1)) * W},${H - ((p.v - min) / span) * (H - 2) - 1}`,
	).join(" ");
	return (
		<svg width={W} height={H} className={cn("flex-shrink-0", className)}>
			<polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-gold-500" />
		</svg>
	);
}

// Multi-variant line chart over result timestamps.
// Lumen categorical series (the old list repeated gold for series 1 and 3).
const SERIES_COLORS = chart;
function SeriesChart({ series }: { series: MeExperimentDetail["series"] }) {
	const all = series.flatMap((s) => s.points.map((p) => p.v));
	if (all.length < 2) return null;
	const min = Math.min(...all), max = Math.max(...all);
	const span = max - min || 1;
	const W = 560, H = 120;
	return (
		<div className="overflow-x-auto">
			<svg width={W} height={H + 18} className="max-w-full">
				{series.map((s, si) => {
					if (s.points.length < 2) return null;
					const pts = s.points.map((p, i) =>
						`${(i / (s.points.length - 1)) * W},${H - ((p.v - min) / span) * (H - 8) - 4}`,
					).join(" ");
					return <polyline key={s.variant_id} points={pts} fill="none"
						stroke={SERIES_COLORS[si % SERIES_COLORS.length]} strokeWidth="1.5" />;
				})}
			</svg>
			<div className="flex flex-wrap gap-x-3 gap-y-1 text-micro text-ink-600">
				{series.map((s, si) => (
					<span key={s.variant_id} className="inline-flex items-center gap-1">
						<span className="w-2 h-2 rounded-full" style={{ background: SERIES_COLORS[si % SERIES_COLORS.length] }} />
						{s.variant_id}
					</span>
				))}
			</div>
		</div>
	);
}

// Casebook view — per-case score history + drill to per-question latest.
// `loop` lets us look up the full casebook size (the denominator) so a partial
// run reads as "N of <total>" rather than just the scored rows.
function CasesTable({ app, expId, loop, cases }: { app: string; expId: string; loop?: string; cases: MeExperimentCase[] }) {
	const [open, setOpen] = useState<string | null>(null);
	const [drill, setDrill] = useState<Record<string, { ts: string; metrics: Record<string, number> }> | null>(null);
	const [loading, setLoading] = useState(false);
	// Casebook total (denominator). Generic: the casebook endpoint returns the
	// full cases[] for this app+loop; its length is the casebook size. null until
	// loaded / when no loop is known — then we fall back to distinct case_ids seen.
	const [bookTotal, setBookTotal] = useState<number | null>(null);
	useEffect(() => {
		if (!loop) { setBookTotal(null); return; }
		let live = true;
		fetchCasebook(app, loop)
			.then((b) => { if (live) setBookTotal((b.cases ?? []).length); })
			.catch(() => { if (live) setBookTotal(null); });
		return () => { live = false; };
	}, [app, loop]);
	// scored = cases with ≥1 result (a recorded run). total = casebook size when
	// known, else the distinct case_ids that have results (so the header is never
	// a lie about a denominator we couldn't read).
	const scored = cases.filter((c) => c.n > 0).length;
	const total = bookTotal != null && bookTotal >= scored ? bookTotal : cases.length;
	const totalKnown = bookTotal != null && bookTotal >= scored;
	const openCase = async (cid: string) => {
		if (open === cid) { setOpen(null); return; }
		setOpen(cid); setLoading(true); setDrill(null);
		try {
			const r = await me.experimentCase(app, expId, cid);
			setDrill(r.latest_by_question || {});
		} catch { setDrill({}); }
		setLoading(false);
	};
	return (
		<>
		<div className="text-micro text-ink-600 mb-1.5">
			{scored} of {total} case{total === 1 ? "" : "s"} scored{!totalKnown ? " so far" : ""}
		</div>
		<div className="rounded-lg border border-ink-200 bg-card divide-y divide-ink-100 overflow-hidden">
			{cases.map((c) => {
				const reg = (c.delta_vs_prev ?? 0) < 0;
				return (
					<div key={c.case_id}>
						<button type="button" onClick={() => openCase(c.case_id)}
							className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-ink-50 transition-colors">
							{open === c.case_id ? <ChevronDown className="w-3.5 h-3.5 text-ink-600" /> : <ChevronRight className="w-3.5 h-3.5 text-ink-600" />}
							<span className="text-xs font-medium text-ink-700 flex-1 truncate">{c.case_id}</span>
							{reg && <span className="text-micro font-medium text-brick-600 bg-brick-50 border border-brick-200 rounded-full px-1.5">regressed</span>}
							<span className="text-micro text-ink-600 tabular-nums">latest {fmtV(c.latest)}</span>
							<span className="text-micro text-ink-600 tabular-nums">·&nbsp;{c.n} runs</span>
							<Spark points={c.points} className={reg ? "text-brick-600" : undefined} />
						</button>
						{open === c.case_id && (
							<div className="px-9 pb-2.5 pt-0.5">
								{loading ? (
									<div className="text-micro text-ink-600 flex items-center gap-1.5 py-1"><Loader2 className="w-3 h-3 animate-spin" />reading case…</div>
								) : drill && Object.keys(drill).length > 0 ? (
									<table className="text-micro w-full">
										<tbody>
											{Object.entries(drill).sort(([a], [b]) => a.localeCompare(b)).map(([q, d]) => (
												<tr key={q} className="border-t border-ink-100 first:border-0">
													<td className="py-1 pr-3 text-ink-600 font-mono">{q}</td>
													<td className="py-1 text-ink-700 tabular-nums">
														{Object.entries(d.metrics).map(([k, v]) => `${k.replace(/_/g, " ")} ${fmtV(v)}`).join(" · ")}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								) : (
									<div className="text-micro text-ink-600 italic py-1">No per-question rows for this case yet.</div>
								)}
							</div>
						)}
					</div>
				);
			})}
		</div>
		</>
	);
}

// ── declared arms + dispatch ────────────────────────────────────────────────
//
// `e.variants` is what has been OBSERVED; `e.arms` is what the app DECLARED. An
// arm in the second and not the first has never run — and until identity
// started emitting `arms`, it was invisible: nothing could show it, let alone
// offer to run it.
//
// Dispatch goes through the SAME path as everything else (enqueue_runs intent →
// the app's own run queue → the scheduler's drain), so the queue's back-pressure
// applies and a chat dispatch and a click land identically.
function ArmsBlock({ app, e }: { app: string; e: MeExperiment }) {
	const L = useAppWords(app);
	const [busy, setBusy] = useState<string | null>(null);
	const [sent, setSent] = useState<Record<string, string>>({});
	const [sentAt, setSentAt] = useState<Record<string, number>>({});
	const [err, setErr] = useState<string | null>(null);
	const arms = e.arms || [];
	// An experiment attached to no loop has nowhere to dispatch to. Say so
	// rather than offering a button that can only 400. When several loops feed
	// one experiment, the declaration's dispatch.loop picks the one that is
	// self-sufficient for a button (it must still be ATTACHED — a hint naming
	// a foreign loop is ignored, matching resolveExperimentArm server-side).
	const loop = expLoop(e);
	// dispatch.ask means the run needs a SUBJECT this button cannot know
	// (which strategy, which case). The surface shows; the chat acts — hand
	// the dispatch to the rail with the app's own question instead of firing
	// a run that returns "strategy is empty" and measures nothing.
	const needsSubject = !!e.dispatch?.ask;
	const armRuns = useArmRuns(app, loop)?.arms;

	const run = useCallback(async (armId: string, cfg: MeExperimentArm) => {
		if (!loop) return;
		if (needsSubject) {
			askOrStash({
				prompt: `Dispatch arm "${armId}" of experiment "${e.id}" on ${app} `
					+ `(loop ${loop}) with dispatch_experiment_arm. ${e.dispatch?.ask} `
					+ `Ask me for anything you don't know, then queue it and tell me the intent id.`,
				context: { page: "experiments", app, loop },
			});
			setSent((p) => ({ ...p, [armId]: "chat" }));
			return;
		}
		setBusy(armId); setErr(null);
		try {
			const { id: _id, description: _d, ...overrides } = cfg;
			// `{...overrides, arm: id}` is the shape _variant.resolve() consumes:
			// the arm's config plus the NAME, which is what evaluate() aggregates
			// on and what `baseline: {arm: <id>}` matches.
			const r = await me.enqueueRuns(app, loop, {
				variants: [{ ...overrides, arm: armId }],
				branch_label: armId,
				priority: 50,
				// Attribute the run to THIS experiment, exactly as the chat's
				// dispatch_experiment_arm does. Without it identity queues
				// `experiment: null` and the arm's run is orphaned from the
				// study — measured 2026-09-09 dispatching panel_median3.
				experiment_id: e.id,
			});
			setSent((p) => ({ ...p, [armId]: r.intent_id }));
			// When we asked, so the poll can tell OUR run from the last one.
			setSentAt((p) => ({ ...p, [armId]: Math.floor(Date.now() / 1000) }));
			// Report what the runner did, not what we asked for — identity
			// accepts the batch, the scheduler performs it.
			waitForIntent(r.intent_id, { timeoutMs: 90_000 })
				.then((res) => {
					const out = (res.result || {}) as Record<string, unknown>;
					if (out.ok === false) setErr(String(out.error || "dispatch failed"));
				})
				.catch(() => { /* still queued; the ledger will show it */ });
		} catch (ex) {
			setErr(ex instanceof Error ? ex.message : String(ex));
		} finally {
			setBusy(null);
		}
	}, [app, loop, needsSubject, e.id, e.dispatch?.ask]);

	if (arms.length === 0) return null;
	return (
		<div>
			<div className="mb-1.5 flex items-center gap-2">
				<div className="text-micro uppercase tracking-wide font-semibold text-ink-600">{L.Many("version")}</div>
				<span className="ml-auto" />
				<ClaudeCodeButton claudeRef={refForExperiment(app, e.id)} label={`Open this ${L.one("experiment")} in Claude Code`} className="h-6 w-6" />
			</div>
			<div className="rounded-lg border border-ink-200 bg-card divide-y divide-ink-50">
				{arms.map((a) => {
					const id = String(a.id);
					const seen = (e.variants || {})[id];
					const isBaseline = e.baseline === id;
					// An arm with no config beyond its own name is a LABEL for
					// "whatever the app does by default", not a runnable
					// configuration — dispatching it just runs the loop with no
					// arguments. quant-research's `current` arm is exactly this:
					// firing it produced "strategy is empty", a button that could
					// never succeed. Such experiments are measured PASSIVELY, from
					// the runs users already make (record_result on the loop's own
					// path), so show the arm and withhold the button.
					const runnable = Object.keys(a).some((k) => k !== "id" && k !== "description");
					return (
						<div key={id} className="flex items-center gap-2 px-3 py-2">
							<div className="min-w-0 flex-1">
								<div className="flex items-center gap-1.5">
									<span className="text-micro font-mono text-ink-700 truncate">{id}</span>
									{isBaseline && <span className="text-micro text-ink-600">baseline</span>}
									{seen
										? <span className="text-micro text-ink-600 tabular-nums">· {L.n(seen.n, "run")}</span>
										: <span className="text-micro text-plum-600">· never run</span>}
								</div>
								{a.description && <div className="text-micro text-ink-600 truncate">{String(a.description)}</div>}
								{/* THE RUNS THAT FED THIS ARM — the workflow page filtered to it,
								    and its latest run. */}
								{loop && (
									<div className="flex items-center gap-2 mt-0.5 text-micro">
										<Link to={workflowPath(app, loop, { arm: id })} className="text-gold-700 hover:underline"
											title={`The ${loop} ${L.many("run")} of ${L.one("experiment")} "${id}"`}>
											{armRuns?.[id] ? `${L.n(armRuns[id].n, "run")} of ${loop} →` : `${L.many("run")} of ${loop} →`}
										</Link>
										{armRuns?.[id] && (
											<Link to={runPath(app, loop, armRuns[id].latest)}
												className={cn("hover:underline", armRuns[id].latestOk ? "text-ink-600" : "text-brick-600")}
												title={`Open this ${L.one("version")}'s latest ${L.one("run")}`}>
												latest {L.one("run")}{armRuns[id].latestOk ? "" : " (failed)"}
											</Link>
										)}
									</div>
								)}
							</div>
							<ClaudeCodeButton claudeRef={refForExperiment(app, e.id, id)} label={`Open ${L.one("version")} ${id} in Claude Code`} className="h-6 w-6" />
							{!runnable ? (
								<span className="text-micro text-ink-600 whitespace-nowrap"
									title={`This ${L.one("version")} declares no configuration to apply, so there is nothing to run — it is measured from the ${L.many("run")} you already make.`}>
									measured passively
								</span>
							) : sent[id] ? (
								/* WHAT THE RUN DID, not that we asked for one.
								   This said "queued ✓" and stopped: dispatch was the
								   last thing the surface ever reported, so a run that
								   failed looked exactly like a run that succeeded, and
								   a user whose four runs all died reported it as "跑不
								   起来" (won't run). The failure was recorded the whole
								   time — ok=0 with an error string — just never read. */
								<ArmRunStatus app={app} loop={loop} sentAt={sentAt[id]}
									inChat={sent[id] === "chat"} />
							) : (
								<button
									type="button"
									disabled={!loop || busy === id}
									onClick={() => run(id, a)}
									title={!loop
										? `This ${L.one("experiment")} is attached to no ${L.one("workflow")}, so there is nowhere to run it`
										: needsSubject
											? `This ${L.one("run")} needs a subject the button cannot know — the chat asks for it, then runs it`
											: seen
												? `Runs one more cycle of ${loop} with this ${L.one("experiment")}'s config`
												: `Runs one cycle of ${loop} with this ${L.one("experiment")}'s config`}
									className={cn(
										"px-2 py-1 rounded-md text-micro font-medium border whitespace-nowrap transition-colors",
										loop
											? "border-plum-200 text-plum-700 bg-plum-50 hover:bg-plum-100"
											: "border-ink-200 text-ink-600 bg-ink-50 cursor-not-allowed",
									)}
								>
									{/* One verb (LumidOS VERBS.md): the title says what
									    this Run will do — ask in chat first when the run
									    needs a subject, or add one more run. */}
									{busy === id ? "queueing…" : "Run"}
								</button>
							)}
						</div>
					);
				})}
			</div>
			{!loop && (
				<div className="mt-1 text-micro text-ember-700">
					Attached to no {L.one("workflow")} — name it in {L.a("workflow")}'s <span className="font-mono">engine.experiment</span> before it can run.
				</div>
			)}
			{err && <div className="mt-1 text-micro text-brick-600">{err}</div>}
		</div>
	);
}

export function ExperimentCard({ app, e: served, showApp = false, onChanged }: { app: string; e: MeExperiment; showApp?: boolean; onChanged?: () => void }) {
	// Which card is open is URL state (?exp=<id>), so an opened experiment is a
	// link and survives a reload.
	const L = useAppWords(app);
	const one = useMemo(() => [served], [served]);
	const [e] = useTrackedExperiments(app, one, L);
	const [params, setParams] = useSearchParams();
	const open = params.get("exp") === e.id;
	const setOpen = (v: boolean) => {
		const sp = new URLSearchParams(params);
		if (v) sp.set("exp", e.id); else sp.delete("exp");
		setParams(sp, { replace: true });
	};
	const [detail, setDetail] = useState<MeExperimentDetail | null>(null);
	const [loading, setLoading] = useState(false);
	useEffect(() => {
		if (!open || detail) return;
		let live = true;
		setLoading(true);
		me.experiment(app, e.id)
			.then((d) => { if (live) setDetail(d); })
			.catch(() => { /* keep card */ })
			.finally(() => { if (live) setLoading(false); });
		return () => { live = false; };
	}, [open, detail, app, e.id]);
	const toggle = () => setOpen(!open);

	const metricName = e.metric_name || e.metric?.name || "";
	const dir = (e.higher_is_better ?? e.metric?.higher_is_better ?? true) ? "higher is better" : "lower is better";
	const variants = Object.entries(e.variants || {});

	return (
		<div className="rounded-xl border border-ink-200 bg-card overflow-hidden">
			<button type="button" onClick={toggle} className="w-full text-left px-4 py-3 hover:bg-ink-50/60 transition-colors">
				<div className="flex items-center gap-2 flex-wrap">
					<FlaskConical className="w-4 h-4 text-plum-600 flex-shrink-0" />
					<span className="text-sm font-semibold text-ink-900">{e.id.replace(/_/g, " ")}</span>
					{showApp && <span className="px-1.5 py-0.5 rounded text-micro bg-plum-50 text-plum-700 border border-plum-200/60">{app}</span>}
					<span className="px-1.5 py-0.5 rounded text-micro uppercase tracking-wide bg-ink-100 text-ink-700">{KIND_LABEL[e.kind] || e.kind}</span>
					<VerdictChip e={e} />
					<DeltaChip e={e} />
					{/* Arms live in the EXPANDED body; without this chip a collapsed
					    card gives no sign runnable arms are inside — the dispatch
					    affordance was invisible until a speculative click. */}
					{(e.arms?.length ?? 0) > 0 && (() => {
						const neverRun = (e.arms || []).filter((a) => !(e.variants || {})[String(a.id)]).length;
						return (
							<span className="px-1.5 py-0.5 rounded-full text-micro border bg-plum-50/60 text-plum-700 border-plum-200/60 tabular-nums">
								{L.n(e.arms!.length, "version")}{neverRun > 0 ? ` · ${neverRun} never run` : ""}
							</span>
						);
					})()}
					{/* "266 of 285 rows" when some carried no declared metric. The
					    drop was invisible: n_zero_reason only ever fired when EVERY
					    row was dropped, and across the estate 364 of 1,558 rows do
					    not count. Same chip, one more fact — not a new element. */}
					<span
						className="ml-auto text-micro text-ink-600 tabular-nums"
						title={(e.rows_dropped && e.metric_keys_seen?.length)
							? `${e.rows_dropped} row(s) carry no "${metricName}". Keys emitted: ${e.metric_keys_seen.join(", ")}`
							: undefined}
					>
						{e.rows_dropped
							? <>{e.n_results} of {e.n_rows_total} rows</>
							: <>{e.n_results} result{e.n_results === 1 ? "" : "s"}</>}
					</span>
					<ControlMenu app={app} e={e} onDone={onChanged ?? (() => {})} />
				</div>
				<div className="text-xs text-ink-600 mt-1">{e.hypothesis}</div>
				<div className="text-micro text-ink-600 mt-0.5">
					measures <span className="font-medium text-ink-600">{metricName.replace(/_/g, " ") || "?"}</span> ({dir})
					{e.dataset_id ? <> · over <span className="font-medium text-ink-600">{e.dataset_id}</span></> : null}
					{e.loops?.length ? <> · fed by {e.loops.join(", ")}</> : null}
				</div>
				{e.unfed && (
					<div className="mt-1.5 text-micro text-ember-800 bg-ember-50 border border-ember-200 rounded-lg px-2 py-1">
						Nothing can record into this {L.one("experiment")} yet — {e.unfed_reason || `no ${L.one("workflow")} feeds it`}.
					</div>
				)}
				{e.starved && !e.unfed && (
					<div className="mt-1.5 text-micro text-ember-800 bg-ember-50 border border-ember-200 rounded-lg px-2 py-1">
						Its {L.one("workflow")} is not recording — {e.starved_reason || `the ${L.one("workflow")} that feeds it has not run`}.
					</div>
				)}
				{e.state_stale && (
					<div className="mt-1.5 text-micro text-ember-800 bg-ember-50 border border-ember-200 rounded-lg px-2 py-1">
						State predates the current metric (it measured {(e.state_metric || "another metric").replace(/_/g, " ")}) — updates on this {L.one("experiment")}'s next {L.one("run")}.
					</div>
				)}
				{e.criteria_met && e.verdict && (
					<div className="mt-1.5 text-micro text-gold-700 bg-gold-50/70 border border-gold-200 rounded-lg px-2 py-1">✓ {e.verdict}</div>
				)}
				{/* WHY IT IS NOT CONCLUDING — the sentence the backend already
				    computes and the card threw away. "below min_samples (3/10)",
				    "criteria expression unevaluable", "not separable — X leads Y
				    by … but the interval crosses zero". Without it the card shows
				    a state and no reason, and the reason is the only actionable
				    half. One line, no new section; success_criteria rides in the
				    tooltip rather than taking a row of its own. */}
				{!e.criteria_met && e.criteria_reason && e.n_results > 0 && (
					<div className="mt-1 text-micro text-ink-600 flex items-baseline gap-1.5">
						<span className="text-ink-600 flex-shrink-0">why</span>
						{/* The engine's reason is written for operators ("not comparable —
						    5 distinct instruments across 1 arms on analyst"); say it in
						    words, keep the original in the tooltip. */}
						<span className="line-clamp-2" title={[e.criteria_reason, e.success_criteria ? `success_criteria: ${e.success_criteria}` : ""].filter(Boolean).join(" · ")}>
							{comparabilityNote(e, L) ?? criteriaReasonInWords(e.criteria_reason)}
						</span>
						{e.state_updated_at && (
							<span className="ml-auto flex-shrink-0 text-ink-600 tabular-nums" title={`state computed ${e.state_updated_at}`}>
								{ageOf(e.state_updated_at)}
							</span>
						)}
					</div>
				)}
				{(e.not_separable_from?.length ?? 0) > 0 && e.best_variant && (
					<div className="mt-1 text-micro text-ember-700">
						leading, but can't tell apart yet from {e.not_separable_from!.join(", ")}
					</div>
				)}
			</button>
			<ExperimentRunLinks app={app} e={e} />

			{open && (
				<div className="border-t border-ink-100 px-4 py-3 space-y-3 bg-ink-50/40">
					{(e.undeclared_variants?.length ?? 0) > 0 && (
						<div className="rounded-lg border border-ember-200 bg-ember-50/70 px-3 py-2 text-micro text-ember-900">
							<span className="font-semibold">Results from {L.many("version")} this {L.one("experiment")} does not declare:</span>{" "}
							{e.undeclared_variants!.map((v) => <code key={v} className="px-1 rounded bg-card/70 border border-ember-200 mx-0.5">{v}</code>)}
							<div className="mt-0.5">
								Their averages are facts and stay below. They cannot win — "best" is a claim about the {L.many("version")} the {L.one("experiment")} declared.
							</div>
						</div>
					)}
					{/* Not-comparable is a fact about the INSTRUMENT and outranks
					    any per-arm number below it, so it goes first. */}
					{e.comparable === false && (
						<div className="text-micro text-ember-800 bg-ember-50 border border-ember-200 rounded-lg px-2 py-1.5">
							<span className="font-medium">Not a verdict.</span> These {L.many("experiment")} were measured under{" "}
							{e.instruments ?? "several"} different instruments
							{e.compare_within?.length ? <> (<span className="font-mono">{e.compare_within.join(", ")}</span>)</> : null}
							, so a ranking would measure the instrument as much as the {L.one("experiment")}. The per-{L.one("experiment")} means below still hold.
						</div>
					)}
					{/* Arms render whether or not anything has run — a never-run arm
					    is exactly the one worth offering to dispatch. */}
					<ArmsBlock app={app} e={e} />
					{e.n_results === 0 ? (
						/* Two different zeroes. "Never ran" is a waiting message;
						   "rows exist but carry other keys" is a BUG that no amount
						   of waiting fixes, and telling them apart used to require
						   reading results.jsonl by hand. */
						e.n_zero_reason ? (
							<div className="text-xs rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-ember-900">
								<div className="font-medium">
									{e.unrecorded ? "The loop ran and measured it, but recorded no result." : "No results, and waiting will not help."}
								</div>
								<div className="mt-0.5">{e.n_zero_reason}</div>
								{e.metric_keys_seen?.length ? (
									<div className="mt-1.5 flex flex-wrap items-center gap-1">
										<span className="text-micro text-ember-800">keys actually emitted:</span>
										{e.metric_keys_seen.map((k) => (
											<code key={k} className="px-1.5 py-0.5 rounded bg-card/70 border border-ember-200 text-micro">{k}</code>
										))}
									</div>
								) : null}
							</div>
						) : e.work_status ? null : (
							<div className="text-xs text-ink-600">
								Declared, no results yet — they land here when {e.loops?.length ? <span className="font-medium">{e.loops.join(", ")}</span> : `an attached ${L.one("workflow")}`} next runs.
							</div>
						)
					) : loading ? (
						<div className="text-micro text-ink-600 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />loading results…</div>
					) : detail ? (
						<>
							{variants.length > 0 && (
								<div>
									<div className="text-micro uppercase tracking-wide font-semibold text-ink-600 mb-1.5">{L.Many("version")}</div>
									<div className="rounded-lg border border-ink-200 bg-card overflow-hidden">
										<table className="w-full text-micro">
											<thead>
												<tr className="text-left text-ink-600 border-b border-ink-100">
													<th className="px-3 py-1.5 font-medium">{L.one("version")}</th>
													<th className="px-2 py-1.5 font-medium text-right">mean</th>
													<th className="px-2 py-1.5 font-medium text-right">n</th>
													<th className="px-2 py-1.5 font-medium text-right">stdev</th>
													{/* THE PAIRWISE VIEW, as one column. best_variant is an
													    argmax of means and said nothing about whether the
													    winner is separable from the arm it beat — two arms
													    0.001 apart with a stdev of 0.4 produced a confident
													    verdict. No second table: the comparison belongs on
													    the row it is about. */}
													<th className="px-2 py-1.5 font-medium text-right" title={`difference from the best ${L.one("version")}, with a 95% interval`}>Δ vs best</th>
													<th className="px-3 py-1.5 font-medium text-right">last</th>
												</tr>
											</thead>
											<tbody>
												{variants.sort((a, b) => (b[1].mean ?? 0) - (a[1].mean ?? 0)).map(([vid, agg]) => (
													<tr key={vid} className={cn("border-b border-ink-50 last:border-0", vid === e.best_variant && "bg-gold-50/50")}>
														<td className="px-3 py-1.5 text-ink-700 font-mono truncate max-w-[180px]">
															{e.loops?.[0]
																? <Link to={workflowPath(app, e.dispatch?.loop && e.loops.includes(e.dispatch.loop) ? e.dispatch.loop : e.loops[0], { arm: vid })} className="hover:underline" title={`${L.Many("run")} of ${L.has("version") ? L.one("version") : "arm"} "${vid}"`}>{vid}</Link>
																: vid}{vid === e.best_variant && <span className="ml-1.5 text-micro text-gold-700 font-sans font-medium">best</span>}
															{e.baseline === vid && <span className="ml-1.5 text-micro text-ink-600 font-sans">baseline</span>}
														</td>
														<td className="px-2 py-1.5 text-right tabular-nums font-medium text-ink-800">{fmtV(agg.mean)}</td>
														<td className="px-2 py-1.5 text-right tabular-nums text-ink-600">{agg.n}</td>
														<td className="px-2 py-1.5 text-right tabular-nums text-ink-600">{agg.stdev != null ? fmtV(agg.stdev) : "—"}</td>
														<DeltaVsBest e={e} vid={vid} />
														<td className="px-3 py-1.5 text-right tabular-nums text-ink-600">{fmtV(agg.last)}</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								</div>
							)}
							{detail.series?.length > 0 && (
								<div>
									<div className="text-micro uppercase tracking-wide font-semibold text-ink-600 mb-1.5">{metricName.replace(/_/g, " ")} over time</div>
									<SeriesChart series={detail.series} />
								</div>
							)}
							{detail.cases?.length > 0 ? (
								<div>
									<div className="text-micro uppercase tracking-wide font-semibold text-ink-600 mb-1.5">Casebook — per-case score history</div>
									<CasesTable app={app} expId={e.id} loop={e.loops?.[0]} cases={detail.cases} />
								</div>
							) : (e.n_results ?? 0) > 0 ? (
								// WHY THERE IS NO CASE BREAKDOWN, rather than nothing at all.
								//
								// The per-case view needs rows carrying dims.case_id. record_result()
								// takes that from the caller, so a loop recording only a metric
								// produces rows with no subject — and this block simply vanished,
								// leaving the per-arm means as the only thing on screen. A user who
								// had just run six samples asked, reasonably, which six cases they
								// were (2026-09-15). The honest answer is that the rows do not say.
								<div className="rounded-lg border border-dashed border-ink-200 bg-card/60 px-3 py-2 text-micro text-ink-600">
									No per-case breakdown: {e.n_results} result{e.n_results === 1 ? " row was" : " rows were"} recorded
									without a case id, so which cases ran is not stored. {L.A("workflow")} records one by passing{" "}
									<code className="text-micro">dims.case_id</code> to record_result.
								</div>
							) : null}
						</>
					) : (
						<div className="text-micro text-ink-600 italic">Couldn't load detail.</div>
					)}
				</div>
			)}
		</div>
	);
}

// `loop` narrows to the experiments a single workflow feeds — how the
// workflow observability panel renders "Metric & arms" IN PLACE on the loop
// that owns them, instead of a separate Experiments page. When the filter
// leaves nothing, render nothing: on a loop page an empty state would just be
// noise under the runs (`quiet` skips the declare-one hint for the same
// reason).
export default function ExperimentsPanel({ app, loop, quiet = false }: {
	app: string; loop?: string; quiet?: boolean;
}) {
	const L = useAppWords(app);
	const [exps, setExps] = useState<MeExperiment[] | null>(null);
	const [defs, setDefs] = useState<MeStudyDefinition[]>([]);
	const [nonce, setNonce] = useState(0);
	useEffect(() => {
		let live = true;
		const load = () => me.experiments(app)
			.then((r) => { if (live) { setExps(r.experiments || []); setDefs(r.definitions || []); } })
			.catch(() => { if (live) setExps([]); });
		load();
		const id = window.setInterval(load, 30_000);
		return () => { live = false; window.clearInterval(id); };
	}, [app, nonce]);

	if (exps === null) {
		if (quiet) return null;
		return <div className="relative"><div className="h-20 rounded-xl lumen-skeleton" /><SpiralOverlay /></div>;
	}
	const shown = loop ? exps.filter((e) => e.loops?.includes(loop)) : exps;
	const pending = loop ? defs.filter((d) => !d.workflow || d.workflow === loop) : defs;
	const notices = pending.length > 0 && !quiet ? <StudyDefinitionNotices words={L} defs={pending} /> : null;
	// On a LOOP page the create affordance is PromoteToExperiment, which
	// already sits there and knows its own loop. This is for the app-wide
	// surface, which offered no way to create an experiment at all.
	const canCreate = !loop && !quiet;
	if (shown.length === 0) {
		// ON A LOOP, SAY SO — do not vanish.
		//
		// This returned null for a loop, reasoning that an empty state under the
		// runs would be noise. But the workflow panel renders a "Metric & arms"
		// HEADER above it unconditionally, so the real result was a titled EMPTY
		// box. A user hit exactly that after deleting three experiments the loop
		// still referenced (2026-09-16), with no way to tell a broken attachment
		// from a loop that simply has no experiment.
		//
		// `quiet` still means silent — it is for the callers that render no
		// header to leave stranded.
		if (notices) return notices;
		if (loop && !quiet) {
			return (
				<div className="rounded-lg border border-dashed border-ink-200 bg-card/60 px-3 py-2 text-micro text-ink-600">
					This {L.one("workflow")} is attached to {L.a("experiment")}, but none of the app's {L.many("experiment")} match it — the attachment may still name one that was
					deleted. Check <code className="text-micro">engine.experiment</code> in
					the app config.
				</div>
			);
		}
		if (quiet || loop) return null;
		return (
			<div className="rounded-xl border border-dashed border-ink-200 bg-card/60 p-8 text-center">
				<div className="text-sm text-ink-600">
					No {L.many("experiment")} yet. {L.A("experiment")} tests a hypothesis by comparing {L.many("version")} over a dataset or casebook, measured by one number.
				</div>
				{/* The old copy ended "declare one under `experiments:` in the app's
				    config" — hand-edit YAML, app_push, propagate to every tenant.
				    That instruction WAS this surface's only create path, and it is
				    how a metric name nothing emits ships unnoticed. */}
				<div className="mt-3 flex justify-center">
					<NewExperiment app={app} onCreated={() => setNonce((n) => n + 1)} />
				</div>
			</div>
		);
	}
	return (
		<div className="space-y-2.5">
			{notices}
			{canCreate && (
				<div className="flex justify-end">
					<NewExperiment app={app} onCreated={() => setNonce((n) => n + 1)} />
				</div>
			)}
			{shown.map((e) => (
				<ExperimentCard key={e.id} app={app} e={e} onChanged={() => setNonce((n) => n + 1)} />
			))}
		</div>
	);
}

// Studies that are not studies yet: a definition still on its way to the
// scheduler, or one it refused. The define call answers before the scheduler
// applies it, so without this a refused study simply never appeared.
function StudyDefinitionNotices({ words: L, defs }: { words: AppWords; defs: MeStudyDefinition[] }) {
	return (
		<div className="space-y-1.5">
			{defs.map((d) => d.status === "failed" ? (
				<div key={d.intent_id} className="flex items-start gap-1.5 rounded-lg border border-brick-200 bg-brick-50 px-3 py-2 text-micro text-brick-800">
					<AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />
					<span>{L.One("experiment")} <span className="font-semibold">{d.id}</span> was not set up: {d.error}</span>
				</div>
			) : (
				<div key={d.intent_id} className="flex items-center gap-1.5 rounded-lg border border-ink-200 bg-card/70 px-3 py-2 text-micro text-ink-600">
					<Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
					<span>{L.One("experiment")} <span className="font-semibold">{d.id}</span> is being set up…</span>
				</div>
			))}
		</div>
	);
}
