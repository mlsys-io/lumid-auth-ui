// EmptyResearchSpace — an app's research space before anything is in it.
//
// The map used to render NOTHING for an app with no workflow, experiment or
// suggestion, so a new app opened on a blank page with no hint of what goes
// there or how to start ("design proper research graph and instructions when
// nothing is there", user 2026-11-27).
//
// Same stage and height as the map, so the page keeps its shape when the first
// workflow lands. It draws what WILL grow there in the map's own shape (a flat
// tree, 2026-11-29): the app on the left, then faint dashed nodes for a
// workflow, its setups and a comparison, each labelled with the step that
// makes it real. Two ways to start: describe it in the chat (it drafts the
// workflow for approval; nothing is saved without a press) or build it step by
// step (the New workflow sheet, opened by the map around this — openNewWorkflow).

import { ArrowRight, MessagesSquare, Sparkles } from "lucide-react";
import { appTitle } from "@/components/workflow/AppCard";
import { useStageHeight } from "@/components/research/stage-height";
import { openNewWorkflow } from "@/components/research/new-workflow";
import { GoalTile } from "@/components/research/ResearchDashboard";
import DataCard from "@/components/research/DataCard";
import { useAppGraph } from "@/hooks/useAppGraph";

// Where each step's node sits on the stage (percent): one column per step, left to right,
// the way the tree grows (app → workflow → its setups → a comparison).
const STEPS = [
	{ n: 1, title: "Add a workflow", text: "What to measure, and how a result is judged.", x: 30, y: 34 },
	{ n: 2, title: "Try setups", text: "Run it with a few inputs; each setup becomes a dot, coloured by how it did.", x: 54, y: 34 },
	{ n: 3, title: "Compare and decide", text: "Pick two dots to see which is ahead, then ask what to run next.", x: 78, y: 34 },
] as const;
// The setups fan out from the workflow: three faint dots in step 2's column.
const SETUP_YS = [20, 34, 48] as const;

// The app sits on the left, on the row the tree grows along.
const CX = 8, CY = 34;
// A soft S from one node to the next, horizontal at both ends (the map's edges).
const curve = (x1: number, y1: number, x2: number, y2: number) => {
	const c = (x2 - x1) / 2;
	return `M ${x1} ${y1} C ${x1 + c} ${y1}, ${x2 - c} ${y2}, ${x2} ${y2}`;
};

export default function EmptyResearchSpace({ app }: { app: string }) {
	const { ref: stageRef, height } = useStageHeight();
	const title = appTitle(app);
	// The goal comes first on a new app: what it is trying to find out (asked,
	// optionally, on New app; here it can be added or made measurable in place).
	const graph = useAppGraph(app);
	const askNewWorkflow = () => window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
		prompt: `I'd like to add the first workflow to ${title}. Ask me what it should measure and how a result should be judged, then draft it for me to approve before anything is saved.`,
		context: { app },
	} }));

	return (
		<section aria-label="Research" className="space-y-2">
			{/* Setting up a new app (operator, 2026-11-30: "besides data, setting up
			    the first workflow and goal is also critical in app initialization"):
			    three numbered steps, each ticked when done — what it's trying to find
			    out, the data it reads, and the first workflow. None is required to
			    move on; each works on its own. */}
			{graph.graph && (() => {
				const spec = graph.graph.spec;
				const done = [!!spec.goal, spec.dataEntries.length > 0, spec.workflows.length > 0];
				return (
					<div className="space-y-1.5" data-setup-guide>
						<div className="flex items-baseline gap-2 px-0.5">
							<h2 className="text-meta font-medium text-ink-900">Set up {title}</h2>
							<span className="text-micro text-ink-600">{done.filter(Boolean).length} of 3 done · any order</span>
						</div>
						<div className="grid gap-2 lg:grid-cols-3">
							<SetupStep n={1} done={done[0]} title="Goal" hint="What it's trying to find out">
								<GoalTile app={app} goal={spec.goal} exps={[]} editable={graph.graph.editable} plain />
							</SetupStep>
							<SetupStep n={2} done={done[1]} title="Data" hint="What its workflows read">
								<DataCard app={app} editable={graph.graph.editable} frame="bare" />
							</SetupStep>
							<SetupStep n={3} done={done[2]} title="First workflow" hint="What runs and how a result is judged">
								<p className="text-caption leading-relaxed text-ink-700">
									A workflow runs, its results are measured, and every setup you try appears below as a dot on its branch. Nothing runs until you press Run.
								</p>
								<div className="mt-2 flex flex-wrap items-center gap-2">
									<button type="button" onClick={askNewWorkflow} data-empty-action="chat"
										className="inline-flex items-center gap-1.5 rounded-lg bg-ink-900 px-2.5 py-1 text-caption font-medium text-white transition-colors hover:bg-ink-800">
										<MessagesSquare className="h-3.5 w-3.5" aria-hidden />Describe it in chat
									</button>
									<button type="button" onClick={() => openNewWorkflow(app)} data-empty-action="build"
										className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-card px-2.5 py-1 text-caption text-ink-800 transition-colors hover:bg-ink-50">
										Build it step by step <ArrowRight className="h-3.5 w-3.5" aria-hidden />
									</button>
								</div>
							</SetupStep>
						</div>
					</div>
				);
			})()}
			<div className="flex items-center gap-2 px-0.5">
				<Sparkles className="h-3.5 w-3.5 text-plum-500" aria-hidden />
				<h2 className="whitespace-nowrap text-meta font-medium text-ink-800">Research space</h2>
				<span className="ml-auto whitespace-nowrap font-mono text-nano uppercase tracking-wider text-ink-600">Nothing here yet</span>
			</div>
			<div ref={stageRef} data-empty-space style={{ height }}
				className="space3d research-tree relative overflow-hidden rounded-xl border border-ink-200">
				{/* The tree to come, drawn faintly: the app, then a dashed branch through
				    a workflow to its setups and on to a comparison. */}
				<svg aria-hidden className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
					<path d={curve(CX, CY, STEPS[0].x, STEPS[0].y)} fill="none" className="stroke-plum-300" strokeWidth="1.2" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
					{SETUP_YS.map((y) => (
						<g key={y}>
							<path d={curve(STEPS[0].x, STEPS[0].y, STEPS[1].x, y)} fill="none" className="stroke-plum-300" strokeWidth="1.2" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
							<path d={curve(STEPS[1].x, y, STEPS[2].x, STEPS[2].y)} fill="none" className="stroke-plum-200" strokeWidth="1" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
						</g>
					))}
				</svg>
				{/* The setups' dots (the middle one carries step 2's label below). */}
				{SETUP_YS.filter((y) => y !== STEPS[1].y).map((y) => (
					<span key={y} aria-hidden className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-plum-400 bg-card"
						style={{ left: `${STEPS[1].x}%`, top: `${y}%` }} />
				))}

				{/* The app — the root every branch grows from. */}
				<div className="absolute flex -translate-y-1/2 items-center gap-2" style={{ left: `${CX}%`, top: `${CY}%`, marginLeft: "-0.75rem" }}>
					<span className="relative flex h-6 w-6 items-center justify-center" aria-hidden>
						<span className="absolute h-6 w-6 rounded-full border border-plum-300 space3d-ping" />
						<span className="relative h-4 w-4 rounded-full bg-plum-600 ring-[3px] ring-plum-200" />
					</span>
					<span className="whitespace-nowrap rounded bg-ink-50 px-1 text-caption font-medium text-ink-800">{title}</span>
				</div>

				{/* Where each step's work will appear. */}
				{STEPS.map((s) => (
					<div key={s.n} data-empty-step={s.n} className="absolute hidden w-[min(13rem,22%)] md:block"
						style={{ left: `${s.x}%`, top: `${s.y}%`, transform: "translate(-0.625rem, -0.625rem)" }}>
						<div className="flex items-start gap-2">
							<span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border border-dashed border-plum-400 bg-card text-micro font-medium text-plum-700">{s.n}</span>
							<span className="min-w-0 rounded bg-ink-50 px-1">
								<span className="block text-caption font-medium text-ink-800">{s.title}</span>
								<span className="block text-micro leading-snug text-ink-600">{s.text}</span>
							</span>
						</div>
					</div>
				))}

			</div>
		</section>
	);
}

/** One numbered setup step: a ring that becomes a tick when it's done. */
function SetupStep({ n, done, title, hint, children }: { n: number; done: boolean; title: string; hint: string; children: React.ReactNode }) {
	return (
		<div className={`rounded-xl border bg-card px-3 py-2.5 shadow-e1 ${done ? "border-gold-300" : "border-ink-200"}`}>
			<div className="mb-1.5 flex items-center gap-2">
				<span aria-hidden className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-micro font-semibold ${done ? "bg-gold-700 text-white" : "border border-dashed border-plum-400 text-plum-700"}`}>{done ? "✓" : n}</span>
				<h3 className="text-caption font-medium text-ink-900">{title}</h3>
				<span className="min-w-0 truncate text-micro text-ink-600">{done ? "done" : hint}</span>
			</div>
			{children}
		</div>
	);
}
