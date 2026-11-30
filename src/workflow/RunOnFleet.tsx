// RunOnFleet — the editor's Run button for a compute graph.
//
// Before this the editor could only SAVE a FlowMesh or Lumilake document; to run
// it you copied the YAML into Research Fleet's submit dialog or a chat tool. Run
// here validates the document on the fleet first (a dry run, so a typo is a
// message rather than a failed job), then runs it as the signed-in user and
// follows the job's status until it ends. The job is the same one Research
// Fleet lists — one id, one status vocabulary (api/fleet.ts).

import { useEffect, useRef, useState } from "react";
import { Loader2, Play, Square } from "lucide-react";
import { fleet, type FleetJob, type FleetStatus } from "@/api/fleet";
import { DEFAULT_RUN_SITE, RUN_SITES, isRunSite, runSiteNote, type RunSite } from "@/lib/run-site";

const POLL_MS = 4000;

const TONE: Record<FleetStatus, string> = {
	queued: "bg-ink-100 text-ink-600",
	running: "bg-plum-50 text-plum-700",
	succeeded: "bg-gold-50 text-gold-700",
	failed: "bg-brick-50 text-brick-700",
	canceled: "bg-ink-100 text-ink-600",
};

export default function RunOnFleet({
	yaml, format, disabled, className, fixedSite, label = "Run",
}: {
	yaml: string; format: "flowmesh" | "lumilake"; disabled?: boolean; className: string;
	/** Inside a workflow form: where it runs comes from the form's Compute — no picker here. */
	fixedSite?: RunSite; label?: string;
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

	useEffect(() => () => clearTimeout(timer.current), []);

	const follow = (id: string) => {
		clearTimeout(timer.current);
		timer.current = setTimeout(async () => {
			try {
				const s = await fleet.status(id);
				setJob((j) => (j ? { ...j, status: s.status, terminal: s.terminal } : j));
				if (s.status === "failed" && s.error) {
					setFailure(`${s.failed_step ? `${s.failed_step}: ` : ""}${String(s.error)}`);
				}
				if (!s.terminal) follow(id);
			} catch {
				follow(id); // a missed poll is not a failed job
			}
		}, POLL_MS);
	};

	const run = async () => {
		setProblem(null);
		setFailure(null);
		setJob(null);
		try {
			setPhase("validating");
			await fleet.validate({ workflow: yaml, format, site });
			setPhase("starting");
			const started = await fleet.run({ workflow: yaml, format, site });
			setJob(started);
			if (!started.terminal) follow(started.id);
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
	const live = job && !job.terminal;
	return (
		<div className="flex items-center gap-1.5">
			{!fixedSite && <label className="flex items-center gap-1 text-nano text-ink-600">
				Run at
				<select
					value={site}
					disabled={busy || !!live}
					onChange={(e) => isRunSite(e.target.value) && setSite(e.target.value)}
					className="text-micro bg-card border border-ink-200 rounded-md px-1 py-0.5 text-ink-700"
				>
					{RUN_SITES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
				</select>
			</label>}
			<button
				type="button"
				className={className}
				disabled={disabled || busy || !!live}
				onClick={() => void run()}
				title="Validate, then run this graph on Research Fleet"
			>
				{busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
				{phase === "validating" ? "Validating…" : phase === "starting" ? "Starting…" : label}
			</button>
			{live && (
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
		</div>
	);
}
