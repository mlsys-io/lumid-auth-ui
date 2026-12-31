// /studio/runs/:run_id — Airflow-style run drill-down (W1).
//
// Layout:
//   Header     — workflow · state · timing · cost (W4 fills cost in)
//   DAG        — RunDagCanvas, click a step → side panel with logs + error
//   Timeline   — strip beneath the DAG showing per-step start/end bars
//   Actions    — Re-run · Mark succeeded · Mark failed (Airflow idiom)
//
// Source-of-truth differs per kind: scheduled runs read cycle_dir
// artifacts (step_log.json, summary.json, step_errors.json); visual
// runs read the n8n execution payload.

import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { parseScheduledRunId, runPath } from "@/lib/run-routes";
import { Activity, ArrowLeft, Play, Check, X } from "lucide-react";
import { toast } from "sonner";
import { me, MeApiError, type MeRunDetail } from "@/api/me";
import { setStudioSelection } from "@/components/StudioContext";
import { appTitle } from "@/components/workflow/AppCard";
import AskAbout from "@/components/AskAbout";
import ClaudeCodeButton from "@/components/claude-code/ClaudeCodeButton";
import { refForRun } from "@/lib/claude-code";
import RunDagCanvas from "@/components/workflow/RunDagCanvas";
import { Skeleton } from "@/components/ui/skeleton";

interface StepLogEntry {
	id?: string;
	name?: string;
	skill?: string;
	ok?: boolean;
	skipped?: boolean;
	duration_s?: number;
	error?: string;
	stdout?: string;
	stderr?: string;
	[k: string]: unknown;
}

// A scheduled run has a real page (the workflow's run page: the answer, the
// steps, what it produced). This legacy view only knows visual runs, so a
// scheduled id here — a cited or bookmarked link — read "No step log captured
// for this run" under its raw id, with Mark succeeded / Mark failed (2026-11-28).
export default function StudioRunDetail() {
	const { run_id = "" } = useParams<{ run_id: string }>();
	const sched = parseScheduledRunId(run_id);
	if (sched) return <Navigate replace to={runPath(sched.app, sched.loop, sched.runId)} />;
	return <LegacyRunDetail />;
}

function LegacyRunDetail() {
	const { run_id = "" } = useParams<{ run_id: string }>();
	const [detail, setDetail] = useState<MeRunDetail | null>(null);
	const [err, setErr] = useState<string | null>(null);
	const [selectedStep, setSelectedStep] = useState<StepLogEntry | null>(null);

	const load = async () => {
		try {
			const r = await me.runDetail(run_id);
			setDetail(r);
		} catch (e) {
			setErr(e instanceof MeApiError ? e.message : String(e));
		}
	};
	useEffect(() => { load(); }, [run_id]);

	// Declare the open run as the chat's selection so "why did this
	// fail?" resolves without restating app/loop/ts.
	useEffect(() => {
		if (!detail) return;
		setStudioSelection({
			kind: "cycle",
			id: run_id,
			label: detail.app && detail.loop ? `${detail.app} / ${detail.loop}` : run_id,
			affordances: ["cycle_detail", "run_loop_now", "review_action"],
			meta: detail.app && detail.loop ? { app: detail.app, loop: detail.loop } : undefined,
		});
		return () => setStudioSelection(null);
	}, [detail?.app, detail?.loop, run_id]);

	if (err) return <div className="space-y-4"><BackLink detail={null} /><div className="text-brick-700 text-sm">{err}</div></div>;
	if (!detail) return (
		<div className="space-y-4" role="status" aria-label="Loading run">
			<BackLink detail={null} />
			<Skeleton className="h-28 rounded-xl" />
			<Skeleton className="h-64 rounded-xl" />
		</div>
	);

	const steps = normalizeSteps(detail.steps);
	const summary = detail.summary as Record<string, any> | null;
	const stepErrors = detail.step_errors as Record<string, any> | any[] | null;

	return (
		<div className="space-y-4">
			<BackLink detail={detail} />

			<header className="flex flex-wrap items-baseline justify-between gap-y-2">
				<div>
					<h1 className="text-title font-medium flex items-center gap-2">
						<Activity className="w-5 h-5 text-gold-600" />
						{detail.app && detail.loop ? `${detail.app} / ${detail.loop}` : run_id}
					</h1>
					<p className="text-sm text-ink-600 mt-0.5 font-mono">
						run · {run_id}
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<AskAbout
						prompt={detail.summary && (detail.summary as any).ok === false
							? "Why did this run fail, and how do I fix it?"
							: "Walk me through this run — what it did and what it learned."}
						context={detail.app && detail.loop
							? { app: detail.app, loop: detail.loop, run_id, cycle: { app: detail.app, loop: detail.loop, ts: run_id.split(":").pop() || run_id } }
							: { run_id }}
					/>
					<ClaudeCodeButton
						claudeRef={detail.app && detail.loop ? refForRun(detail.app, detail.loop, detail.ts || run_id.split(":").pop() || run_id) : null}
						label="Open this run in Claude Code" />
					<RunActions detail={detail} onChanged={load} />
				</div>
			</header>

			{summary && (
				<div className="rounded-xl border border-ink-200 bg-card px-4 py-3 flex items-center gap-6 text-sm">
					<MetaItem label="state">
						{summary.ok === false || (Array.isArray(stepErrors) && stepErrors.length > 0)
							? <span className="text-brick-700 font-medium">failed</span>
							: summary.ok === true
								? <span className="text-gold-700 font-medium">succeeded</span>
								: <span className="text-ink-600">{String(summary.state || "—")}</span>
						}
					</MetaItem>
					{typeof summary.duration_s === "number" && (
						<MetaItem label="duration">{summary.duration_s.toFixed(1)}s</MetaItem>
					)}
					{typeof summary.steps === "number" && (
						<MetaItem label="steps">{summary.steps}</MetaItem>
					)}
					{typeof summary.errors === "number" && (
						<MetaItem label="errors">{summary.errors}</MetaItem>
					)}
				</div>
			)}

			{/* DAG canvas */}
			<RunDagCanvas steps={steps} onStepClick={setSelectedStep} />

			{/* Step inspector — opens when the user clicks a node */}
			{selectedStep && (
				<StepInspector step={selectedStep} onClose={() => setSelectedStep(null)} />
			)}

			{/* Step errors panel — surfaced even without an explicit click
			    because failed runs benefit from the at-a-glance summary */}
			{Array.isArray(stepErrors) && stepErrors.length > 0 && (
				<section className="rounded-xl border border-brick-200 bg-brick-50/40 p-4">
					<h3 className="font-medium text-brick-900 text-sm mb-2">Step errors</h3>
					<ul className="space-y-1.5 text-xs">
						{(stepErrors as any[]).map((e, i) => (
							<li key={i} className="font-mono text-brick-800 bg-card rounded px-2 py-1.5 border border-brick-100">
								<strong>{e.step || e.id || `step ${i + 1}`}:</strong> {String(e.error || e.message || JSON.stringify(e))}
							</li>
						))}
					</ul>
				</section>
			)}

			{/* Cycle dir hint for the user */}
			{detail.cycle_dir && (
				<p className="text-micro text-ink-600 font-mono">{detail.cycle_dir}</p>
			)}
		</div>
	);
}

function BackLink({ detail }: { detail?: MeRunDetail | null }) {
	// Breadcrumb: back to the app that owns the run (the runs list it used to
	// name, Activity, was removed 2026-11-29), then its workflow when known.
	const workflowSlug = detail?.kind === "scheduled" && detail.app && detail.loop
		? `${detail.app}:${detail.loop}`
		: undefined;
	return (
		<nav className="inline-flex items-center gap-1 text-sm text-ink-600">
			<Link to={detail?.app ? `/studio/apps/${encodeURIComponent(detail.app)}` : "/studio/apps"} className="hover:text-ink-900 inline-flex items-center gap-1">
				<ArrowLeft className="w-3.5 h-3.5" />
				{detail?.app ? appTitle(detail.app) : "Your Apps"}
			</Link>
			{workflowSlug && (
				<>
					<span className="text-ink-600">/</span>
					<Link
						to={`/studio/workflows/${encodeURIComponent(workflowSlug)}`}
						className="hover:text-ink-900"
					>
						{detail?.loop}
					</Link>
				</>
			)}
		</nav>
	);
}

function MetaItem({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div>
			<div className="text-nano tracking-wider text-ink-600">{label}</div>
			<div className="text-sm">{children}</div>
		</div>
	);
}

function RunActions({ detail, onChanged }: { detail: MeRunDetail; onChanged: () => void }) {
	const canRerun = detail.kind === "scheduled" && detail.app && detail.loop;
	const canMark = detail.kind === "scheduled";

	const handleRerun = async () => {
		if (!canRerun) return;
		try {
			await me.runLoopNow(detail.app!, detail.loop!);
			toast.success("Re-run queued");
			setTimeout(onChanged, 1500);
		} catch (e) {
			toast.error(e instanceof MeApiError ? e.message : String(e));
		}
	};

	const handleMark = async (state: "succeeded" | "failed") => {
		if (!canMark) return;
		// Resolve the run id back from detail. The detail object
		// carries app/loop/ts in scheduled mode; the run id from the
		// URL is the canonical key.
		const url = window.location.pathname.split("/");
		const runId = decodeURIComponent(url[url.length - 1] || "");
		try {
			await me.runMark(runId, state);
			toast.success(`Marked as ${state}`);
			setTimeout(onChanged, 800);
		} catch (e) {
			toast.error(e instanceof MeApiError ? e.message : String(e));
		}
	};

	return (
		<>
			<button
				onClick={handleRerun}
				disabled={!canRerun}
				className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-gold-700 text-white hover:bg-gold-800 disabled:opacity-40 transition-colors"
				title={canRerun ? "Re-run this workflow now" : "Re-run is only available for scheduled workflows"}
			>
				<Play className="w-3.5 h-3.5" /> Re-run
			</button>
			<button
				onClick={() => handleMark("succeeded")}
				disabled={!canMark}
				className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-gold-200 bg-card text-gold-800 hover:bg-gold-50 disabled:opacity-40 transition-colors"
				title="Override this run's state to succeeded — writes a manual_mark journal entry"
			>
				<Check className="w-3.5 h-3.5" /> Mark succeeded
			</button>
			<button
				onClick={() => handleMark("failed")}
				disabled={!canMark}
				className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-brick-200 bg-card text-brick-700 hover:bg-brick-50 disabled:opacity-40 transition-colors"
				title="Override this run's state to failed — writes a manual_mark journal entry"
			>
				<X className="w-3.5 h-3.5" /> Mark failed
			</button>
		</>
	);
}

function StepInspector({ step, onClose }: { step: StepLogEntry; onClose: () => void }) {
	const state = step.skipped ? "skipped" : step.ok === false ? "failed" : step.ok === true ? "succeeded" : "—";
	return (
		<div className="rounded-xl border border-ink-200 bg-card">
			<div className="flex items-center justify-between border-b border-ink-100 px-4 py-2.5">
				<div className="text-sm font-medium">
					{step.id || step.name || step.skill || "step"}
					<span className="ml-2 text-nano tracking-wide text-ink-600">{state}</span>
				</div>
				<button onClick={onClose} className="text-ink-600 hover:text-ink-700 text-xs">close</button>
			</div>
			<div className="p-4 space-y-3 text-xs">
				{step.duration_s !== undefined && (
					<KeyValue k="duration" v={`${step.duration_s.toFixed(2)}s`} />
				)}
				{step.skill && <KeyValue k="skill" v={step.skill} />}
				{step.error && (
					<div className="font-mono text-micro bg-brick-50 text-brick-800 border border-brick-200 rounded p-2 whitespace-pre-wrap">
						{step.error}
					</div>
				)}
				{step.stdout && (
					<Collapsible label="stdout">
						<pre className="font-mono text-micro bg-ink-900 text-ink-100 rounded p-2 overflow-x-auto whitespace-pre-wrap">{step.stdout}</pre>
					</Collapsible>
				)}
				{step.stderr && (
					<Collapsible label="stderr">
						<pre className="font-mono text-micro bg-ink-900 text-gold-200 rounded p-2 overflow-x-auto whitespace-pre-wrap">{step.stderr}</pre>
					</Collapsible>
				)}
				<details>
					<summary className="text-ink-600 cursor-pointer">raw step record</summary>
					<pre className="mt-2 font-mono text-nano bg-ink-50 text-ink-700 rounded p-2 overflow-x-auto">{JSON.stringify(step, null, 2)}</pre>
				</details>
			</div>
		</div>
	);
}

function KeyValue({ k, v }: { k: string; v: string }) {
	return (
		<div className="flex items-center gap-2">
			<span className="text-ink-600 font-mono">{k}</span>
			<span className="text-ink-800">{v}</span>
		</div>
	);
}

function Collapsible({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<details>
			<summary className="text-ink-600 cursor-pointer">{label}</summary>
			<div className="mt-1.5">{children}</div>
		</details>
	);
}

// normalizeSteps — the aggregator passes whatever the cycle dir's
// step_log.json contains. Tolerate empty / null / wrong-shape.
function normalizeSteps(raw: unknown): StepLogEntry[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter((x): x is StepLogEntry => x !== null && typeof x === "object");
}
