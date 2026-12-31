// RunVersions — the experiment's one obvious next step: run the versions it
// hasn't tried (or, once all have run, each once more). Without this an
// experiment could only be fed from the chat or by a run started as one of its
// versions — MLSys Research sat at "no results" for every experiment while its
// workflow had run nine times by hand.
//
// Each version becomes one queued run attributed to the experiment (identity
// sets payload.experiment from experiment_id), exactly as the chat's
// dispatch_experiment_arm does. Runs start as compute frees up; the queue is
// shown in Compute (ComputePanel). An app whose runs need a subject this
// button cannot know (dispatch.ask) hands the request to the chat instead.

import { useAppWords } from "@/hooks/useAppWords";
import { useEffect, useMemo, useRef, useState } from "react";
import { Play } from "lucide-react";
import { me, waitForIntent, type MeExperiment } from "@/api/me";
import { askOrStash } from "@/components/chat/askBus";
import { Button } from "@/components/ui/button";
import { batchProgress, experimentLoop, humanId, roundOver, versionLabel, versionsToPress, type BatchProgress, type BatchRunState, experimentLabel} from "@/lib/research-map";
import type { QueueRow } from "@/lib/compute";
import { cn } from "@/lib/utils";
import { loopLabel } from "@/lib/workflow-names";
import { useAppGraph } from "@/hooks/useAppGraph";
import { experimentSteps, runningVersions, versionProgress } from "@/lib/evidence";
import { estimateThrough, pastGate, runPressLabel, throughChoices, throughWords } from "@/lib/run-through";
import { pressWords, specServices } from "@/lib/spend";
import { useGpuToday } from "@/components/research/PressCost";
import { useAppUsage } from "@/components/research/SpendLine";
import { useExperimentRows } from "@/components/research/ExperimentSpend";

type Sent = { n: number; loop: string; intents: string[]; labels: string[]; exp: string; ids: string[]; sentAt: number; before?: string[] } | { chat: true };

// A batch outlives its panel: closing and reopening the experiment (or the
// panel re-rendering after the results refresh) used to drop the progress.
const sentByExperiment = new Map<string, Sent>();

// Read the batch back from the app's queue until every run has finished —
// the button used to say "Queued" once and go quiet while runs started,
// finished in ~20 s and added results nobody saw arrive.
function useBatch(app: string, sent: Sent | null, onFinished: () => void): BatchProgress | null {
	const L = useAppWords(app);
	const [prog, setProg] = useState<BatchProgress | null>(null);
	const finished = useRef(onFinished);
	finished.current = onFinished;
	useEffect(() => {
		if (!sent || !("intents" in sent)) { setProg(null); return; }
		let stop = false, timer = 0;
		const t0 = Date.now();
		// What each run showed at the last read: a state never goes back (progress read 10 done, then 9).
		let last: BatchRunState[] | undefined;
		setProg(batchProgress([], sent.intents, sent.labels, undefined, undefined, L));
		const tick = async () => {
			try {
				const q = await me.appQueue(app);
				if (stop) return;
				const p = batchProgress((q.rows || []) as QueueRow[], sent.intents, sent.labels, { experiment: sent.exp, versions: sent.ids, sentAt: sent.sentAt });
				setProg(p);
				if (p.finished) {
					// The results are in: the chart and the map re-read them now.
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

// The experiment's versions already queued or running, read from the app's
// queue every 10 s (and soon after any Run press): a reload forgets the batch
// this panel sent, and the button must not offer those versions again.
function useInFlight(app: string, expId: string, paused: boolean): Set<string> {
	const [going, setGoing] = useState<Set<string>>(() => new Set());
	useEffect(() => {
		if (paused) return;
		let live = true, timer = 0;
		const read = async () => {
			window.clearTimeout(timer);
			try {
				const q = await me.appQueue(app);
				if (!live) return;
				const next = runningVersions((q.rows || []) as QueueRow[], expId);
				setGoing((prev) => (prev.size === next.size && [...next].every((v) => prev.has(v)) ? prev : next));
			} catch { /* keep the last answer */ }
			if (live) timer = window.setTimeout(read, 10_000);
		};
		const pressed = () => { window.clearTimeout(timer); timer = window.setTimeout(read, 2_000); };
		read();
		window.addEventListener("studio:run-pressed", pressed);
		return () => { live = false; window.clearTimeout(timer); window.removeEventListener("studio:run-pressed", pressed); };
	}, [app, expId, paused]);
	return going;
}

const DOT: Record<string, string> = {
	waiting: "border border-ink-300 bg-transparent",
	running: "bg-plum-500 animate-lumen-breathe",
	done: "bg-gold-500",
	failed: "bg-brick-500",
	// Not a failure: stopped on purpose (hollow, struck through by its ink ring — never the failed colour).
	cancelled: "border border-ink-400 bg-ink-200",
};

export default function RunVersions({ app, e, onQueued, only, selected, tried, compact = false }: { app: string; e: MeExperiment; onQueued?: () => void;
	/** One row: the button with "how far" beside it, the cost line under (the experiment panel's foot). */
	compact?: boolean;
	/** Just this version (a version's own panel). */
	only?: string;
	/** Versions ticked in the experiment's answer table: when any are, the press runs just those. */
	selected?: string[];
	/** Versions with a row at any step (see triedVersions). */
	tried?: string[] }) {
	const L = useAppWords(app);
	const key = only ? `${e.id}:${only}` : e.id;
	const [busy, setBusy] = useState(false);
	const [sent, setSentState] = useState<Sent | null>(() => sentByExperiment.get(key) ?? null);
	const setSent = (s: Sent | null) => { if (s) sentByExperiment.set(key, s); else sentByExperiment.delete(key); setSentState(s); };
	const [err, setErr] = useState<string | null>(null);
	const loop = experimentLoop(e);
	const [over, setOver] = useState(false);
	const batchLive = !!sent && "intents" in sent && !over;
	const going = useInFlight(app, e.id, batchLive);
	const all = versionsToPress(e, tried, going);
	const sel = !only && selected?.length ? selected : null;
	const ids = only ? (going.has(only) ? [] : [only]) : sel ? sel.filter((id) => !going.has(id)) : all.ids;
	// Versions this press would run that are in line already (only after a reload: a live batch shows its own dots).
	const inLine = only ? (going.has(only) ? 1 : 0) : sel ? sel.length - ids.length : all.going;
	const untried = only ? !(e.variants?.[only]?.n) && !(tried || []).includes(only) : sel ? false : all.untried;
	const prog = useBatch(app, sent, () => { setOver(true); sentByExperiment.delete(key); });
	// How far the press runs a chain: through each step but the last, or all
	// the way (lib/run-through). The default holds only the last step — the
	// expensive or final one — for a later press; priced from this
	// experiment's own metered history, checked against the app's budget.
	const { graph } = useAppGraph(app);
	const steps = graph ? experimentSteps(graph.spec, e, graph.text) : [];
	const rows = useExperimentRows(app, e.id);
	// …and never a PAID step unasked (the default stops before one).
	const { choices, preferred } = throughChoices(steps, rows);
	// Ticked versions that stopped at a gate go on past it when pressed (past_gates),
	// and the press then runs them all the way unless told otherwise.
	const progress = useMemo(() => versionProgress(rows, steps.map((x) => x.step)), [rows, steps]);
	const past = sel ? pastGate(sel, progress, (id) => versionLabel(e, id)) : null;
	const [pick, setPick] = useState<number | null>(null);
	const choice = choices.length ? choices[Math.min(pick ?? (past ? choices.length - 1 : preferred), choices.length - 1)] : null;
	const usage = useAppUsage(app);
	// A step with no rows yet is priced from its instrument; a GPU press says
	// where the day's GPU measurements stand (identity's limits, else a 24 h count).
	const estimate = choice ? estimateThrough(rows, steps, choice.until, { usage }) : null;
	const gpuToday = useGpuToday(!!estimate && estimate.gpu_s > 0);
	const instruments = useMemo(() => specServices(graph?.spec), [graph?.spec]);
	const press = choice ? pressWords({ runs: ids.length, estimate, usage, through: choice.through, instruments, gpuToday, words: L }) : null;
	// Shared experiments are measured centrally (sharedLine): nothing to run here.
	// Everything this press would run is already in line: say so instead of offering it twice.
	if (loop && !ids.length && inLine && !batchLive && !e.shared) {
		return (
			<p className="text-micro text-ink-700" role="status" data-versions-in-line>
				{inLine === 1 ? (only ? `Its ${L.one("run")} is queued or running.` : `1 ${L.one("run")} of this ${L.one("experiment")} is queued or running.`) : `${inLine} ${L.many("run")} of this ${L.one("experiment")} are queued or running.`}
			</p>
		);
	}
	if (!loop || !ids.length || e.shared || e.status && /concluded|done|archived|closed/i.test(e.status)) return null;
	// A finished gated round asks for new versions (Add versions), not the same
	// ones again; one version's own panel still offers "Run X once".
	if (!only && !sel && roundOver(e)) return null;
	const label = runPressLabel({ ids, untried, only, selected: !!sel, labelOf: (id) => (only || sel ? versionLabel(e, id) : humanId(id)), words: L });

	const go = async () => {
		setErr(null);
		setOver(false);
		if (e.dispatch?.ask) {
			askOrStash({
				prompt: `Run ${untried ? "the untried versions" : sel ? "the selected versions once more" : "each version once more"} of the "${experimentLabel(e)}" experiment (${ids.join(", ")}) `
					+ `on ${app} with dispatch_experiment_arm. ${e.dispatch.ask} Ask me for anything you don't know, then queue them.`,
				context: { page: "research", app, loop },
			});
			setSent({ chat: true });
			return;
		}
		setBusy(true);
		try {
			const arms = new Map((e.arms || []).map((a) => [String(a.id), a]));
			const intents: string[] = [];
			// The queue as it stands before this press: its rows are earlier batches', never this one's.
			let before: string[] = [];
			try { before = (((await me.appQueue(app)).rows || []) as QueueRow[]).map((r) => String(r.req_id)); } catch { /* the time window still guards */ }
			for (const id of ids) {
				const { id: _id, description: _d, ...overrides } = (arms.get(id) || { id }) as Record<string, unknown>;
				const r = await me.enqueueRuns(app, loop, {
					variants: [{ ...overrides, arm: id }],
					branch_label: id,
					priority: 50,
					experiment_id: e.id,
					// Past a gate it missed: the steps before the last one it runs are reused
					// when identical (from_step), the miss stays on record (LumidOS #231).
					...(past ? { args: { ...(choice?.until ? { until_step: choice.until } : {}), from_step: choice?.until ?? steps[steps.length - 1]?.step, past_gates: true } }
						: choice?.until ? { args: { until_step: choice.until } } : {}),
				});
				intents.push(r.intent_id);
			}
			setSent({ n: ids.length, loop, intents, labels: ids.map(humanId), exp: e.id, ids, sentAt: Date.now() / 1000, before });
			onQueued?.();
			// Report what the scheduler did, not what we asked for.
			Promise.all(intents.map((i) => waitForIntent(i, { timeoutMs: 90_000 }).catch(() => null)))
				.then((rs) => {
					const refused = rs.map((r) => (r?.result || {}) as Record<string, unknown>).filter((o) => o.ok === false);
					if (!refused.length) return;
					const why = String(refused[0].error || `The scheduler could not queue every ${L.one("run")}.`);
					// Every run refused: nothing is queued, so the batch ("1 run queued — waiting for a free
					// machine") must go; only some refused: the rest are queued and the batch stays.
					if (refused.length === ids.length) { setSent(null); setErr(why); }
					else setErr(why);
				});
		} catch (ex) {
			setErr(ex instanceof Error ? ex.message : String(ex));
		} finally {
			setBusy(false);
		}
	};

	const running = !!sent && "intents" in sent && !over;
	// How far a run goes, for a chain with gated steps ("How far: Simulate now, Sandbox later").
	const howFar = choice ? (
		<label className="flex min-w-0 flex-wrap items-center gap-1.5 text-micro text-ink-700">
			<span>How far</span>
			<select
				aria-label="How far to run"
				value={choices.indexOf(choice)}
				onChange={(ev) => setPick(Number(ev.target.value))}
				className="min-w-0 max-w-full rounded-md border border-ink-200 bg-card px-1 py-0.5 text-micro text-ink-800"
			>
				{choices.map((c, i) => <option key={i} value={i}>{throughWords(c)}</option>)}
			</select>
		</label>
	) : null;
	return (
		<div className="min-w-0 space-y-1">
			<div className={cn("flex items-center gap-2", compact && "flex-wrap")}>
				{/* The guide's "Run the experiment" rings this (experiments.run, scoped to the experiment); a version's own
				    Run (only) is not the experiment's. */}
				<Button size="sm" variant={untried || only || sel ? "accent" : "secondary"} onClick={go} disabled={busy || running || (!!sent && "chat" in sent) || !!press?.blocked}
					className="min-w-0 max-w-full" title={label}
					data-guide={only ? undefined : "experiments.run"} data-guide-experiment={only ? undefined : e.id}>
					<Play className="h-3.5 w-3.5 flex-shrink-0" /> <span className="min-w-0 truncate">{busy ? "Queuing…" : running ? "Running…" : over ? "Run again" : label}</span>
				</Button>
				{/* One dot per queued run: hollow waiting, breathing running, gold finished, brick failed, grey cancelled. */}
				{prog && (
					<span className="flex items-center gap-1" aria-hidden>
						{prog.runs.map((r, i) => <span key={i} title={`${r.label}: ${r.state === "done" ? "finished" : r.state}`} className={cn("h-2 w-2 rounded-full", DOT[r.state])} />)}
					</span>
				)}
				{compact && choice && !running && howFar}
			</div>
			{!compact && choice && !running && howFar}
			{past && !running && <p className="text-micro text-ember-700" data-past-gate>{past.text}</p>}
			{press && !running && /about|left/.test(press.text) && (
				<p className={cn("text-micro", press.blocked ? "text-brick-700" : "text-ink-700", compact && "truncate")} title={press.text}>{press.text}</p>
			)}
			{prog && (
				<p className={cn("text-micro", prog.finished && prog.failed ? "text-brick-700" : prog.finished ? "text-gold-700" : "text-ink-700")} role="status">{prog.text}</p>
			)}
			{sent && "chat" in sent && <p className="text-caption text-ink-700" role="status">Handed to the chat — it needs a detail only you can give.</p>}
			{err && <p className="text-caption text-brick-700" role="alert">{sent ? "Couldn\u2019t queue every " + L.one("run") + ": " : "Couldn\u2019t queue: "}{err}</p>}
		</div>
	);
}
