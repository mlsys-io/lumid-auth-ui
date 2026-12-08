// InputsNode — a workflow's Inputs node, as drawn in How it's built and in
// Edit → Steps (lib/workflow-graph). 2026-12-08, operator: "would rather
// show/set the input parameters of the input node".
import type { ReactNode } from "react";
import type { NodeInput } from "@/lib/workflow-graph";
import { cn } from "@/lib/utils";

/** The Inputs node: each value a run starts from, what it is, and which step
 *  reads it. Run uses these values; Edit → Inputs changes them. */
export function InputsNodeCard({ inputs, className, action }: { inputs: NodeInput[]; className?: string; action?: ReactNode }) {
	// One reader for all of them (a measurement-only workflow): say it once, not per row.
	const readers = [...new Set(inputs.map((i) => i.readBy.join(", ")))];
	const shared = inputs.length > 1 && readers.length === 1 && readers[0] ? readers[0] : null;
	return (
		<div className={cn("min-w-0 flex-1 space-y-1 rounded-lg border border-lagoon-300 bg-card px-2.5 py-1.5", className)} data-inputs-node>
			<div className="flex items-baseline gap-1.5">
				<span className="text-caption font-medium text-ink-900">Inputs</span>
				<span className="text-nano text-ink-600">{inputs.length ? shared ? `every run starts from these · all go to ${shared}` : "every run starts from these" : "none — every run is the same"}</span>
				{action && <span className="ml-auto shrink-0">{action}</span>}
			</div>
			{inputs.length > 0 && (
				<dl className="space-y-1">
					{inputs.map((i) => (
						<div key={i.name} className="min-w-0" data-input={i.name}>
							<div className="flex min-w-0 items-baseline gap-1.5 text-micro">
								<dt className="shrink-0 font-mono text-ink-700">{i.name}</dt>
								<dd className="min-w-0 truncate font-mono text-ink-900" title={i.value}>{i.value.trim() ? i.value.replace(/\n/g, ", ") : <span className="font-sans text-ink-600">its default</span>}</dd>
							</div>
							{/* Its own line: four step names overflowed the card beside the value (2026-12-08). */}
							{!shared && i.readBy.length > 0 && <p className="text-nano text-ink-700">→ {i.readBy.join(" · ")}</p>}
							{i.about && <p className="line-clamp-2 text-nano text-ink-600">{i.about}</p>}
						</div>
					))}
				</dl>
			)}
		</div>
	);
}
