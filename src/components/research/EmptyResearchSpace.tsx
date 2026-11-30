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

import { Database, Sparkles, Target, Workflow as WorkflowIcon, type LucideIcon } from "lucide-react";
import { appTitle } from "@/components/workflow/AppCard";
import { useStageHeight } from "@/components/research/stage-height";
import { openNewWorkflow } from "@/components/research/new-workflow";
import { GoalTile } from "@/components/research/ResearchDashboard";
import DataCard from "@/components/research/DataCard";
import { useAppGraph } from "@/hooks/useAppGraph";
import { cn } from "@/lib/utils";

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

// Every dashed branch, with its column (depth) so the stream runs in waves outwards.
const EDGES = [
	{ d: curve(CX, CY, STEPS[0].x, STEPS[0].y), depth: 0 },
	...SETUP_YS.map((y) => ({ d: curve(STEPS[0].x, STEPS[0].y, STEPS[1].x, y), depth: 1 })),
	...SETUP_YS.map((y) => ({ d: curve(STEPS[1].x, y, STEPS[2].x, STEPS[2].y), depth: 2 })),
];

export default function EmptyResearchSpace({ app }: { app: string }) {
	const { ref: stageRef, height } = useStageHeight();
	const title = appTitle(app);
	// The goal comes first on a new app: what it is trying to find out (asked,
	// optionally, on New app; here it can be added or made measurable in place).
	const graph = useAppGraph(app);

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
							<SetupStep n={1} done={done[0]} tone="ember" icon={Target} title="Goal" hint="What it's trying to find out">
								<GoalTile app={app} goal={spec.goal} exps={[]} editable={graph.graph.editable} plain addClass={TONE.ember.button} />
							</SetupStep>
							<SetupStep n={2} done={done[1]} tone="lagoon" icon={Database} title="Data" hint="What its workflows read">
								<DataCard app={app} editable={graph.graph.editable} frame="bare" addClass={TONE.lagoon.button} />
							</SetupStep>
							<SetupStep n={3} done={done[2]} tone="plum" icon={WorkflowIcon} title="First workflow" hint="What runs and how a result is judged">
								<p className="text-caption leading-relaxed text-ink-700">
									A workflow runs, its results are measured, and every setup you try appears below as a dot on its branch. Nothing runs until you press Run.
								</p>
								{/* One button, like the goal and the data; describing it to the chat
								    is an option inside (operator, 2026-11-30). */}
								<button type="button" onClick={() => openNewWorkflow(app)} data-setup-action="workflow" data-empty-action="build" className={cn("mt-2", TONE.plum.button)}>
									<WorkflowIcon className="h-3.5 w-3.5" aria-hidden />Add a workflow
								</button>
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
				{/* It moves (operator, 2026-11-30: "graph should show some motion"): the
				    dashes march outwards from the app, a brighter stream runs along every
				    branch in waves (later columns later), the setup dots float, and the
				    first step to take breathes. CSS only; reduced motion stills it. */}
				<svg aria-hidden className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
					{EDGES.map((e, i) => (
						<g key={i}>
							<path d={e.d} fill="none" className={cn("empty-tree-march", e.depth === 2 ? "stroke-plum-200" : "stroke-plum-300")} strokeWidth={e.depth === 2 ? 1 : 1.2} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
							<path d={e.d} fill="none" className="empty-tree-stream stroke-plum-500" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" style={{ animationDelay: `${e.depth * 0.7}s` }} />
						</g>
					))}
				</svg>
				{/* The setups' dots (the middle one carries step 2's label below). */}
				{SETUP_YS.filter((y) => y !== STEPS[1].y).map((y, i) => (
					<span key={y} aria-hidden className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2" style={{ left: `${STEPS[1].x}%`, top: `${y}%` }}>
						<span className="empty-tree-float block h-3 w-3 rounded-full border border-dashed border-plum-400 bg-card" style={{ animationDelay: `${0.5 + i * 0.9}s` }} />
					</span>
				))}

				{/* The app — the root every branch grows from. */}
				<div className="absolute flex -translate-y-1/2 items-center gap-2" style={{ left: `${CX}%`, top: `${CY}%`, marginLeft: "-0.75rem" }}>
					<span className="relative flex h-6 w-6 items-center justify-center" aria-hidden>
						<span className="absolute h-6 w-6 rounded-full border border-plum-300 space3d-ping" />
						<span className="relative h-4 w-4 rounded-full bg-plum-600 ring-[3px] ring-plum-200" />
					</span>
					<span className="whitespace-nowrap rounded bg-ink-50 px-1 text-caption font-medium text-ink-800">{title}</span>
				</div>

				{/* Where each step's work will appear: they rise in left to right, then float. */}
				{STEPS.map((s, i) => (
					<div key={s.n} data-empty-step={s.n} className="absolute hidden w-[min(13rem,22%)] md:block"
						style={{ left: `${s.x}%`, top: `${s.y}%`, transform: "translate(-0.625rem, -0.625rem)" }}>
						<div className="animate-lumen-rise" style={{ animationDelay: `${150 + i * 220}ms` }}>
							<div className="empty-tree-float flex items-start gap-2" style={{ animationDelay: `${i * 0.8}s` }}>
								<span className="relative flex h-5 w-5 flex-shrink-0 items-center justify-center">
									{i === 0 && <span aria-hidden className="space3d-ping absolute h-5 w-5 rounded-full border border-plum-400" />}
									<span className="relative flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-plum-400 bg-card text-micro font-medium text-plum-700">{s.n}</span>
								</span>
								<span className="min-w-0 rounded bg-ink-50 px-1">
									<span className="block text-caption font-medium text-ink-800">{s.title}</span>
									<span className="block text-micro leading-snug text-ink-600">{s.text}</span>
								</span>
							</div>
						</div>
					</div>
				))}

			</div>
		</section>
	);
}

/** Each setup step wears its own hue (operator, 2026-11-30: "use some color
 *  coding in the three tabs to highlight") — goal ember, data lagoon, workflow
 *  plum (the colour its branch takes on the map). Identity, not status: the hue
 *  never changes; "done" is a tick and the word. Literal class strings so
 *  Tailwind keeps them. */
const TONE = {
	ember: {
		head: "bg-ember-50 border-ember-200", icon: "text-ember-700", ring: "border-ember-400 text-ember-700", tick: "bg-ember-700 text-white", edge: "border-ember-200 border-t-4 border-t-ember-400",
		button: "inline-flex items-center gap-1.5 rounded-lg border border-ember-300 bg-ember-50 px-2.5 py-1 text-caption font-medium text-ember-800 transition-colors hover:bg-ember-100",
	},
	lagoon: {
		head: "bg-lagoon-50 border-lagoon-200", icon: "text-lagoon-700", ring: "border-lagoon-400 text-lagoon-700", tick: "bg-lagoon-700 text-white", edge: "border-lagoon-200 border-t-4 border-t-lagoon-400",
		button: "inline-flex items-center gap-1.5 rounded-lg border border-lagoon-300 bg-lagoon-50 px-2.5 py-1 text-caption font-medium text-lagoon-800 transition-colors hover:bg-lagoon-100",
	},
	plum: {
		head: "bg-plum-50 border-plum-200", icon: "text-plum-700", ring: "border-plum-400 text-plum-700", tick: "bg-plum-700 text-white", edge: "border-plum-200 border-t-4 border-t-plum-400",
		button: "inline-flex items-center gap-1.5 rounded-lg border border-plum-300 bg-plum-50 px-2.5 py-1 text-caption font-medium text-plum-800 transition-colors hover:bg-plum-100",
	},
} as const;

/** One numbered setup step: a tinted header (number, icon, title) over its content; the number becomes a tick when it's done. */
function SetupStep({ n, done, tone, icon: Icon, title, hint, children }: { n: number; done: boolean; tone: keyof typeof TONE; icon: LucideIcon; title: string; hint: string; children: React.ReactNode }) {
	const t = TONE[tone];
	return (
		<div data-setup-step={n} data-tone={tone} className={cn("overflow-hidden rounded-xl border bg-card shadow-e1", t.edge)}>
			<div className={cn("flex items-center gap-2 border-b px-3 py-1.5", t.head)}>
				<span aria-hidden className={cn("flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-micro font-semibold", done ? t.tick : cn("border border-dashed bg-card", t.ring))}>{done ? "✓" : n}</span>
				<Icon className={cn("h-3.5 w-3.5 flex-shrink-0", t.icon)} aria-hidden />
				<h3 className="text-caption font-semibold text-ink-900">{title}</h3>
				<span className="min-w-0 truncate text-micro text-ink-700">{done ? "done" : hint}</span>
			</div>
			<div className="px-3 py-2.5">{children}</div>
		</div>
	);
}
