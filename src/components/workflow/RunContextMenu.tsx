// RunContextMenu — #17. The right-click control menu for a run/branch node (in
// the lineage tree) OR a casebook case row. One menu, two target kinds.
//
// Items (8):
//   • branch out          — RUNTIME (me.launchRun: from_run_ts + branch_label)
//   • compare with…       — wired: adds this run to the parent's selection (up to 5);
//                           with two or more picked, "Compare N runs" opens the
//                           Compare page (lib/run-routes compareHref)
//   • re-run from here     — RUNTIME (me.launchRun: from_run_ts)
//   • run variant          — RUNTIME (me.launchRun: from_run_ts + variant)
//   • view data           — wired: parent opens CaseContentViewer / run data
//   • view trajectory log  — wired: parent opens TrajectoryLogView at this ts
//   • explain score        — wired: parent opens the provenance view
//   • pin / annotate       — wired: parent's annotate hook (chat-grounded)
//   • promote / discard     — RUNTIME (me.promoteRun / me.discardRun). These CHANGE
//                             the run's standing, so they sit apart in a separated
//                             "Change this run" section at the bottom and need a
//                             second click to confirm ("Discard — click again to
//                             confirm"). They used to sit right under "View run
//                             log", one mis-click from dropping a run's learning.
//
// RUNTIME items render even when the backend isn't ready: a 404/501 (MeApiError)
// is caught and shown as a "runtime coming" toast, and the item is visually
// marked pending after a failed attempt — it never crashes the menu.

import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
	GitBranch, GitCompare, RefreshCw, FlaskConical, FileJson, MessageSquare,
	Info, ArrowUpCircle, XCircle, Loader2, Clock,
} from "lucide-react";
import { toast } from "sonner";
import { reportDispatchFailure } from "@/components/app-surface/directives";
import { me, MeApiError } from "@/api/me";
import { compareHref } from "@/lib/run-routes";

/** How many runs the Compare page takes at once. */
const COMPARE_MAX = 5;

// What the menu was opened on. A run node has a ts; a case row has caseId/label
// (case targets hide the run-only runtime ops).
export interface RunMenuTarget {
	kind: "run" | "case";
	ts?: string;          // run dir-id (run targets)
	caseId?: string;      // case id (case targets)
	label: string;        // display label for the header
}

// Callbacks the host wires to its existing focus states / chat bus. All optional
// — an item hides if its callback is absent (so the same menu works on surfaces
// that can't service every action).
export interface RunMenuActions {
	focusRun?: (ts: string) => void;            // plain focus (also onNodeClick)
	viewData?: (t: RunMenuTarget) => void;      // → CaseContentViewer / run data
	viewLog?: (ts?: string) => void;            // → TrajectoryLogView
	explainScore?: (t: RunMenuTarget) => void;  // → provenance / CaseContentViewer
	// Trajectory-tree-specific inspection (only wired by TrajectoryGraph; the
	// rows hide elsewhere since the callbacks are absent). Folding these in lets
	// the single trajectory node menu carry every entrance — Data + Log included.
	openPipeline?: (ts?: string) => void;       // → open the run's pipeline pane
	ask?: (t: RunMenuTarget) => void;           // → ask the assistant about this run
	// Branch WITH INTENTION (WS-5) — opens the intention dialog instead of an
	// empty branch. When wired it REPLACES the bare "Branch out" runtime item.
	branchWithIntent?: (ts: string, label: string) => void;
	// runtime op context (the app/loop the menu acts within)
	app: string;
	loop: string;
}

type RowProps = {
	icon: React.ComponentType<{ className?: string }>;
	label: string;
	onClick: () => void;
	tone?: "default" | "gold" | "sky" | "danger";
	pending?: boolean;
	busy?: boolean;
	title?: string;
	sub?: string;       // a second muted line under the label, explaining the action
};
function Row({ icon: Icon, label, onClick, tone = "default", pending, busy, title, sub }: RowProps) {
	const toneCls =
		tone === "gold" ? "text-gold-700 hover:bg-gold-50"
			: tone === "sky" ? "text-lagoon-700 hover:bg-lagoon-50"
				: tone === "danger" ? "text-brick-600 hover:bg-brick-50"
					: "text-ink-700 hover:bg-ink-50";
	return (
		<button
			onClick={onClick}
			disabled={busy}
			title={title}
			className={`w-full flex items-start gap-2 px-3 py-1.5 text-caption text-left transition-colors disabled:opacity-60 ${toneCls}`}
		>
			{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0 mt-0.5" /> : <Icon className="w-3.5 h-3.5 flex-shrink-0 opacity-70 mt-0.5" />}
			<span className="flex-1 min-w-0">
				<span className="block">{label}</span>
				{sub && <span className="block text-nano text-ink-600 leading-tight font-normal">{sub}</span>}
			</span>
			{pending && <Clock className="w-3 h-3 text-ink-600 flex-shrink-0 mt-0.5" />}
		</button>
	);
}

// A section divider+label so the menu's items split into Observe vs Improve.
function Section({ label }: { label: string }) {
	return (
		<div className="mt-1 mb-0.5 px-3 pt-1 border-t border-ink-100 text-nano uppercase tracking-wide text-ink-600 font-semibold">{label}</div>
	);
}

/** launchRun, then say so if the scheduler could not start it.
 *
 * The 202 means identity accepted the dispatch, not that it ran. A dispatch
 * that dies leaves the success toast as the last word — indistinguishable from
 * one that succeeded, which is the shape 28 tenants saw for weeks on the
 * form-action path before reportDispatchFailure existed. These two callers
 * never used it.
 */
async function launchAndReport(app: string, loop: string, body: Parameters<typeof me.launchRun>[2]) {
	const r = await me.launchRun(app, loop, body);
	void reportDispatchFailure(String(r?.job_id ?? ""), loop);
	return r;
}

export default function RunContextMenu({
	x, y, target, actions, selectedForCompare, onToggleCompare, onClose, onAfterRuntimeOp, mode = "improve",
}: {
	x: number; y: number;
	target: RunMenuTarget;
	actions: RunMenuActions;
	selectedForCompare: string[];
	onToggleCompare: (ts: string) => void;
	onClose: () => void;
	onAfterRuntimeOp?: () => void;
	/** observe → only the read-only Observe section; improve → also the Improve ops;
	 *  page → the run page's ⋯ (2026-11-30): only what its own buttons don't
	 *  offer — compare, the run log, discard. */
	mode?: "observe" | "improve" | "page";
}) {
	// Per-item pending flag — set when a runtime op 404/501s so the item shows it
	// won't work yet. Keyed by op name.
	const [pending, setPending] = useState<Record<string, boolean>>({});
	const [busy, setBusy] = useState<string | null>(null);
	// Two-step confirm for the state-changing ops: the first click ARMS the item
	// (its label turns into the confirm prompt), the second fires it.
	const [armed, setArmed] = useState<null | "promote" | "discard">(null);
	const isRun = target.kind === "run" && !!target.ts;
	const navigate = useNavigate();
	// The runs "Compare N" would open: the picked ones plus this one.
	const picked = isRun && !selectedForCompare.includes(target.ts!) ? [...selectedForCompare, target.ts!].slice(-COMPARE_MAX) : selectedForCompare;

	// Keep the menu on-screen: measure it and clamp into the viewport (flips up /
	// left when opened near the bottom / right edge). Runs pre-paint, so no flash.
	const menuRef = useRef<HTMLDivElement>(null);
	const [pos, setPos] = useState({ left: x, top: y });
	useLayoutEffect(() => {
		const el = menuRef.current;
		if (!el) return;
		const { width, height } = el.getBoundingClientRect();
		const pad = 8;
		setPos({
			left: Math.max(pad, Math.min(x, window.innerWidth - width - pad)),
			top: Math.max(pad, Math.min(y, window.innerHeight - height - pad)),
		});
	}, [x, y]);

	// Run a runtime op; on a not-ready backend, toast + mark pending (no crash).
	const runtimeOp = async (name: string, fn: () => Promise<unknown>, okMsg: string) => {
		setBusy(name);
		try {
			await fn();
			toast.success(okMsg);
			onAfterRuntimeOp?.();
			onClose();
		} catch (e) {
			if (e instanceof MeApiError && (e.status === 404 || e.status === 501)) {
				setPending((p) => ({ ...p, [name]: true }));
				toast("Runtime coming — this action isn't wired on the backend yet.");
			} else {
				toast.error(`Failed: ${e instanceof MeApiError ? e.message : String(e)}`);
			}
		} finally { setBusy(null); }
	};

	const wired = (fn?: () => void) => () => { fn?.(); onClose(); };

	return (
		<div
			ref={menuRef}
			className="fixed z-[80] min-w-[208px] max-h-[80vh] overflow-y-auto rounded-lg border border-ink-200 bg-card shadow-xl py-1 animate-in fade-in zoom-in-95 duration-100"
			style={{ left: pos.left, top: pos.top }}
			onClick={(e) => e.stopPropagation()}
		>
			<div className="px-3 py-1 text-nano uppercase tracking-wide text-ink-600 truncate">{target.label}</div>

			{mode === "page" ? (
				<>
					{isRun && actions.viewLog && (
						<Row icon={MessageSquare} label="View run log" sub="everything it printed, step by step" onClick={wired(() => actions.viewLog!(target.ts))} />
					)}
					{isRun && (
						<Row icon={GitCompare} tone="sky"
							label={selectedForCompare.includes(target.ts!) ? "Remove from compare" : "Compare with…"}
							sub={selectedForCompare.includes(target.ts!) ? undefined : "pick it, then pick other runs to compare"}
							onClick={() => { onToggleCompare(target.ts!); onClose(); }} />
					)}
					{isRun && picked.length >= 2 && (
						<Row icon={GitCompare} tone="sky" label={`Compare ${picked.length} runs`} sub="side by side, differences first"
							onClick={() => { onClose(); navigate(compareHref(actions.app, { runs: picked.map((ts) => ({ loop: actions.loop, ts })) })); }} />
					)}
					{isRun && (
						<div className="mt-1 border-t border-ink-100 pt-1">
							<Row icon={XCircle}
								label={armed === "discard" ? "Discard — click again to confirm" : "Discard this run"}
								tone="danger"
								sub={armed === "discard" ? "what it learned won't carry forward" : "what it learned won't carry forward"}
								busy={busy === "discard"} pending={pending["discard"]}
								onClick={() => {
									if (armed !== "discard") { setArmed("discard"); return; }
									setArmed(null);
									runtimeOp("discard", () => me.discardRun(actions.app, target.ts!), "Discarded — what this run learned won't carry forward.");
								}} />
							{armed && <button onClick={() => setArmed(null)} className="w-full px-3 py-1 text-micro text-ink-600 hover:text-ink-800 text-left">Cancel</button>}
						</div>
					)}
				</>
			) : (<>
			{/* ── OBSERVE — inspect what happened ── */}
			<Section label="Observe" />
			{isRun && actions.openPipeline && (
				<Row icon={FlaskConical} label="Open steps" onClick={wired(() => actions.openPipeline!(target.ts))} />
			)}
			{/* View data: CASE rows only (opens the case's data + score provenance).
			    For a run, "Explain score" below covers the metric view — they were
			    redundant (both opened the same view) on run nodes. */}
			{!isRun && actions.viewData && (
				<Row icon={FileJson} label="View data" onClick={wired(() => actions.viewData!(target))} />
			)}
			{isRun && actions.viewLog && (
				<Row icon={MessageSquare} label="View run log" onClick={wired(() => actions.viewLog!(target.ts))} />
			)}
			{/* "View conversation" was removed — it rendered the SAME cycle-log as
			    "View run log" (just in the floating chat instead of the panel). */}
			{/* Explain score: RUN nodes only → the run's metric charts. (A case's
			    "View data" already opens its per-question score provenance.) */}
			{isRun && actions.explainScore && (
				<Row icon={Info} label="Explain score" onClick={wired(() => actions.explainScore!(target))} />
			)}
			{isRun && actions.ask && (
				<Row icon={MessageSquare} label="Ask about this" onClick={wired(() => actions.ask!(target))} />
			)}

			{/* ── IMPROVE — experiment on it (run targets only; hidden in Observe) ── */}
			{isRun && mode !== "observe" && (
				<>
					<Section label="Improve" />
					{/* Branch WITH INTENTION (WS-5) — opens the dialog when wired; else
					    falls back to the bare runtime branch so the contract still works. */}
					{actions.branchWithIntent ? (
						<Row icon={GitBranch} label="Run with changes…" tone="gold" sub="start from this run, change something, run it"
							onClick={wired(() => actions.branchWithIntent!(target.ts!, target.label))} />
					) : (
						<Row icon={GitBranch} label="Branch out" tone="gold" busy={busy === "branch"} pending={pending["branch"]}
							onClick={() => runtimeOp("branch", () => launchAndReport(actions.app, actions.loop, { from_run_ts: target.ts, branch_label: `branch of ${target.label}` }), "Branch queued — exploring from here.")} />
					)}
					<Row icon={GitCompare} tone="sky"
						label={selectedForCompare.includes(target.ts!) ? "Remove from compare" : selectedForCompare.length >= COMPARE_MAX ? "Compare with… (replaces the oldest)" : "Compare with…"}
						sub={selectedForCompare.includes(target.ts!) ? undefined : "pick it, then pick others to compare"}
						onClick={() => { onToggleCompare(target.ts!); onClose(); }} />
					{picked.length >= 2 && (
						<Row icon={GitCompare} tone="sky" label={`Compare ${picked.length} runs`}
							sub="side by side, differences first"
							onClick={() => { onClose(); navigate(compareHref(actions.app, { runs: picked.map((ts) => ({ loop: actions.loop, ts })) })); }} />
					)}
					<Row icon={RefreshCw} label="Re-run from here" busy={busy === "rerun"} pending={pending["rerun"]}
						onClick={() => runtimeOp("rerun", () => launchAndReport(actions.app, actions.loop, { from_run_ts: target.ts }), "Re-running from this point…")} />
				</>
			)}

			{/* ── CHANGE THIS RUN — state-changing, kept apart + confirm-gated ── */}
			{isRun && mode !== "observe" && (
				<div className="mt-2 bg-ink-50/60 pb-0.5">
					<Section label="Change this run" />
					<Row icon={ArrowUpCircle}
						label={armed === "promote" ? "Keep — click again to confirm" : "Keep this run"}
						tone="gold"
						sub="what it learned carries forward"
						busy={busy === "promote"} pending={pending["promote"]}
						onClick={() => {
							if (armed !== "promote") { setArmed("promote"); return; }
							setArmed(null);
							runtimeOp("promote", () => me.promoteRun(actions.app, target.ts!), "Kept — what this run learned carries forward.");
						}} />
					<Row icon={XCircle}
						label={armed === "discard" ? "Discard — click again to confirm" : "Discard this run"}
						tone="danger"
						sub={armed === "discard" ? "its learning will not be carried forward" : "drop its learning — not carried forward"}
						busy={busy === "discard"} pending={pending["discard"]}
						onClick={() => {
							if (armed !== "discard") { setArmed("discard"); return; }
							setArmed(null);
							runtimeOp("discard", () => me.discardRun(actions.app, target.ts!), "Discarded — this run's learning won't carry forward.");
						}} />
					{armed && (
						<button onClick={() => setArmed(null)} className="w-full px-3 py-1 text-micro text-ink-600 hover:text-ink-800 text-left">Cancel</button>
					)}
				</div>
			)}
			</>)}
		</div>
	);
}
