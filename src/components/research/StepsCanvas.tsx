// StepsCanvas — the step graph editor where a workflow is made or reshaped
// (2026-11-30, operator: "the dag draw canvas is too small").
//
// In place it takes most of the screen's height (60vh, never under 26rem);
// "Full screen" opens the same graph over the whole window (a nested dialog, so
// focus, Esc and clicks stay right inside the New workflow pop-up), with Done to
// come back. No "Run at … Run" here: where it runs is the form's Compute tab,
// and a workflow runs from its own Run once it exists. One value, one onChange: the in-place editor steps aside while the
// full one is open, so the two never fight.

import { Suspense, lazy, useState } from "react";
import { Loader2, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { RunSite } from "@/lib/run-site";

const WorkflowEditor = lazy(() => import("@/workflow/WorkflowEditor"));

const Opening = () => (
	<p className="flex items-center gap-1.5 p-3 text-caption text-ink-600"><Loader2 className="h-3.5 w-3.5 animate-spin" />Opening the editor…</p>
);

export default function StepsCanvas({ value, onChange, readOnly, title = "The steps", fill, trySite }: {
	value: string; onChange: (t: string) => void; readOnly?: boolean; title?: string;
	/** Offer "Try it" (one run on Research Fleet at this site; nothing saved). */ trySite?: RunSite;
	/** Fill the parent's remaining height (a flex column) instead of 60vh. */ fill?: boolean;
}) {
	const [full, setFull] = useState(false);
	return (
		<>
			{/* fill (the Steps tab): no boundary — edge to edge across the form,
			    under its intro, down to the footer (2026-11-30, operator: "the canvas
			    should have no boundary"). Elsewhere it stays a framed box. */}
			<div className={cn("relative overflow-hidden bg-card", fill ? "-mx-5 -mb-4 min-h-[22rem] flex-1 border-t border-ink-100" : "h-[60vh] min-h-[26rem] rounded-xl border border-ink-200")} data-steps-canvas>
				{full ? (
					<p className="flex h-full items-center justify-center text-caption text-ink-600">Open full screen — press Done there to come back.</p>
				) : (
					<Suspense fallback={<Opening />}>
						<WorkflowEditor value={value} onChange={onChange} readOnly={readOnly} height="100%" runnable={false} trySite={trySite} />
					</Suspense>
				)}
				{fill && !full && (
					<Button type="button" variant="secondary" size="sm" onClick={() => setFull(true)}
						className="absolute right-3 top-12 z-10 shadow-e1" data-full-screen>
						<Maximize2 className="h-3.5 w-3.5" />Full screen
					</Button>
				)}
			</div>
			{!fill && (
				<div className="-mt-1 flex justify-end">
					<Button type="button" variant="ghost" size="sm" onClick={() => setFull(true)} disabled={full}>
						<Maximize2 className="h-3.5 w-3.5" />Full screen
					</Button>
				</div>
			)}
			{full && (
				<Dialog open onOpenChange={(o) => { if (!o) setFull(false); }}>
					<DialogContent aria-label={`${title}, full screen`} data-steps-full
						className="left-3 top-3 flex h-[calc(100vh-1.5rem)] w-[calc(100vw-1.5rem)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0">
						<header className="flex items-center gap-3 border-b border-ink-200 px-5 py-3 pr-12">
							<div className="min-w-0">
								<DialogTitle className="font-display text-title font-normal text-ink-900">{title}</DialogTitle>
								<DialogDescription className="text-caption text-ink-600">Add steps with + Add, connect them, and set each one in the panel. Changes go back to the form.</DialogDescription>
							</div>
							<Button type="button" variant="accent" size="sm" className="ml-auto" onClick={() => setFull(false)}>Done</Button>
						</header>
						<div className="min-h-0 flex-1">
							<Suspense fallback={<Opening />}>
								<WorkflowEditor value={value} onChange={onChange} readOnly={readOnly} height="100%" runnable={false} trySite={trySite} />
							</Suspense>
						</div>
					</DialogContent>
				</Dialog>
			)}
		</>
	);
}
