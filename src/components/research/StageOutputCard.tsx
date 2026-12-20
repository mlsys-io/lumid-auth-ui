// StageOutputCard — what one stage of a finished run said: its sentence, its short values, its long text (folded)
// and any artifact it saved. Words come from lib/run-stage (tested). Used by the run panel's step rows and by the
// workflow panel's graph (a stage picked there shows the latest finished run's output).
import { useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { ArtifactCard } from "@/components/chat/ArtifactCard";
import { fmtDuration } from "@/lib/activity";
import type { StageOutput } from "@/lib/run-stage";
import { cn } from "@/lib/utils";

export function StageOutputCard({ out, title, from, onClose, className }: {
	out: StageOutput | null;
	/** The stage's name as the graph / step list says it. */
	title: string;
	/** A line under the title: "From the latest run, 2 h ago" with a link. */
	from?: React.ReactNode;
	onClose?: () => void;
	className?: string;
}) {
	const [full, setFull] = useState(false);
	return (
		<section data-stage-output={out?.stage ?? "none"} aria-label={`What ${title} produced`}
			className={cn("rounded-lg border border-ink-200 bg-card px-3 py-2.5 space-y-1.5 animate-lumen-rise", className)}>
			<div className="flex items-start gap-2">
				<div className="min-w-0 flex-1">
					<p className="text-caption font-medium text-ink-900">
						{title}
						{out?.ok === false && <span className="ml-1.5 text-micro font-normal text-brick-700">failed</span>}
						{out?.tookS != null && <span className="ml-1.5 text-micro font-normal text-ink-600">· took {fmtDuration(out.tookS)}</span>}
					</p>
					{from && <p className="text-micro text-ink-600">{from}</p>}
				</div>
				{onClose && (
					<button type="button" onClick={onClose} aria-label="Close what this step produced"
						className="rounded p-0.5 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
						<X className="h-3.5 w-3.5" />
					</button>
				)}
			</div>
			{!out ? (
				<p className="text-micro text-ink-600">This run kept nothing for this step.</p>
			) : (
				<>
					{out.summary && <p data-stage-summary className="text-caption text-ink-800 whitespace-pre-wrap">{out.summary}</p>}
					{out.values.length > 0 && (
						<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-micro">
							{out.values.map((v) => (
								<div key={v.label} className="contents">
									<dt className="text-ink-600">{v.label}</dt>
									<dd className="min-w-0 break-words text-ink-900 tabular-nums">{v.value}</dd>
								</div>
							))}
						</dl>
					)}
					{out.text && (
						<div>
							<button type="button" onClick={() => setFull((f) => !f)} aria-expanded={full} data-stage-text-toggle
								className="inline-flex items-center gap-1 text-micro font-medium text-ink-700 hover:text-ink-900">
								<ChevronRight className={cn("h-3 w-3 transition-transform", full && "rotate-90")} />
								{out.text.label}
							</button>
							<p className={cn("mt-0.5 text-micro text-ink-700 whitespace-pre-wrap break-words", !full && "line-clamp-3")}>{out.text.body}</p>
						</div>
					)}
					{out.artifacts.map((id) => <div key={id} data-stage-artifact={id}><ArtifactCard id={id} title={`${title}: saved result`} /></div>)}
					{!out.summary && !out.values.length && !out.text && !out.artifacts.length && (
						<p className="text-micro text-ink-600">It finished without handing anything on.</p>
					)}
				</>
			)}
		</section>
	);
}

export default StageOutputCard;
