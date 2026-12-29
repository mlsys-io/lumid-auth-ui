// EvidenceGrid — "Each version, step by step": an experiment's versions down
// the side, the feedback steps of its workflow across the top, each cell the
// step's number for that version with a mark for what happened there.
//
//                    Quick check  Full run       Stress test
//   Baseline         ✓ 96%        ✓ 1.1          ✓ 0.7      ← best
//   Wider window     ✓ 97%        ✕ 0.21         ○
//   Short horizon    ✓ 98%        ✓ 0.9          ○
//                    4 runs·$0.04 3 runs·$0.60   1 run·$1.50
//   [Run Short horizon through Stress test (about 1 run)]
//
// Generic (round 10, 2026-11-28): a step with a gate says passed/didn't pass
// (the reason in its tooltip and aria-label); a step without one just shows
// its number — an app with one ungated step gets a scoreboard, an app whose
// steps carry gates sees which versions got how far. Words come from
// lib/evidence.ts. Nothing runs without the press.

import { useAppWords } from "@/hooks/useAppWords";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import { queueSoon, useExperimentRows } from "@/hooks/useExperimentRows";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Play, Star, X } from "lucide-react";
import { me, waitForIntent, type MeExperiment, type MeExperimentRow } from "@/api/me";
import { askOrStash } from "@/components/chat/askBus";
import { Button } from "@/components/ui/button";
import type { GoalLimit } from "@/lib/app-spec";
import { estimateThrough } from "@/lib/run-through";
import { pressWords } from "@/lib/spend";
import { useAppUsage } from "@/components/research/SpendLine";
import { useVersionLines } from "@/hooks/useVersionLines";
import { gpuOfArm } from "@/lib/gpu-check";
import { answerOf, bestWords, cellValue, cellWords, evidenceOf, nextWords, stopReasons, runningVersions, stepFootWords, stepPassWords, type CellState, type Evidence, type EvidenceNext, type EvidenceStepSpec } from "@/lib/evidence";
import { batchProgress, experimentLoop, humanId, versionsOf, type BatchProgress, experimentLabel} from "@/lib/research-map";
import type { QueueRow } from "@/lib/compute";
import { useStudioRefetch } from "@/hooks/useStudioRefetch";
import { cn } from "@/lib/utils";

const SHOWN = 12;

/** The mark beside a cell's number. Shape and words carry the state; colour only adds to it. */
function Mark({ state }: { state: CellState }) {
	if (state === "passed") return <Check className="h-3 w-3 flex-shrink-0 text-gold-700" strokeWidth={3} aria-hidden />;
	if (state === "failed") return <X className="h-3 w-3 flex-shrink-0 text-brick-700" strokeWidth={3} aria-hidden />;
	if (state === "running") return <span className="h-2 w-2 flex-shrink-0 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-hidden />;
	if (state === "not run") return <span className="h-2 w-2 flex-shrink-0 rounded-full border border-ink-300" aria-hidden />;
	return null;
}

/** One answer (the experiment panel, 2026-12-07, operator: "the experiment
 *  panel is still too complex" → "One answer only"): the answer in one line,
 *  then one row per version — its number, a star on the best, a cross where it
 *  stopped (why in the tooltip). The step-by-step grid lives behind Details. */
/** Pick versions to compare, in the answer table itself (2026-12-11, operator: "results and compare don't need
 *  two separate sections"): a tick per version with a result, and "Compare N" in the table's foot. */
export type AnswerCompare = { ids: ReadonlySet<string>; picked: readonly string[]; onToggle: (id: string) => void; href: string | null;
	/** The most versions Compare takes: past it, the other boxes are off and the foot says why. */
	max?: number };

/** Past this many versions the answer table shows its best and a find box. */
const ANSWER_ROWS_SHOWN = 12;
const ANSWER_ROWS_FOUND = 40;

export function AnswerTable({ ev, decided, onPick, picked, action, foot, runFailed, lines, compare, experiment, words: L = NORMAL_WORDS }: {
	/** The app's own words (lib/app-labels). */
	words?: AppWords;
	ev: Evidence; decided?: boolean;
	/** The experiment's id, so the guide's "Read the verdict" rings this experiment's answer and no other. */
	experiment?: string;
	compare?: AnswerCompare;
	/** Versions with a measurement in a service's line: "#2 in line for Sandbox measurement". */
	lines?: ReadonlyMap<string, string>;
	/** Versions whose latest run failed before a result, with its reason. */
	runFailed?: ReadonlyMap<string, string>;
	onPick?: (version: string) => void; picked?: string | null;
	action?: React.ReactNode;
	/** Beside the run count, right-aligned ("Details →"). */
	foot?: React.ReactNode;
}) {
	const a = answerOf(ev, decided, runFailed, L);
	const broke = a.rows.filter((r) => r.mark === "run failed");
	// Over a limit or stopped at a step: the reason in the open too, not only in the row's tooltip.
	const whyRows = a.rows.filter((r) => r.why && (r.mark === "over limit" || r.mark === "failed"));
	// A long list (My Serving Lab's "any two settings": 309 and 548 versions) is its best few, with Show all and a
	// find box: drawing every row took ~0.6 s at 4x CPU on each click, and nobody reads 300 rows.
	const [showAll, setShowAll] = useState(false);
	const [find, setFind] = useState("");
	const long = a.rows.length > ANSWER_ROWS_SHOWN;
	const q = find.trim().toLowerCase();
	const rows = useMemo(() => {
		if (!long) return a.rows;
		if (q) { const qWords = q.split(/[\s·,×]+/).filter(Boolean); return a.rows.filter((r) => { const t = `${r.label} ${r.id.replace(/_/g, " ")}`.toLowerCase(); return qWords.every((w) => t.includes(w)); }).slice(0, ANSWER_ROWS_FOUND); }
		// Best first: the star and ties, then by the number (better first), then what has none.
		const rank = (r: (typeof a.rows)[number]) => (r.mark === "best" ? 0 : r.mark === "tied" ? 1 : r.n != null && !r.mark.includes("limit") && r.mark !== "failed" ? 2 : 3);
		const ordered = [...a.rows].sort((x, y) => rank(x) - rank(y) || (rank(x) === 2 ? (a.higherIsBetter ? (y.n ?? 0) - (x.n ?? 0) : (x.n ?? 0) - (y.n ?? 0)) : 0));
		if (showAll) return ordered;
		const keep = new Set([picked, ...(compare?.picked ?? [])]);
		return ordered.filter((r, i) => i < ANSWER_ROWS_SHOWN || r.mark === "running" || keep.has(r.id));
	}, [a.rows, a.higherIsBetter, long, q, showAll, picked, compare?.picked]);
	// Ticks only once two versions have something to compare.
	const ticks = compare && a.rows.filter((r) => compare.ids.has(r.id)).length >= 2 ? compare : null;
	return (
		<section aria-label="The answer so far" className="space-y-2" data-answer="" data-guide="experiments.verdict" data-guide-experiment={experiment}>
			{a.lead && (
				<div>
					<p className="text-body font-semibold text-ink-900" data-answer-lead>{a.lead}</p>
					{a.why && <p className="text-micro text-ink-600">{a.why}</p>}
				</div>
			)}
			<table className="w-full border-separate border-spacing-0 text-caption">
				<thead>
					<tr className="text-micro text-ink-600">
						{ticks && <th scope="col" className="w-5 pb-1"><span className="sr-only">Pick</span></th>}
						<th scope="col" className="pb-1 text-left font-medium">{a.header}</th>
						<th scope="col" className="pb-1 text-right font-medium">{a.metricLabel}{!a.higherIsBetter && <span className="font-normal"> (lower is better)</span>}</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((r) => (
						<tr key={r.id} title={r.why} className={cn(onPick && "cursor-pointer hover:[&>*]:bg-ink-50", picked === r.id && "[&>*]:bg-plum-50")}
							onClick={onPick ? () => onPick(r.id) : undefined} data-version={r.id} data-mark={r.mark}>
							{ticks && (
								<td className="border-t border-ink-100 py-1 pr-1 align-top" onClick={(ev) => ev.stopPropagation()}>
									{ticks.ids.has(r.id) && (
										<input type="checkbox" checked={ticks.picked.includes(r.id)} onChange={() => ticks.onToggle(r.id)}
											disabled={!ticks.picked.includes(r.id) && ticks.max != null && ticks.picked.length >= ticks.max}
											aria-label={`Pick ${r.label}`} title={!ticks.picked.includes(r.id) && ticks.max != null && ticks.picked.length >= ticks.max ? `Compare takes up to ${ticks.max} ${L.many("version")} at a time — untick one first` : "Run it again (with the button below) or compare it"} className="mt-0.5 h-3.5 w-3.5 cursor-pointer accent-plum-700" data-compare-tick={r.id} />
									)}
								</td>
							)}
							<td className="border-t border-ink-100 py-1 pr-2">
								<span className="flex min-w-0 items-center gap-1.5">
									<span className={cn("truncate", r.mark === "best" ? "font-semibold text-ink-900" : "text-ink-800")}>{r.label}</span>
									{r.mark === "best" && <Star className="h-3 w-3 flex-shrink-0 fill-gold-500 text-gold-600" aria-label="best" />}
									{r.mark === "tied" && <span className="inline-flex flex-shrink-0 items-center gap-0.5 text-micro text-gold-700" data-mark-tied>tied</span>}
									{r.gpu && <span className="inline-flex flex-shrink-0 items-center rounded border border-ink-200 px-1 text-nano text-ink-700" data-measured-on={r.gpu} title={`This number was measured on a real ${r.gpu}, not simulated`}>Measured on {r.gpu}</span>}
									{r.mark === "over limit" && <span className="inline-flex flex-shrink-0 items-center gap-0.5 text-micro text-brick-700" data-mark-over><X className="h-3 w-3" strokeWidth={3} aria-hidden />over limit</span>}
									{r.mark === "failed" && <span className="inline-flex flex-shrink-0 items-center gap-0.5 text-micro text-brick-700"><X className="h-3 w-3" strokeWidth={3} aria-hidden />didn&apos;t pass</span>}
									{r.mark === "run failed" && <span className="inline-flex flex-shrink-0 items-center gap-0.5 text-micro text-brick-700"><X className="h-3 w-3" strokeWidth={3} aria-hidden />{L.one("run")} failed</span>}
									{r.mark === "running" && !lines?.get(r.id) && <span className="inline-flex flex-shrink-0 items-center gap-1 text-micro text-lagoon-700"><span className="h-2 w-2 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-hidden />running</span>}
								</span>
								{lines?.get(r.id) && (
									<span className="mt-0.5 flex items-center gap-1 text-micro text-lagoon-700" data-version-line>
										<span className="h-2 w-2 flex-shrink-0 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-hidden />{lines.get(r.id)}
									</span>
								)}
							</td>
							<td className={cn("border-t border-ink-100 py-1 text-right font-mono tabular-nums", r.mark === "failed" || r.mark === "run failed" || r.mark === "not run" || r.mark === "over limit" || r.earlier ? "text-ink-500" : "text-ink-900")}
								title={r.earlier ? `at ${r.earlier}; not run at the last step yet` : undefined}>
								{r.value}{r.earlier && <span className="ml-1 font-sans text-nano">at {r.earlier}</span>}
							</td>
						</tr>
					))}
				</tbody>
			</table>
			{long && (
				<div className="flex flex-wrap items-center gap-2 text-micro text-ink-600" data-answer-long>
					<input type="search" value={find} onChange={(ev) => setFind(ev.target.value)} placeholder="Find, e.g. 16 0.9" aria-label={`Find ${L.a("version")}`}
						className="h-7 min-w-0 flex-1 rounded-md border border-ink-200 bg-card px-2 text-caption text-ink-900 placeholder:text-ink-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
					{q
						? <span>{rows.length ? `${rows.length}${rows.length === ANSWER_ROWS_FOUND ? "+" : ""} match` : `No ${L.one("version")} matches`}</span>
						: <button type="button" className="font-medium text-plum-700 hover:underline" onClick={() => setShowAll((v) => !v)} data-show-all aria-expanded={showAll}>
							{showAll ? `Show the best ${ANSWER_ROWS_SHOWN}` : `Showing the best ${rows.length} of ${a.rows.length} · Show all`}
						</button>}
				</div>
			)}
			{/* Why a run failed, in the open: a tooltip was the only place it was said. */}
			{whyRows.slice(0, 5).map((r) => (
				<p key={r.id} className="text-micro leading-relaxed text-brick-700" data-row-why={r.id}>
					<span className="font-medium">{r.label}</span>: {r.why}
				</p>
			))}
			{whyRows.length > 5 && <p className="text-micro text-ink-600" data-row-why-more>{whyRows.length - 5} more — hover a row for its reason</p>}
			{broke.map((r) => (
				<p key={r.id} className="text-micro leading-relaxed text-brick-700" data-run-failed={r.id}>
					<span className="font-medium">{r.label}</span>: {r.why}
				</p>
			))}
			<div className="flex flex-wrap items-center gap-2 text-micro text-ink-600">
				<span>{a.foot}</span>
				{foot && <span className="ml-auto">{foot}</span>}
				{ticks && (ticks.href && ticks.picked.length >= 2 ? (
					<Link to={ticks.href} data-compare-link
						className="ml-auto rounded-md bg-plum-700 px-2 py-0.5 font-medium text-white hover:bg-plum-800">Compare {ticks.picked.length} →</Link>
				) : <span className="ml-auto">{ticks.picked.length ? "tick another to compare" : "tick to run again or compare"}</span>)}
				{ticks && ticks.max != null && ticks.picked.length >= ticks.max && <span className="basis-full text-right text-nano text-ink-600" data-compare-max>Compare takes up to {ticks.max} {L.many("version")} at a time.</span>}
			</div>
			{action}
		</section>
	);
}

/** The answer's shape while its rows are read: the same line heights as AnswerTable. */
function AnswerPlaceholder({ rows }: { rows: number }) {
	return (
		<section aria-label="Reading the answer" aria-busy="true" className="space-y-2" data-answer-placeholder="">
			<div className="py-0.5"><div className="h-4 w-2/3 rounded lumen-skeleton" /></div>
			<div className="space-y-0">
				<div className="h-5" />
				{Array.from({ length: Math.min(rows, 12) }, (_, i) => (
					<div key={i} className="flex items-center justify-between border-t border-ink-100 py-1">
						<div className="h-3.5 w-24 rounded lumen-skeleton" /><div className="h-3.5 w-16 rounded lumen-skeleton" />
					</div>
				))}
			</div>
			<div className="h-4" />
		</section>
	);
}

/** The grid itself, from a computed Evidence (the gallery renders it from fixtures). */
export function EvidenceTable({ ev, onPick, picked, action, words: L = NORMAL_WORDS }: {
	words?: AppWords;
	ev: Evidence;
	onPick?: (version: string) => void;
	picked?: string | null;
	/** The "ready for the next step" button, under the grid. */
	action?: React.ReactNode;
}) {
	const [all, setAll] = useState(false);
	const rows = all ? ev.versions : ev.versions.slice(0, SHOWN);
	const best = bestWords(ev, L);
	const one = ev.steps.length === 1;
	const stops = stopReasons(ev);
	return (
		<section aria-label={`Each ${L.one("version")}, step by step`} className="space-y-1.5" data-evidence="">
			<h3 className="eyebrow">Each {L.one("version")}, step by step</h3>
			<div className="overflow-x-auto overscroll-x-contain">
				<table className="w-full border-separate border-spacing-0 text-caption">
					<thead>
						<tr>
							<th scope="col" className="sticky left-0 z-[1] bg-card px-1 pb-1 text-left align-bottom text-micro font-medium text-ink-600">{L.One("version")}</th>
							{ev.steps.map((s) => (
								<th key={s.step} scope="col" title={s.gateText} className="min-w-[4.5rem] px-1 pb-1 text-left align-bottom font-medium">
									<div className="text-micro leading-tight text-ink-800">{one ? s.metricLabel || s.label : s.label}</div>
									{!one && <div className="text-nano font-normal leading-tight text-ink-600">{stepPassWords(s) || (s.gated ? "has a pass rule" : s.metricLabel || "measures")}</div>}
									{/* What its numbers are: "✗ 0.448" alone read as a good score that failed. */}
									{!one && s.gated && !s.flag && s.metricLabel && <div className="max-w-[8rem] truncate text-nano font-normal leading-tight text-ink-600" title={s.metricLabel}>{s.metricLabel}</div>}
									{one && !s.higherIsBetter && <div className="text-nano font-normal text-ink-600">lower is better</div>}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((v) => {
							const cells = ev.cells.get(v.id)!;
							const on = picked === v.id;
							return (
								<tr key={v.id} className={cn("group", on && "[&>*]:bg-plum-50")}>
									{/* Two lines of the whole name: cut to one line, six versions read
									    "Time-series m…" alike (2026-11-29). */}
									<th scope="row" className="sticky left-0 z-[1] w-[9rem] min-w-[7.5rem] max-w-[9rem] border-t border-ink-100 bg-card px-1 py-1 text-left align-top font-normal group-hover:bg-ink-50">
										<button type="button" onClick={() => onPick?.(v.id)} disabled={!onPick} aria-pressed={on}
											className={cn("line-clamp-2 w-full break-words text-left font-medium leading-snug text-ink-900", onPick && "hover:underline")} title={v.label}>{v.label}</button>
									</th>
									{ev.steps.map((s) => {
										const c = cells.get(s.step)!;
										const isBest = ev.best?.version === v.id && ev.best.step === s.step;
										const words = cellWords(c, s) + (isBest ? " — the best so far" : "");
										return (
											<td key={s.step} title={words} aria-label={words} className={cn("border-t border-ink-100 px-1 py-1 group-hover:bg-ink-50", isBest && "bg-gold-100")}>
												<span className="flex items-center gap-1">
													<Mark state={c.state} />
													<span className={cn("truncate tabular-nums", c.state === "failed" ? "text-brick-700" : c.state === "not run" || c.state === "running" ? "text-ink-600" : "text-ink-900", isBest && "font-semibold text-gold-800")}>
														{c.state === "running" ? "running" : c.state === "not run" ? "" : cellValue(c, s)}
													</span>
												</span>
											</td>
										);
									})}
								</tr>
							);
						})}
					</tbody>
					<tfoot>
						<tr>
							<td className="sticky left-0 z-[1] border-t border-ink-200 bg-card px-1 pt-1 align-top text-nano text-ink-600">{one ? "In all" : "Each step"}</td>
							{ev.steps.map((s) => <td key={s.step} className="border-t border-ink-200 px-1 pt-1 align-top text-nano leading-tight tabular-nums text-ink-600">{stepFootWords(s, ev.fromState)}</td>)}
						</tr>
					</tfoot>
				</table>
			</div>
			{ev.versions.length > SHOWN && (
				<button type="button" onClick={() => setAll((x) => !x)} className="text-micro text-ink-700 hover:text-ink-900 hover:underline">
					{all ? "Show fewer" : `Show all ${ev.versions.length} ${L.many("version")}`}
				</button>
			)}
			{best && <p className="text-micro text-ink-700">{best}</p>}
			{stops.length > 0 && (
				<div className="text-micro text-ink-700" data-stop-reasons>
					<div className="font-medium text-ink-800">Why they stopped</div>
					<ul className="mt-0.5 space-y-0.5">{stops.map((t) => <li key={t}>{t}</li>)}</ul>
				</div>
			)}
			{ev.unplaced > 0 && (
				<p className="text-micro text-ink-600">
					{ev.unplaced} result{ev.unplaced === 1 ? " isn't" : "s aren't"} shown — they name no step this {L.one("workflow")} has: {ev.unplacedNames.slice(0, 4).join("; ")}{ev.unplacedNames.length > 4 ? ` and ${ev.unplacedNames.length - 4} more` : ""}.
				</p>
			)}
			{action}
		</section>
	);
}

// Read the batch back from the app's queue until every run has finished
// (the same pattern as RunVersions).
function useBatch(app: string, sent: { intents: string[]; labels: string[] } | null, onFinished: () => void): BatchProgress | null {
	const L = useAppWords(app);
	const [prog, setProg] = useState<BatchProgress | null>(null);
	const finished = useRef(onFinished);
	finished.current = onFinished;
	useEffect(() => {
		if (!sent) { setProg(null); return; }
		let stop = false, timer = 0;
		const t0 = Date.now();
		setProg(batchProgress([], sent.intents, sent.labels, undefined, undefined, L));
		const tick = async () => {
			try {
				const q = await me.appQueue(app);
				if (stop) return;
				const p = batchProgress((q.rows || []) as QueueRow[], sent.intents, sent.labels, undefined, undefined, L);
				setProg(p);
				if (p.finished) {
					window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["experiments", "runs"] } }));
					finished.current();
					return;
				}
			} catch { /* keep polling; one failed read isn't the answer */ }
			if (!stop && Date.now() - t0 < 30 * 60_000) timer = window.setTimeout(tick, 2500);
		};
		timer = window.setTimeout(tick, 1200);
		return () => { stop = true; window.clearTimeout(timer); };
	}, [app, sent, L]);
	return prog;
}

/** "Run the N ready versions through <step>": one queued run per version,
 *  attributed to the experiment — the same request RunVersions sends. */
function RunReady({ app, e, next, rows, steps }: { app: string; e: MeExperiment; next?: EvidenceNext; rows?: MeExperimentRow[] | null; steps?: EvidenceStepSpec[] }) {
	const L = useAppWords(app);
	const usage = useAppUsage(app);
	// Priced like RunVersions' press: what THIS step usually costs per version
	// (earlier steps are reused — from_step), against the app's budget.
	const press = next ? pressWords({
		runs: next.versions.length,
		estimate: estimateThrough(rows, (steps || []).filter((s) => s.step === next.step), next.step),
		usage, through: humanId(next.step), words: L,
	}) : null;
	const [busy, setBusy] = useState(false);
	const [sent, setSent] = useState<{ intents: string[]; labels: string[] } | null>(null);
	const [chat, setChat] = useState(false);
	const [over, setOver] = useState(false);
	const [err, setErr] = useState<string | null>(null);
	const prog = useBatch(app, sent, () => setOver(true));
	const loop = experimentLoop(e);
	// Stays mounted while its batch runs, even once no version is waiting.
	if (!loop || (!next && !sent && !chat)) return null;
	const go = async () => {
		if (!next) return;
		setErr(null);
		setOver(false);
		if (e.dispatch?.ask) {
			askOrStash({
				prompt: `Run ${next.versions.join(", ")} of the "${experimentLabel(e)}" experiment on ${app} through ${next.label} with dispatch_experiment_arm. ${e.dispatch.ask} Ask me for anything you don't know, then queue them.`,
				context: { page: "research", app, loop },
			});
			setChat(true);
			return;
		}
		setBusy(true);
		try {
			const arms = new Map((e.arms || []).map((a) => [String(a.id), a]));
			const intents: string[] = [];
			for (const id of next.versions) {
				const { id: _id, description: _d, ...overrides } = (arms.get(id) || { id }) as Record<string, unknown>;
				// Through THIS step, not the whole chain: the steps after it wait
				// for their own press (until_step — the engine holds them). And
				// FROM this step: the steps the version already passed with the same
				// inputs and code are reused, not run again (from_step, LumidOS
				// scheduler v0.4.134; quant re-ran 6 + 9 min a version before it).
				const r = await me.enqueueRuns(app, loop, { variants: [{ ...overrides, arm: id }], branch_label: id, priority: 50, experiment_id: e.id, args: { from_step: next.step, until_step: next.step } });
				intents.push(r.intent_id);
			}
			setSent({ intents, labels: next.labels });
			Promise.all(intents.map((i) => waitForIntent(i, { timeoutMs: 90_000 }).catch(() => null))).then((rs) => {
				const refused = rs.map((r) => (r?.result || {}) as Record<string, unknown>).filter((o) => o.ok === false);
				if (!refused.length) return;
				setErr(String(refused[0].error || `The scheduler could not queue every ${L.one("run")}.`));
				// Every run refused: nothing is queued, so the "queued" batch goes.
				if (refused.length === intents.length) setSent(null);
			});
		} catch (ex) {
			setErr(ex instanceof Error ? ex.message : String(ex));
		} finally {
			setBusy(false);
		}
	};
	const running = !!sent && !over;
	return (
		<div className="min-w-0 space-y-1 pt-0.5">
			<Button size="sm" variant="secondary" onClick={go} disabled={busy || running || chat || !next || !!press?.blocked} className="h-auto min-h-8 whitespace-normal py-1 text-left text-caption">
				<Play className="h-3.5 w-3.5 flex-shrink-0" /> {busy ? "Queuing…" : running ? "Running…" : next ? nextWords(next, L) : "Nothing else is ready"}
			</Button>
			{press && press.text.includes("about") && !running && (
				<p className={cn("text-micro", press.blocked ? "text-brick-700" : "text-ink-700")}>{press.text}</p>
			)}
			{prog && <p className={cn("text-micro", prog.finished && prog.failed ? "text-brick-700" : prog.finished ? "text-gold-700" : "text-ink-700")} role="status">{prog.text}</p>}
			{chat && <p className="text-caption text-ink-700" role="status">Handed to the chat — it needs a detail only you can give.</p>}
			{err && <p className="text-caption text-brick-700" role="alert">{sent ? "Couldn\u2019t queue every " + L.one("run") + ": " : "Couldn\u2019t queue: "}{err}</p>}
		</div>
	);
}

/** The grid for one experiment: reads its results and the app's queue. Renders
 *  nothing until some result lands in a step. */
export default function EvidenceGrid({ app, e, steps, quietStages, onPickVersion, pickedVersion, compact, foot, runFailed, compare, limits }: {
	/** The goal's limits (lib/evidence limitsOf): a version over one is marked, never ranked. */
	limits?: GoalLimit[];
	/** Compact only: tick versions in the table to compare them. */
	compare?: AnswerCompare;
	/** Compact only: versions whose latest run failed before a result, with its reason. */
	runFailed?: ReadonlyMap<string, string>;
	/** One answer instead of the step-by-step grid (the experiment panel). */
	compact?: boolean;
	/** Compact only: right of the run count. */
	foot?: React.ReactNode;
	app: string; e: MeExperiment;
	/** The feedback steps of its workflow (lib/evidence experimentSteps). */
	steps: EvidenceStepSpec[];
	/** Its service steps before the measurement: shown on each run, not columns here. */
	quietStages?: string[];
	onPickVersion?: (version: string) => void; pickedVersion?: string | null;
}) {
	const L = useAppWords(app);
	// The rows are the panel's shared, kept read (hooks/useExperimentRows), so a
	// revisit shows the answer at once instead of popping it in.
	const rows = useExperimentRows(app, e.id);
	const [running, setRunning] = useState<Set<string>>(() => new Set());
	const load = useCallback((maxAgeMs?: number) => {
		let live = true;
		queueSoon(app, maxAgeMs).then((q) => { if (live) setRunning(runningVersions((q.rows || []) as QueueRow[], e.id)); }).catch(() => {});
		return () => { live = false; };
	}, [app, e.id]);
	// On mount a queue read from a moment ago (the hover warm-up) will do; after a studio event it must be fresh.
	useEffect(() => load(), [load]);
	useStudioRefetch(["experiments", "runs"], () => { load(0); });
	// While versions are in flight (compact panel only): each one's place in a service's line.
	const loop = experimentLoop(e);
	const gpuOf = useMemo(() => new Map((e.arms || []).flatMap((a) => { const g = gpuOfArm(a as Record<string, unknown>); return g ? [[String(a.id), g] as [string, string]] : []; })), [e.arms]);
	const lines = useVersionLines(app, e.id, loop ? [loop] : [], versionsOf(e).map((v) => v.id), !!compact && running.size > 0, setRunning, gpuOf);
	const metric = e.metric?.name || e.metric_name;
	const hib = !(e.higher_is_better === false || e.metric?.higher_is_better === false);
	const ev = useMemo(() => rows && evidenceOf({
		steps, rows, running, metric, higherIsBetter: hib,
		...(quietStages?.length ? { quietStages: new Set(quietStages) } : {}),
		...(limits?.length ? { limits } : {}),
		versions: versionsOf(e).map((v) => ({ id: v.id, label: v.label })),
		aggregates: e.comparable === false ? undefined : e.variants ?? undefined,
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}), [rows, running, steps, metric, hib, e.id, e.arms, e.variants, quietStages?.join(","), JSON.stringify(limits ?? [])]);
	// Still reading, with results to show: hold the answer's place (its line, a
	// row per version, the foot) so nothing under it jumps when it lands.
	if (!rows && compact && versionsOf(e).some((v) => v.n > 0)) return <AnswerPlaceholder rows={versionsOf(e).length} />;
	if (!ev || ev.steps.every((s) => s.runs === 0)) return null;
	const done = !!e.status && /concluded|done|archived|closed/i.test(e.status);
	if (compact) {
		return <AnswerTable words={L} experiment={e.id} ev={ev} decided={!!e.criteria_met && e.comparable !== false} onPick={onPickVersion} picked={pickedVersion} foot={foot} runFailed={runFailed} lines={lines} compare={compare}
			action={done ? null : <RunReady app={app} e={e} next={ev.next[0]} rows={rows} steps={steps} />} />;
	}
	return (
		<EvidenceTable words={L} ev={ev} onPick={onPickVersion} picked={pickedVersion}
			action={done ? null : <RunReady app={app} e={e} next={ev.next[0]} rows={rows} steps={steps} />} />
	);
}
