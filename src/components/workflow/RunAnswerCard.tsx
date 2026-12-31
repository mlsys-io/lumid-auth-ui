// RunAnswerCard — the top of the run page: did it work, what did it find, and
// if not, why — before any step, log or JSON. ONE verdict per run page: the
// header chip, this card and the step timeline all say the same outcome.
//
//   Succeeded in 4s · Meets every performance constraint
//   [Energy 0.37 J per token] [TTFT p99 364.5 ms] [Completion rate 100%] …
//
//   Didn't run · Not measured on a GPU: your daily budget … · Try again after 4:24 PM
//   Stopped after Simulate · Missed TTFT p99 (2,173.1 ms > 2,000 ms); Sandbox held (not run)
//   Failed after 1m 02s · Server error (HTTP 500)       [Diagnose in chat]
//
// Pure logic in lib/run-answer.ts, lib/run-agreement.ts and lib/run-tables.ts
// (tested against real cycles).

import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Ban, Check, CheckCircle2, ChevronRight, CircleDashed, MessagesSquare, PauseCircle, X } from "lucide-react";
import type { MeCycleDetail, MeCycleListItem } from "@/api/me";
import {
	runAnswer, runMetrics, primaryMetricKey, primaryHigherIsBetter, runExperiment, vsUsual, fmtMetricValue, runLimits, measuredOn,
	runGate, gateBasis, gateWords, gateMissing, beforeAfter, isCountKey, likeRuns, argsKey,
} from "@/lib/run-answer";
import { exerciseOfRun, goalLimitRows, goalLimitsHeadline, limitMetricKeys, ownLimitsLabel, ownLimitsTitle } from "@/lib/goal-limits";
import { metricExplain } from "@/lib/run-words";
import { runTables, visibleRows, type RunTable } from "@/lib/run-tables";
import { humanId } from "@/lib/research-map";
import MetricReveal from "@/components/workflow/MetricReveal";
import { triageFailure } from "@/lib/failure-triage";
import { runAgreement, runUsage, nothingMeasured } from "@/lib/run-agreement";
import { runDiscardTarget } from "@/lib/discard";
import { isSpendKey, checklistWords, runChecklist, runMetricLabels, runReason, splitTiles } from "@/lib/run-lead";
import { DiscardRun } from "@/components/research/DiscardResults";
import { useRunContext, type RunContext } from "@/hooks/useRunContext";
import { cn } from "@/lib/utils";
import { beforeInstall } from "@/lib/this-install";
import { useInstalledAt } from "@/hooks/useInstalledAt";
import { WorkingDots } from "@/components/activity/ActivityView";

function keyMetricOf(c: MeCycleListItem, name: string): number | undefined {
	const km = c.key_metric;
	if (typeof km === "number") return km;
	if (km && typeof km === "object" && typeof km.value === "number" && (!km.name || km.name === name || km.name === "objective")) return km.value;
	return undefined;
}

function ShowAll({ hidden, total, open, onToggle }: { hidden: number; total: number; open: boolean; onToggle: () => void }) {
	if (!hidden && !open) return null;
	return (
		<button type="button" onClick={onToggle} aria-expanded={open}
			className="mt-1 text-micro text-ink-700 hover:text-ink-900 underline decoration-dotted">
			{open ? "Show fewer" : `Show all ${total}`}
		</button>
	);
}

function RowsTable({ t }: { t: RunTable }) {
	const [all, setAll] = useState(false);
	const v = visibleRows(t.rows, all);
	return (
		<div data-testid="run-table" data-key={t.key}>
			<div className="eyebrow text-ink-600 mb-1">{t.title}</div>
			<div className="overflow-x-auto">
				{/* As wide as its columns need; the card scrolls it sideways rather
				    than squeezing every cell into a word per line. */}
				<table className="min-w-full w-max text-caption tabular-nums">
					<thead>
						<tr className="text-left text-micro text-ink-600">
							{t.columns.map((c) => <th key={c.key} title={metricExplain(c.key) ?? c.key} className={cn("py-0.5 pr-3 font-medium whitespace-nowrap", c.numeric && "text-right")}>{c.label}</th>)}
						</tr>
					</thead>
					<tbody>
						{v.rows.map((r, i) => (
							<tr key={i} className="border-t border-ink-100 text-ink-800">
								{r.map((cell, j) => <td key={j} className={cn("py-0.5 pr-3 align-top", t.columns[j].numeric && "text-right", cell.length > 28 ? "min-w-[12rem] max-w-[18rem]" : "whitespace-nowrap", j === 0 && "font-medium text-ink-900")}>{cell}</td>)}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<ShowAll hidden={v.hidden} total={t.rows.length} open={all} onToggle={() => setAll((x) => !x)} />
		</div>
	);
}

export default function RunAnswerCard({ app, loop, runId, detail, listRow, cycles, durationS, context }: {
	app: string; loop: string; runId: string;
	detail: MeCycleDetail | null;
	listRow?: MeCycleListItem | null;
	cycles: MeCycleListItem[];
	durationS?: number;
	/** The app's experiments and gates; fetched when not given (the gallery gives it). */
	context?: RunContext | null;
}) {
	const [showRaw, setShowRaw] = useState(false);
	const [allAgree, setAllAgree] = useState(false);
	const [allTiles, setAllTiles] = useState(false);
	const fetched = useRunContext(app, context !== undefined);
	const ctx = context !== undefined ? context : fetched;
	const specGate = ctx?.gates[loop] ?? null;
	const a = runAnswer(detail, { ok: listRow?.ok, running: listRow?.running, durationS, specGate });
	const done = a.tone === "ok" || a.tone === "stopped";
	const experiment = runExperiment(detail, ctx?.experiments);
	const limits = a.tone === "running" ? [] : runLimits(detail);
	const hasCalibrated = limits.some((l) => l.calibrated);
	const gate = runGate(detail, specGate);
	const basis = gateBasis(gate);
	const gateGap = a.tone === "stopped" ? gateMissing(detail) : null;
	const where = measuredOn(detail);
	const cost = a.tone === "running" ? null : runUsage(detail);
	const agreeRaw = done || a.tone === "not_run" ? runAgreement(detail) : null;
	// A table where every measured cell says "not measured" repeats the headline.
	const agree = agreeRaw && !nothingMeasured(agreeRaw) ? agreeRaw : null;
	const agreeRows = agree ? visibleRows(agree.rows, allAgree) : null;
	// The goal's limits (not the measuring service's own): its limit metrics lead the numbers, and met or over is said (round 15).
	const goalLimits = ctx?.limits?.[loop];
	const goalKeys = limitMetricKeys(goalLimits);
	// The exercise this run was given (its `task` input), so the service's own yes/no says whose limits (round 15).
	const exercise = exerciseOfRun(detail?.summary);
	// Every number the run reports, the first six shown and the rest one press away: a cap of 6 dropped a
	// grader's sixth check (PA6) without a word (2026-12-20, onboarding pass).
	// Spend (`llm` = model dollars, `*_usd`, tokens, calls) is not a result: it is said in "What it cost" and listed in
	// Details → Every number, never as a bare "LLM 0.0074" tile — unless it IS what the run is scored on.
	const scoredOn = primaryMetricKey(detail, experiment);
	const allMetrics = (done ? runMetrics(detail, 200, experiment, goalKeys) : a.tone === "failed" || a.tone === "not_run" ? runMetrics(detail, 200, experiment).filter((m) => m.value !== 0) : [])
		.filter((m) => m.key === scoredOn || !isSpendKey(m.key));
	const tiles = splitTiles(allMetrics);
	const metrics = allTiles ? allMetrics : tiles.shown;
	const readable = runMetricLabels(detail);
	const goalRows = done ? goalLimitRows(goalLimits, Object.fromEntries(runMetrics(detail, 200).map((m) => [m.key, m.value]))) : [];
	const goalHead = goalLimitsHeadline(goalRows);
	const pairs = a.tone === "running" || a.tone === "failed" ? [] : beforeAfter(detail);
	// A run that didn't run measured nothing: its per-item rows are predictions only.
	const tables = a.tone === "running" || a.tone === "not_run" ? [] : runTables(detail);
	const primary = primaryMetricKey(detail, experiment);
	const hib = primaryHigherIsBetter(detail, experiment);
	// The grader's own sentence for the score, and a check run's ✓ / ✗ lines: first, not in Details (#8, #14).
	const reason = done || a.tone === "failed" ? runReason(detail, primary) : null;
	const checks = a.tone === "running" ? [] : runChecklist(detail);
	// History is like with like (lib/run-answer likeRuns): the same version, code and inputs, never every case's
	// mix ("-85% vs usual" on My case was against other cases, 2026-12-20), and never for a count: "+133% vs usual"
	// on "N designs" says nothing about how the run did.
	const self: MeCycleListItem = listRow ?? cycles.find((c) => c.ts === runId) ?? { ts: runId };
	// Only runs of the same install (lib/this-install): a deleted copy's runs keep the app's name but not its inputs.
	const installed = useInstalledAt(app);
	const sameInstall = cycles.filter((c) => beforeInstall(c.ts, installed) === beforeInstall(runId, installed));
	const history = likeRuns(sameInstall, { ...self, ts: runId });
	const sameInputs = argsKey(self.args) != null;
	const usual = (() => {
		if (!primary || !done || isCountKey(primary)) return null;
		const p = allMetrics.find((m) => m.key === primary);
		if (!p) return null;
		const others = history.filter((c) => c.ok).map((c) => keyMetricOf(c, primary)).filter((v): v is number => v != null);
		return vsUsual(p.value, others, hib, (v) => fmtMetricValue(v, p.unit, p.key));
	})();
	const reveal = (() => {
		if (!primary || !usual || !done) return null;
		const p = allMetrics.find((m) => m.key === primary);
		if (!p) return null;
		// This run among its like runs, in run order (the list is newest first).
		const mine = [...history, { ts: runId, ok: true } as (typeof history)[number]].sort((a2, b2) => (a2.ts < b2.ts ? 1 : -1));
		const values = mine.reverse()
			.map((c) => ({ ts: c.ts, v: c.ts === runId ? p.value : (c.ok ? keyMetricOf(c, primary) : undefined) }))
			.filter((x): x is { ts: string; v: number } => x.v != null)
			.slice(-24);
		const sorted = values.filter((x) => x.ts !== runId).map((x) => x.v).sort((a2, b2) => a2 - b2);
		if (sorted.length < 3) return null;
		return { values, currentTs: runId, usual: sorted[Math.floor(sorted.length / 2)], delta: usual.text, better: usual.better, sameInputs,
			format: (v: number) => fmtMetricValue(v, p.unit, p.key) };
	})();
	const t = a.tone === "failed" ? triageFailure(a.raw || a.sentence, app, loop, runId) : null;
	// The generic triage ("Run failed — hasn't recovered yet") repeats the
	// headline; only a SPECIFIC triage (Connect Google, quota…) adds a fact.
	const triageAddsFact = t && t.kind !== "unknown";

	if (a.tone === "unknown" && !detail) return null;
	const warn = a.tone === "not_run" || a.tone === "stopped";
	const Icon = a.tone === "failed" ? AlertTriangle : a.tone === "ok" ? CheckCircle2 : a.tone === "not_run" || a.tone === "cancelled" ? Ban : a.tone === "stopped" ? PauseCircle : CircleDashed;
	const quiet = a.tone === "cancelled";
	const expName = experiment ? (experiment.title || humanId(experiment.id)) : null;

	return (
		<section aria-label="What this run did" data-tone={a.tone}
			className={cn("rounded-lg border px-3 py-2.5 space-y-2",
				a.tone === "failed" ? "border-brick-200 bg-brick-50/60" : a.tone === "ok" ? "border-gold-200 bg-gold-50/50" : warn ? "border-ember-200 bg-ember-50/50" : quiet ? "border-ink-200 bg-ink-50/60" : "border-lagoon-200 bg-lagoon-50/50")}>
			<div className="flex items-start gap-2">
				<Icon className={cn("w-4 h-4 mt-0.5 flex-shrink-0", a.tone === "failed" ? "text-brick-600" : a.tone === "ok" ? "text-gold-600" : warn ? "text-ember-600" : quiet ? "text-ink-600" : "text-lagoon-600")} aria-hidden />
				<div className="min-w-0 flex-1">
					<div className="text-body font-semibold text-ink-900">
						{a.tone === "running" ? <><span className="lumen-shine">Running</span><WorkingDots /></> : goalHead?.tone === "over" && a.tone === "ok" ? `${a.headline.replace(/^Succeeded/, "Finished")}, over your goal's limit` : a.headline}
					</div>
					{a.sentence && (
						<div className={cn("text-meta leading-snug", a.tone === "failed" ? "text-brick-800" : "text-ink-700")}>{a.sentence}</div>
					)}
					{a.retry && <div className="text-caption font-medium text-ember-700 mt-0.5" data-testid="run-retry">{a.retry}</div>}
					{triageAddsFact && <div className="text-caption text-ink-700 mt-0.5">{t!.explanation}</div>}
				</div>
				{t?.cta && (t.cta.to ? (
					<Link to={t.cta.to} className="inline-flex items-center gap-1 px-2.5 py-1 text-micro font-medium rounded-lg bg-brick-600 text-white hover:bg-brick-700 flex-shrink-0">
						{t.cta.label} <ArrowRight className="w-3 h-3" />
					</Link>
				) : (
					<button type="button"
						onClick={() => window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt: t.cta!.ask, context: { app, loop, cycle: { app, loop, ts: runId } } } }))}
						className="inline-flex items-center gap-1 px-2.5 py-1 text-micro font-medium rounded-lg bg-brick-600 text-white hover:bg-brick-700 flex-shrink-0">
						<MessagesSquare className="w-3 h-3" /> {t.cta.label}
					</button>
				))}
			</div>

			{reason && reason.text !== a.sentence && (
				<p className="text-meta leading-snug text-ink-800" data-run-reason data-stage={reason.stage}>{reason.text}</p>
			)}
			{checks.length > 0 && (
				<div data-run-checks>
					<div className="eyebrow mb-1 text-ink-600">{checklistWords(checks)}</div>
					<ul className="space-y-0.5">
						{checks.map((c, i) => (
							<li key={i} className="flex items-start gap-1.5 text-caption text-ink-800" data-check-ok={c.ok ? "1" : "0"}>
								{c.ok ? <Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gold-700" strokeWidth={3} aria-label="passed" />
									: <X className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-brick-700" strokeWidth={3} aria-label="failed" />}
								<span className="min-w-0">{c.text}</span>
							</li>
						))}
					</ul>
				</div>
			)}
			{goalHead && (
				<div data-testid="goal-limits" data-tone={goalHead.tone}>
					<div className="eyebrow text-ink-600 mb-1">Your goal&apos;s limits</div>
					<p className={cn("text-meta font-medium", goalHead.tone === "over" ? "text-brick-700" : goalHead.tone === "ok" ? "text-gold-700" : "text-ink-700")}>{goalHead.text}</p>
					<ul className="mt-1 space-y-0.5">
						{goalRows.map((r) => (
							<li key={r.metric} className="flex items-center gap-2 text-caption">
								<span className="font-medium text-ink-900">{r.label}</span>
								<span className="text-ink-600">{r.rule}</span>
								<span className="ml-auto tabular-nums text-ink-800">{r.observed}</span>
								<span className="w-20 text-right"><MetWord met={r.met} no="over limit" /></span>
							</li>
						))}
					</ul>
				</div>
			)}

			{/* What it was held to comes before the numbers: the limits, met or missed —
			    raw and calibrated side by side when the run reports both. */}
			{limits.length > 0 && (
				<div data-testid="run-limits">
					<div className="eyebrow text-ink-600 mb-1">{goalHead ? "The measurement's own limits" : "Limits"}</div>
					{hasCalibrated ? (
						<div className="overflow-x-auto">
							<table className="w-full text-caption tabular-nums">
								<thead>
									<tr className="text-left text-micro text-ink-600">
										<th className="py-0.5 pr-2 font-medium">Limit</th>
										<th className="py-0.5 pr-2 font-medium text-right">Raw{basis === "raw" ? " (gate)" : ""}</th>
										<th className="py-0.5 font-medium text-right">Calibrated{basis === "calibrated" ? " (gate)" : ""}</th>
									</tr>
								</thead>
								<tbody>
									{limits.map((l) => (
										<tr key={l.label} className="border-t border-ink-100">
											<td className="py-0.5 pr-2"><span className="font-medium text-ink-900">{l.label}</span> <span className="text-ink-600">{l.rule}</span></td>
											<td className={cn("py-0.5 pr-2 text-right whitespace-nowrap", basis === "calibrated" ? "text-ink-600" : "text-ink-800")}>
												{l.observed} <MetWord met={l.met} />
											</td>
											<td className={cn("py-0.5 text-right whitespace-nowrap", basis === "raw" ? "text-ink-600" : "text-ink-800")}>
												{l.calibrated ? <>{l.calibrated.observed} <MetWord met={l.calibrated.met} /></> : "—"}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					) : (
						<ul className="space-y-0.5">
							{limits.map((l) => (
								<li key={l.label} className="flex items-center gap-2 text-caption">
									<span className="font-medium text-ink-900">{l.label}</span>
									<span className="text-ink-600">{l.rule}</span>
									<span className="ml-auto tabular-nums text-ink-800">{l.observed}</span>
									<span className="w-14 text-right"><MetWord met={l.met} /></span>
								</li>
							))}
						</ul>
					)}
					{gate && (
						<div className="text-micro text-ink-600 mt-1" data-testid="run-gate">
							Gate: {gateWords(gate)}{hasCalibrated && basis ? ` — it checks the ${basis} numbers` : ""}
							{gateGap && <span className="block text-ember-700">{gateGap.words}.</span>}
						</div>
					)}
				</div>
			)}
			{metrics.length > 0 && (
				<dl className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-1.5">
					{metrics.map((m) => {
						const isPrimary = m.key === primary;
						return (
							<div key={m.key} title={metricExplain(m.key) ?? m.key}
								className={cn("rounded-md border bg-card px-2 py-1.5 min-w-0", isPrimary ? "border-gold-300" : "border-ink-200")}>
								<dt className="text-micro text-ink-600 leading-tight" title={ownLimitsTitle(m.key, exercise, goalLimits)}>{ownLimitsLabel(m.key, exercise, goalLimits) ?? m.label}{readable[m.key.toLowerCase()] && <span className="text-ink-700" data-metric-name> · {readable[m.key.toLowerCase()]}</span>}</dt>
								<dd className={cn("tabular-nums text-ink-900 break-words", isPrimary ? "text-read font-semibold" : "text-meta font-medium")}>{m.text}</dd>
								{isPrimary && expName && m.key === experiment?.metric?.name && (
									<dd className="text-micro text-ink-600 leading-tight" data-testid="run-experiment-metric">Experiment: {expName} · {hib ? "higher" : "lower"} is better</dd>
								)}
								{isPrimary && usual && (
									<dd className={cn("text-micro font-medium value-pop", usual.better ? "text-gold-700" : "text-brick-700")}>{usual.text}</dd>
								)}
							</div>
						);
					})}
				</dl>
			)}
			{tiles.more.length > 0 && (
				<button type="button" onClick={() => setAllTiles((v) => !v)} aria-expanded={allTiles} data-more-metrics
					className="text-micro text-ink-700 underline decoration-dotted hover:text-ink-900">
					{allTiles ? "Show fewer numbers" : `${tiles.more.length} more number${tiles.more.length === 1 ? "" : "s"}`}
				</button>
			)}
			{/* The key number against this version's last runs: draws in, then the delta pops. */}
			{/* The key number against this version's last runs: draws in, then the delta pops. */}
			{reveal && <MetricReveal {...reveal} />}
			{where && <div className="text-caption text-ink-700"><span className="text-ink-600">Measured on: </span>{where}</div>}
			{cost && <div className="text-caption text-ink-700" data-testid="run-cost"><span className="text-ink-600">What it cost: </span>{cost.words}</div>}
			{pairs.length > 0 && (
				<ul className="space-y-0.5" data-testid="run-before-after">
					{pairs.map((p) => (
						<li key={p.key} className="text-caption">
							<span className="font-medium text-ink-900">{p.label}</span>{" "}
							<span className={cn("tabular-nums", p.better === false ? "text-brick-700" : p.better ? "text-gold-700" : "text-ink-700")}>{p.text}</span>
						</li>
					))}
				</ul>
			)}
			{agree && agreeRows && (
				<div data-testid="run-agreement">
					<div className="eyebrow text-ink-600 mb-1">{agree.firstLabel} vs {agree.secondLabel.toLowerCase()}</div>
					<div className="text-caption text-ink-700 mb-1">{agree.headline}</div>
					<div className="overflow-x-auto">
						<table className="w-full text-caption tabular-nums">
							<thead>
								<tr className="text-left text-micro text-ink-600">
									<th className="py-0.5 pr-2 font-medium">Number</th>
									<th className="py-0.5 pr-2 font-medium">{agree.firstLabel}</th>
									<th className="py-0.5 pr-2 font-medium">{agree.secondLabel}</th>
									<th className="py-0.5 font-medium text-right">Gap</th>
								</tr>
							</thead>
							<tbody>
								{agreeRows.rows.map((r) => (
									<tr key={r.metric} className="border-t border-ink-100 text-ink-800">
										<td className="py-0.5 pr-2">{r.metric}</td><td className="py-0.5 pr-2">{r.first}</td>
										<td className="py-0.5 pr-2 font-medium text-ink-900">{r.second}</td><td className="py-0.5 text-right">{r.gap}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<ShowAll hidden={agreeRows.hidden} total={agree.rows.length} open={allAgree} onToggle={() => setAllAgree((x) => !x)} />
				</div>
			)}

			{/* Every per-item list the run returned (workloads, resamples, models, factors). */}
			{tables.map((tb) => <RowsTable key={tb.key} t={tb} />)}
			{/* Last, on its own row: a quiet control, not part of the result. A run
			    that didn't run has no results to discard. */}
			{a.tone !== "running" && a.tone !== "not_run" && (() => { const tgt = runDiscardTarget(detail); return tgt ? <div className="border-t border-ink-100 pt-2"><DiscardRun app={app} target={tgt} /></div> : null; })()}

			{a.raw && (
				<div>
					<button type="button" onClick={() => setShowRaw((v) => !v)} aria-expanded={showRaw}
						className="inline-flex items-center gap-1 text-micro text-ink-600 hover:text-ink-900">
						<ChevronRight className={cn("w-3 h-3 transition-transform", showRaw && "rotate-90")} /> {showRaw ? "Hide" : "Show"} the raw error
					</button>
					{showRaw && (
						<pre className="mt-1 max-h-40 overflow-auto rounded-md border border-brick-200 bg-card p-2 text-micro font-mono text-ink-800 whitespace-pre-wrap break-all">{a.raw}</pre>
					)}
				</div>
			)}
		</section>
	);
}

function MetWord({ met, no = "missed" }: { met: boolean | null; no?: string }) {
	return (
		<span className={cn("text-micro font-medium", met === true ? "text-gold-700" : met === false ? "text-brick-700" : "text-ink-600")}>
			{met === true ? "met" : met === false ? no : "—"}
		</span>
	);
}
