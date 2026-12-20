// StepCard — one guide step: what to do in at most two sentences, "Show me" (spotlight the control),
// "Do it for me" (the step's `do`), and the same step as a Claude Code line. A step that only you can
// confirm (`manual`) has "I did it". When the step is done it says what you should now see.
// Next moves the card to the following step; Skip moves on from a step you won't do now (a long run) and leaves it
// out of what's left, until "Do it after all" (2026-12-20: there was no way past a step but doing it).

import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Copy, CornerDownRight, Eye, Loader2, MousePointerClick, SquareTerminal, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/lib/save-text";
import { refForApp } from "@/lib/claude-code";
import { canUndo, doWords, sayAfterTitle, viaWords, type StepState } from "@/lib/guide";
import { cn } from "@/lib/utils";

const ClaudeCodeDialog = lazy(() => import("@/components/claude-code/ClaudeCodeDialog"));

const btn = "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-caption font-medium transition-colors disabled:opacity-60";

export default function StepCard({ app, state, chapterTitle, busy, running, narration, onShow, onDo, onTick, onNext, onSkip, onUnskip }: {
	app: string;
	state: StepState;
	chapterTitle: string;
	/** "Do it for me" is in flight. */
	busy: boolean;
	/** A run of this step's workflow is going now. */
	running: boolean;
	narration?: string | null;
	onShow?: () => void;
	onDo?: () => void;
	onTick: (done: boolean) => void;
	/** Show the next step (nothing is ticked). Absent on the last step. */
	onNext?: () => void;
	/** Move on without doing it. Absent once it is done or skipped. */
	onSkip?: () => void;
	/** Take a skip back. */
	onUnskip?: () => void;
}) {
	const { step, done, via, skipped } = state;
	const rest = sayAfterTitle(step);
	const [cc, setCc] = useState(false);
	const doLabel = doWords(step.do);
	const manual = step.done_when.kind === "manual";
	const surface = step.link?.match(/^ui\/([A-Za-z0-9_-]+)\.md$/)?.[1];

	const copyCli = async () => {
		if (step.cli && (await copyText(step.cli))) toast.success("Copied");
	};

	return (
		<section data-guide-step={step.id} data-done={done ? "1" : "0"}
			className="rounded-xl border border-[color:var(--g-line)] bg-[color:var(--g-card)] p-3 shadow-e1 animate-lumen-rise">
			<div className="text-micro font-medium uppercase tracking-wide text-[color:var(--g-ink-3)]">{chapterTitle}</div>
			<h3 className="mt-0.5 flex items-start gap-1.5 text-body font-semibold leading-snug text-[color:var(--g-ink)]" data-guide-step-title>
				{done && <Check aria-hidden className="guide-tick mt-0.5 h-4 w-4 flex-shrink-0 text-[color:var(--g-done)]" />}
				<span className="min-w-0">{step.title}</span>
			</h3>
			{rest && <p className="mt-1.5 text-meta leading-relaxed text-[color:var(--g-ink-2)]">{rest}</p>}
			{skipped && (
				<p className="mt-2 flex items-center gap-1.5 text-caption text-[color:var(--g-ink-3)]" data-guide-skipped>
					<CornerDownRight aria-hidden className="h-3.5 w-3.5 flex-shrink-0" />You skipped this step. It stays in the list; come back to it any time.
				</p>
			)}

			{running && (
				<p className="mt-2 flex items-start gap-1.5 text-caption text-[color:var(--g-live)]" data-guide-narration>
					<Loader2 aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 animate-spin" />
					<span>{narration || "Your run is going. The lit box on the graph is the stage at work."}</span>
				</p>
			)}

			{step.then && (
				<p className={cn("mt-2 rounded-lg px-2.5 py-1.5 text-caption leading-snug",
					done ? "bg-[color:var(--g-chip)] text-[color:var(--g-ink)]" : "border border-dashed border-[color:var(--g-line)] text-[color:var(--g-ink-3)]")}>
					{step.then}
				</p>
			)}

			<div className="mt-3 flex flex-wrap items-center gap-1.5">
				{onShow && (
					<button type="button" onClick={onShow} data-guide-show
						className={cn(btn, "border border-[color:var(--g-line)] text-[color:var(--g-ink)] hover:bg-[color:var(--g-chip)]")}>
						<Eye aria-hidden className="h-3.5 w-3.5" />Show me
					</button>
				)}
				{doLabel && onDo && !done && (
					<button type="button" onClick={onDo} disabled={busy} data-guide-do
						className={cn(btn, "bg-[color:var(--g-accent)] text-[color:var(--g-accent-ink)] hover:opacity-90")}>
						{busy ? <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> : <MousePointerClick aria-hidden className="h-3.5 w-3.5" />}
						{doLabel}
					</button>
				)}
				{step.show?.target === "claude_code.button" && (
					<button type="button" onClick={() => setCc(true)} data-guide-cc
						className={cn(btn, "border border-[color:var(--g-line)] text-[color:var(--g-ink)] hover:bg-[color:var(--g-chip)]")}>
						<SquareTerminal aria-hidden className="h-3.5 w-3.5" />The Claude Code commands
					</button>
				)}
				{manual && !done && (
					<button type="button" onClick={() => onTick(true)} data-guide-did
						className={cn(btn, "bg-[color:var(--g-accent)] text-[color:var(--g-accent-ink)] hover:opacity-90")}>
						<Check aria-hidden className="h-3.5 w-3.5" />I did it
					</button>
				)}
				{done && canUndo(via) && (
					<button type="button" onClick={() => onTick(false)} title="Mark it not done" data-guide-undo
						className={cn(btn, "text-[color:var(--g-ink-3)] hover:bg-[color:var(--g-chip)]")}>
						<Undo2 aria-hidden className="h-3.5 w-3.5" />Undo
					</button>
				)}
				{done && via && !canUndo(via) && <span data-guide-via={via} className="text-micro text-[color:var(--g-ink-3)]">Done: {viaWords(via)}</span>}
				{onUnskip && (
					<button type="button" onClick={onUnskip} data-guide-unskip
						className={cn(btn, "border border-[color:var(--g-line)] text-[color:var(--g-ink)] hover:bg-[color:var(--g-chip)]")}>
						Do it after all
					</button>
				)}
				{(onSkip || onNext) && (
					<span className="ml-auto inline-flex items-center gap-1">
						{onSkip && (
							<button type="button" onClick={onSkip} data-guide-skip title="Move on without doing it; it stays in the list"
								className={cn(btn, "px-2 text-[color:var(--g-ink-2)] hover:bg-[color:var(--g-chip)] hover:text-[color:var(--g-ink)]")}>
								Skip
							</button>
						)}
						{onNext && (
							<button type="button" onClick={onNext} data-guide-next title="Show the next step"
								className={cn(btn, "px-2 text-[color:var(--g-ink-2)] hover:bg-[color:var(--g-chip)] hover:text-[color:var(--g-ink)]")}>
								Next<ArrowRight aria-hidden className="h-3.5 w-3.5" />
							</button>
						)}
					</span>
				)}
			</div>

			{step.cli && (
				<div className="mt-3">
					<div className="text-micro text-[color:var(--g-ink-3)]">The same step in Claude Code</div>
					<div className="mt-1 flex items-start gap-1 rounded-md bg-[color:var(--g-code)] px-2 py-1.5">
						<code className="min-w-0 flex-1 break-all font-mono text-micro leading-relaxed text-[color:var(--g-ink)]">{step.cli}</code>
						<button type="button" onClick={copyCli} aria-label="Copy the Claude Code line" title="Copy"
							className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-[color:var(--g-ink-3)] hover:text-[color:var(--g-ink)]">
							<Copy aria-hidden className="h-3 w-3" />
						</button>
					</div>
				</div>
			)}
			{surface && (
				<Link to={`/studio/a/${encodeURIComponent(app)}/${encodeURIComponent(surface)}`}
					className="mt-2 inline-block text-caption font-medium text-[color:var(--g-accent)] underline-offset-2 hover:underline">
					Read more on the app&apos;s page
				</Link>
			)}

			{cc && <Suspense fallback={null}><ClaudeCodeDialog claudeRef={refForApp(app)} onClose={() => setCc(false)} /></Suspense>}
		</section>
	);
}
