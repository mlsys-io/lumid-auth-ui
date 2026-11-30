// RunOnFleet — the editor's Run button for a compute graph.
//
// Before this the editor could only SAVE a FlowMesh or Lumilake document; to run
// it you copied the YAML into Research Fleet's submit dialog or a chat tool. Run
// here validates the document on the fleet first (a dry run, so a typo is a
// message rather than a failed job), then runs it as the signed-in user and
// follows the job's status until it ends. The job is the same one Research
// Fleet lists — one id, one status vocabulary (api/fleet.ts).

import { useEffect, useRef, useState } from "react";
import { Loader2, Play, Square, X } from "lucide-react";
import { fleet, type FleetJob, type FleetStatus } from "@/api/fleet";
import { jobOutputs, saidParts, type RunSaidPart } from "@/lib/run-answer";
import { liveRunLine, type LiveJob } from "@/lib/run-live";
import { DEFAULT_RUN_SITE, RUN_SITES, isRunSite, runSiteNote, type RunSite } from "@/lib/run-site";

const POLL_MS = 4000;

/** What Try it remembers for one set of steps (sessionStorage). */
interface TryMemo { job?: FleetJob; startedAt?: number; outputs?: Record<string, unknown>; failure?: string; failedStep?: string; seconds?: number }

/** A short stable key for a text (djb2). */
function hashText(t: string): string {
	let h = 5381;
	for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}

const TONE: Record<FleetStatus, string> = {
	queued: "bg-ink-100 text-ink-600",
	running: "bg-plum-50 text-plum-700",
	succeeded: "bg-gold-50 text-gold-700",
	failed: "bg-brick-50 text-brick-700",
	canceled: "bg-ink-100 text-ink-600",
};

export default function RunOnFleet({
	yaml, format, disabled, className, fixedSite, label = "Run", onOutcome,
}: {
	yaml: string; format: "flowmesh" | "lumilake"; disabled?: boolean; className: string;
	/** Inside a workflow form: where it runs comes from the form's Compute — no picker here. */
	fixedSite?: RunSite; label?: string;
	/** What the run is doing, for the canvas (direction B): its status, then its outputs or error. */
	onOutcome?: (o: { status: string; outputs?: Record<string, unknown>; error?: string; failedStep?: string; seconds?: number } | null) => void;
}) {
	const [phase, setPhase] = useState<"idle" | "validating" | "starting">("idle");
	// Where it runs. Each site has its own FlowMesh and Lumilake; the Lumid Data
	// hub is at home, so this is "next to the data, or not" (lib/run-site.ts).
	const [siteChoice, setSite] = useState<RunSite>(DEFAULT_RUN_SITE);
	const site = fixedSite ?? siteChoice;
	const [job, setJob] = useState<FleetJob | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	// Why the run failed: the failing step and its error, so a user's own
	// traceback is on the canvas rather than three pages away in the logs.
	const [failure, setFailure] = useState<string | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	// What came back (2026-11-30, operator: "I hit 'try it', and nothing comes
	// back, despite it says running"): live progress while it runs, then what it
	// said — the same words a run's page uses.
	const [live, setLive] = useState<LiveJob | null>(null);
	const [said, setSaid] = useState<RunSaidPart[] | null>(null);
	const [open, setOpen] = useState(false);
	const [startedAt, setStartedAt] = useState(0);
	// The polling closure outlives renders: read the start time from a ref.
	const startRef = useRef(0);
	const [, tick] = useState(0);

	useEffect(() => () => clearTimeout(timer.current), []);

	// Kept for this browser session, per set of steps (2026-11-30, operator:
	// "the try it — leave and come back it disappeared"): coming back to the same
	// steps shows the last Try it again, and a job still running keeps reporting.
	const memoKey = `lumid:tryit:${format}:${site}:${hashText(yaml)}`;
	const outsRef = useRef<Record<string, unknown> | undefined>(undefined);
	const remember = (patch: Partial<TryMemo>) => {
		try {
			const cur = JSON.parse(sessionStorage.getItem(memoKey) || "null") as TryMemo | null;
			sessionStorage.setItem(memoKey, JSON.stringify({ ...(cur ?? {}), ...patch }));
		} catch { /* private window: it just won't survive a visit */ }
	};
	useEffect(() => {
		let m: TryMemo | null = null;
		try { m = JSON.parse(sessionStorage.getItem(memoKey) || "null") as TryMemo | null; } catch { m = null; }
		if (!m?.job) return;
		setJob(m.job);
		setOpen(true);
		setStartedAt(m.startedAt ?? 0);
		startRef.current = m.startedAt ?? 0;
		setFailure(m.failure ?? null);
		if (m.outputs) { outsRef.current = m.outputs; setSaid(saidParts(m.outputs)); }
		if (m.job.terminal) {
			onOutcome?.(m.job.status === "succeeded" ? { status: "succeeded", outputs: m.outputs, seconds: m.seconds }
				: { status: m.job.status, error: m.failure ?? undefined, failedStep: m.failedStep, seconds: m.seconds });
		} else {
			follow(m.job.id);
		}
	// Restore once per set of steps; follow/onOutcome are stable enough here.
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [memoKey]);
	useEffect(() => {
		if (!open || !job || job.terminal) return;
		const t = window.setInterval(() => tick((n) => n + 1), 1000);
		return () => window.clearInterval(t);
	}, [open, job]);

	const follow = (id: string) => {
		clearTimeout(timer.current);
		timer.current = setTimeout(async () => {
			try {
				const s = await fleet.status(id);
				setJob((j) => {
					const next = j ? { ...j, status: s.status, terminal: s.terminal } : j;
					if (next) remember({ job: next });
					return next;
				});
				setLive({ status: s.status, site: s.site, progress: s.progress });
				if (s.status === "failed" && s.error) {
					setFailure(`${s.failed_step ? `${s.failed_step}: ` : ""}${String(s.error)}`);
					const seconds = Math.round((Date.now() - startRef.current) / 1000);
					onOutcome?.({ status: "failed", error: String(s.error), failedStep: s.failed_step, seconds });
					remember({ failure: `${s.failed_step ? `${s.failed_step}: ` : ""}${String(s.error)}`, failedStep: s.failed_step, seconds });
				}
				if (s.status === "succeeded") {
					const r = await fleet.result(id).catch(() => null);
					const outs = jobOutputs(r?.outputs ?? r);
					setSaid(saidParts(outs));
					const seconds = Math.round((Date.now() - startRef.current) / 1000);
					onOutcome?.({ status: "succeeded", outputs: outs, seconds });
					remember({ outputs: outs, seconds });
				}
				if (!s.terminal) { onOutcome?.({ status: s.status }); follow(id); }
			} catch {
				follow(id); // a missed poll is not a failed job
			}
		}, POLL_MS);
	};

	const run = async () => {
		setProblem(null);
		setFailure(null);
		setJob(null);
		setSaid(null);
		setLive(null);
		setOpen(true);
		setStartedAt(Date.now());
		startRef.current = Date.now();
		onOutcome?.(null);
		try {
			setPhase("validating");
			await fleet.validate({ workflow: yaml, format, site });
			setPhase("starting");
			const started = await fleet.run({ workflow: yaml, format, site });
			setJob(started);
			try { sessionStorage.setItem(memoKey, JSON.stringify({ job: started, startedAt: startRef.current } satisfies TryMemo)); } catch { /* ignore */ }
			if (!started.terminal) follow(started.id);
			else follow(started.id); // read its status and result once
		} catch (e) {
			setProblem((e as Error)?.message || "could not run");
		} finally {
			setPhase("idle");
		}
	};

	const cancel = async () => {
		if (!job) return;
		try {
			await fleet.cancel(job.id);
		} catch (e) {
			setProblem((e as Error)?.message || "could not cancel");
		}
	};

	const busy = phase !== "idle";
	const running = job && !job.terminal;
	const secs = startedAt ? Math.max(0, Math.round((Date.now() - startedAt) / 1000)) : 0;
	return (
		<div className="relative flex items-center gap-1.5">
			{!fixedSite && <label className="flex items-center gap-1 text-nano text-ink-600">
				Run at
				<select
					value={site}
					disabled={busy || !!running}
					onChange={(e) => isRunSite(e.target.value) && setSite(e.target.value)}
					className="text-micro bg-card border border-ink-200 rounded-md px-1 py-0.5 text-ink-700"
				>
					{RUN_SITES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
				</select>
			</label>}
			<button
				type="button"
				className={className}
				disabled={disabled || busy || !!running}
				onClick={() => void run()}
				title="Validate, then run this graph on Research Fleet"
			>
				{busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
				{phase === "validating" ? "Validating…" : phase === "starting" ? "Starting…" : label}
			</button>
			{running && (
				<button type="button" className={className} onClick={() => void cancel()} title="Cancel this run">
					<Square size={12} /> Cancel
				</button>
			)}
			{job && (
				<a
					href="/studio/research-fleet/jobs"
					className={`rounded px-1.5 py-0.5 font-mono text-nano ${TONE[job.status]}`}
					title={`${job.id} — open in Research Fleet`}
				>
					{job.status} · {job.id}
				</a>
			)}
			{failure && (
				<span className="max-w-[28rem] truncate font-mono text-nano text-brick-600" title={failure}>
					{failure}
				</span>
			)}
			{!job && !problem && (
				<span className="max-w-[22rem] truncate text-nano text-ink-600">{runSiteNote(site)}</span>
			)}
			{problem && (
				<span className="max-w-[28rem] truncate text-nano text-brick-600" title={problem}>
					{problem}
				</span>
			)}
			{open && (job || busy) && (
				<div role="status" data-try-result
					className="absolute left-0 top-full z-30 mt-1.5 w-[min(30rem,80vw)] space-y-2 rounded-xl border border-ink-200 bg-card p-3 text-left shadow-e2">
					<div className="flex items-center gap-2">
						<span className="text-caption font-semibold text-ink-900">Try it</span>
						<span className="text-micro text-ink-600">
							{!job ? (phase === "validating" ? "checking the steps…" : "starting…")
								: running ? `${liveRunLine({ job: { site: job.site, status: job.status } }, live)} · ${secs}s`
								: job.status === "succeeded" ? `Finished in ${secs}s — nothing was saved`
								: job.status === "failed" ? "It failed" : job.status}
						</span>
						<button type="button" onClick={() => setOpen(false)} aria-label="Close" className="ml-auto rounded p-0.5 text-ink-600 hover:bg-ink-100 hover:text-ink-900"><X size={13} /></button>
					</div>
					{running && <div className="h-1 overflow-hidden rounded-full bg-ink-100"><div className="h-full w-1/3 animate-pulse rounded-full bg-lagoon-500" /></div>}
					{failure && <p className="whitespace-pre-wrap break-words font-mono text-micro text-brick-700">{failure}</p>}
					{job?.status === "succeeded" && said === null && <p className="text-micro text-ink-600">Reading what it said…</p>}
					{said && said.length === 0 && <p className="text-micro text-ink-600">It returned nothing to show.</p>}
					{said && said.map((p) => p.text != null ? (
						<blockquote key={p.name} className="border-l-2 border-gold-400 pl-2.5 text-caption text-ink-900">
							{p.text} <span className="font-mono text-nano text-ink-600">{p.name}</span>
						</blockquote>
					) : (
						<div key={p.name}>
							<div className="font-mono text-nano text-ink-600">{p.name}</div>
							<dl className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-2 text-micro">
								{(p.fields ?? []).slice(0, 10).map((f) => (
									<div key={f.key} className="contents"><dt className="truncate text-ink-600">{f.label}</dt><dd className="min-w-0 break-words text-ink-900">{f.value}</dd></div>
								))}
							</dl>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
