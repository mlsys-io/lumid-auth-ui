// MapHelp — the research map's two help buttons, each opening a pop-up in the
// centre of the screen (2026-12-06, operator: "what's on the graph, and mouse
// instruction use pop up panel on the center. use SF, LA as example"). They
// used to be hover tooltips under the buttons, in the map's corner: small,
// gone the moment the pointer left, and unreachable by a tap.
//
//   tree icon   → "What's on the graph": the four words (lib/research-taxonomy),
//                 each drawn as the graph draws it, and one worked example
//   mouse icon  → "Moving around the map": every gesture, key and control

import { useState, type ReactNode, type SyntheticEvent } from "react";
import { Play, RotateCcw } from "lucide-react";
import { FormDialog } from "@/components/ui/form-dialog";
import { taxonomy, taxonomyExample, type TaxonomyEntry } from "@/lib/research-taxonomy";
import { NORMAL_WORDS, type AppWords } from "@/lib/app-labels";
import { cn } from "@/lib/utils";

/** A mouse drawn small, with the parts a gesture uses filled in. */
export function MouseGlyph({ left, right, wheel, className = "w-3 h-4" }: { left?: boolean; right?: boolean; wheel?: boolean; className?: string }) {
	return (
		<svg viewBox="0 0 12 16" className={className} aria-hidden>
			{left && <path d="M6 1 H5 A4 4 0 0 0 1 5 V6.5 H6 Z" className="fill-plum-500" />}
			{right && <path d="M6 1 H7 A4 4 0 0 1 11 5 V6.5 H6 Z" className="fill-plum-500" />}
			<rect x="1" y="1" width="10" height="14" rx="5" className="fill-none stroke-current" strokeWidth="1.2" />
			<path d="M1 6.5 H11 M6 1 V6.5" className="stroke-current" strokeWidth="1.2" fill="none" />
			<rect x={wheel ? 4.5 : 5} y="2.4" width={wheel ? 3 : 2} height={wheel ? 3.4 : 2.6} rx="1" className={wheel ? "fill-plum-500" : "fill-current"} />
		</svg>
	);
}

/** Two fingertips dragged down: the trackpad / touch move. */
function TwoFingerGlyph({ className = "w-4 h-4" }: { className?: string }) {
	return (
		<svg viewBox="0 0 16 16" className={className} aria-hidden>
			<circle cx="5" cy="4.5" r="2.4" className="fill-plum-500" />
			<circle cx="11" cy="4.5" r="2.4" className="fill-plum-500" />
			<path d="M5 8.5 V14 M3.4 12.4 L5 14 L6.6 12.4 M11 8.5 V14 M9.4 12.4 L11 14 L12.6 12.4" className="stroke-current" strokeWidth="1.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

/** Each word drawn the way the graph draws it, so the key reads against the map. */
export function TaxonomyGlyph({ id }: { id: TaxonomyEntry["id"] }) {
	const dot = "inline-block rounded-full";
	switch (id) {
		case "workflow": return <span className={cn(dot, "h-3 w-3 bg-plum-500 ring-[3px] ring-plum-200/60")} />;
		case "experiment": return <span className={cn(dot, "h-2.5 w-2.5 bg-plum-400 ring-[3px] ring-plum-200/60")} />;
		case "run": return <span className="inline-flex gap-[2px]">{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 rounded-sm bg-gold-500" />)}</span>;
	}
}

const btnCls = "w-7 h-7 inline-flex items-center justify-center rounded-lg border border-ink-200 bg-card/90 text-ink-700 hover:text-ink-900 hover:border-ink-300 shadow-e1";
// The dialog is portaled, but React still bubbles its events through the map:
// a click inside must not select or deselect a node, a key must not move it.
const stop = (e: SyntheticEvent) => e.stopPropagation();

function HelpButton({ label, glyph, title, description, children, testId, className }: {
	label: string; glyph: ReactNode; title: string; description: string; children: ReactNode; testId: string; className?: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button type="button" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open}
				onClick={(e) => { e.stopPropagation(); setOpen(true); }} className={className ?? btnCls}>
				{glyph}
			</button>
			{open && (
				<div onClick={stop} onPointerDown={stop} onKeyDown={stop} onWheel={stop} onContextMenu={stop} data-map-help={testId}>
					<FormDialog size="md" label={title} title={title} description={description} onClose={() => setOpen(false)}>
						{children}
					</FormDialog>
				</div>
			)}
		</>
	);
}

/** "What's on the graph": the four words, whether each runs, one worked example. */
export function TaxonomyHelp({ words: L = NORMAL_WORDS }: { words?: AppWords }) {
	const TAXONOMY = taxonomy(L);
	return (
		<HelpButton testId="graph" label="What's on the graph" title="What's on the graph"
			description={`From left to right: what you run, and the questions you ask of it. Each press leaves ${L.a("run")}.`}
			glyph={
				<svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
					<path d="M4 8 C7 8 7 3.5 11 3.5 M4 8 C7 8 7 12.5 11 12.5" className="fill-none stroke-current" strokeWidth="1.3" />
					<circle cx="3.5" cy="8" r="2.2" className="fill-plum-500" />
					<circle cx="12" cy="3.5" r="1.7" className="fill-current" />
					<circle cx="12" cy="12.5" r="1.7" className="fill-current" />
				</svg>
			}>
			<dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
				{TAXONOMY.map((t) => (
					<div key={t.id} className="flex items-start gap-2.5">
						<span className="mt-1 inline-flex w-5 shrink-0 justify-center"><TaxonomyGlyph id={t.id} /></span>
						<div className="min-w-0">
							<dt className="flex flex-wrap items-baseline gap-x-2 text-meta font-medium text-ink-900">
								{t.term}
								<span className={cn("text-caption font-normal", t.runnable ? "text-gold-700" : "text-ink-600")}>{t.runnable ? <><Play className="mr-0.5 inline h-3 w-3 -translate-y-px" aria-hidden />{t.runs}</> : t.runs}</span>
							</dt>
							<dd className="text-caption leading-snug text-ink-700">{t.what}</dd>
						</div>
					</div>
				))}
			</dl>
			<div className="rounded-lg border border-ink-200 bg-ink-50 px-4 py-3">
				<div className="eyebrow mb-2">For example — should I take an umbrella?</div>
				<ul className="grid gap-1" data-example>
					{taxonomyExample(L).map((r, i) => {
						const term = TAXONOMY.find((t) => t.id === r.kind)?.term ?? r.kind;
						return (
							<li key={i} className="flex items-center gap-2 text-caption text-ink-800">
								<span className="flex min-w-0 flex-1 items-center gap-2" style={{ paddingLeft: `${r.depth * 20}px` }}>
									{r.depth > 0 && <span className="-mt-2 h-3 w-2.5 shrink-0 rounded-bl border-b border-l border-ink-300" aria-hidden />}
									<span className="inline-flex w-4 shrink-0 justify-center"><TaxonomyGlyph id={r.kind} /></span>
									<span className="min-w-0 truncate">{r.text}</span>
								</span>
								<span className="shrink-0 text-micro text-ink-600">{L.custom ? L.one(r.kind) : term.toLowerCase()}</span>
							</li>
						);
					})}
				</ul>
				<p className="mt-2 text-caption text-ink-700">The {L.one("experiment")} is one dot: San Francisco and Los Angeles are written on it, not drawn as dots of their own. Pressing Run on it runs Umbrella check once per city, and the city with the higher number leads.</p>
			</div>
		</HelpButton>
	);
}

/** "Moving around the map": every gesture, key and control, in one list. */
export function MouseHelp({ words: L = NORMAL_WORDS }: { words?: AppWords }) {
	const rows: Array<[ReactNode, ReactNode]> = [
		[<MouseGlyph left className="w-4 h-6" />, "Drag to move the map."],
		[<MouseGlyph wheel className="w-4 h-6" />, "Scroll the wheel to zoom in and out."],
		[<MouseGlyph right className="w-4 h-6" />, "Right-drag, or hold shift and drag, to tilt and turn it."],
		[<TwoFingerGlyph className="w-5 h-5" />, "On a trackpad or a phone: drag with two fingers to move, pinch to zoom."],
		[<TaxonomyGlyph id="experiment" />, <>Click a dot or its name to open it — say <i>Which city needs one?</i> — in the panel beside the map, with each city's result.</>],
		[<span className="rounded-full border border-ink-300 bg-card px-1.5 text-nano text-ink-700">+2</span>, <>Click <b className="font-medium">+N</b> under a dot to unfold what's under it ({L.a("workflow")}'s {L.many("experiment")} and the {L.many("workflow")} made from it); <b className="font-medium">−</b> folds it again.</>],
		[<span className="font-mono text-caption text-ink-700">←→</span>, "Arrow keys move it; shift and an arrow tilt it."],
		[<RotateCcw className="h-4 w-4" aria-hidden />, `Back to the start: the app and its ${L.many("workflow")}, as the map first opens.`],
	];
	return (
		<HelpButton testId="move" label="How to move around the map" title="Moving around the map"
			description="The map never turns on its own — it moves only when you move it."
			glyph={<MouseGlyph left right />}>
			<ul className="grid gap-3">
				{rows.map(([icon, words], i) => (
					<li key={i} className="flex items-center gap-3 text-meta text-ink-800">
						<span className="inline-flex w-7 shrink-0 justify-center text-ink-600">{icon}</span>
						<span className="min-w-0">{words}</span>
					</li>
				))}
			</ul>
		</HelpButton>
	);
}

/** The goal landscape's mouse help (2026-12-13, operator: "the narrative under the 3d plot is not necessary; now a mouse
 *  operation button like the research graph"): the map's moves, then how to read the plot — what used to be its
 *  sentence under it. */
export function PlotMouseHelp({ className, metric, meshes, words: L = NORMAL_WORDS }: { words?: AppWords; className?: string; metric: string; meshes?: boolean }) {
	const rows: Array<[ReactNode, ReactNode]> = [
		[<MouseGlyph left className="w-4 h-6" />, "Drag to move the plot."],
		[<MouseGlyph wheel className="w-4 h-6" />, "Hold Ctrl (⌘) and scroll to zoom in and out, about the pointer. Zoomed in, the wheel alone zooms; at the start it scrolls the page."],
		[<MouseGlyph right className="w-4 h-6" />, "Right-drag, or hold shift and drag, to turn and tilt it."],
		[<TwoFingerGlyph className="w-5 h-5" />, "On a trackpad or a phone: pinch to zoom, drag with two fingers to move."],
		[<span className="font-mono text-caption text-ink-700">←→</span>, "Arrow keys move it; shift and an arrow turn it. + and − zoom."],
		[<RotateCcw className="h-4 w-4" aria-hidden />, "Back to the start (or double-click the plot)."],
		[<span className="inline-block h-3 w-3 rounded-full bg-ink-700" />, <>Point at a dot for its {L.one("run")}; click it to open the {L.one("run")}.</>],
		[<span className="font-mono text-caption text-ink-700">↑</span>, meshes
			? <>The floor&apos;s axes are the settings you picked; height is <b className="font-medium">{metric}</b>, better up. A surface joins the average of the {L.many("run")} at each setting; {L.many("experiment")} scoring another number get a second surface, on its own scale.</>
			: <>Height is <b className="font-medium">{metric}</b>, better up. {L.Many("run")} with alike settings sit close on the floor.</>],
		[<span className="inline-flex gap-0.5"><span className="inline-block h-2.5 w-2.5 rounded-full bg-gold-500" /><span className="inline-block h-2.5 w-2.5 rounded-full border-[1.5px] border-gold-600 bg-card" /></span>,
			<>Each {L.one("experiment")} is a shade of its {L.one("workflow")}&apos;s colour, as on the map. Filled meets the goal; hollow misses it.</>],
	];
	return (
		<HelpButton testId="plot-move" label="How to move around the plot" title="Moving around the plot"
			description={`Each dot is one ${L.one("run")} of this ${L.one("workflow")}'s ${L.many("experiment")}.`} glyph={<MouseGlyph left right className="w-2.5 h-3.5" />} className={className}>
			<ul className="grid gap-3">
				{rows.map(([icon, words], i) => (
					<li key={i} className="flex items-center gap-3 text-meta text-ink-800">
						<span className="inline-flex w-7 shrink-0 justify-center text-ink-600">{icon}</span>
						<span className="min-w-0">{words}</span>
					</li>
				))}
			</ul>
		</HelpButton>
	);
}
