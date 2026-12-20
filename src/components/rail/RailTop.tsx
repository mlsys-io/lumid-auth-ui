// RailTop — the chat rail's top panel on an app's workspace (2026-12-11). Operator:
// "the Try asking in the chatbox, the running job panel, the goals / best results /
// needs you / this week cards should be consolidated in the same area on the top of the
// chatbox" → "too busy; the chatbox area should be at least half height" → "consolidated"
// → "you may use tabs to organize" → "the 'ask' tab is not useful, absorb those text into
// the chatbox itself (randomly generate one good question)". ONE panel, one row of tabs,
// one area under it:
//
//   [● Running 1 | Goals | Best results | Needs you | This week]   ⚙   ← tabs (Running only while
//   the chosen tab's content, scrolling inside itself                     something runs; the rest
//   … the chat (at least half the rail; its empty box offers one question)   are the app's tiles)
//
// Running = RunningNow (bare; on an app's page only that app's runs and data jobs); the
// tile tabs and the chosen tile are ResearchDashboard inRail's, portaled into
// #rail-tile-tabs and #rail-summary-slot. The tab you pick is kept in this browser
// (lib/rail-top). Both stay mounted (the inactive one hidden), so the portal target and
// the Running poll never come and go with a click.

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useCollapse } from "@/hooks/useCollapse";
import RunningNow from "@/components/RunningNow";
import { RAIL_GOAL_ID, RAIL_SUMMARY_ID, RailStackHeading } from "@/components/rail/RailSection";
import { setRailSummaryShown, useDockedChatHasMessages } from "@/lib/rail-top";
import { cn } from "@/lib/utils";

// No tabs (2026-12-12, operator: "the running jobs … are not by default shown. Can you just put them above the this
// week dots? no tabs then"). One stack: what runs now (only while something does), then the app's summary tiles,
// each under its own heading. Running first, because a run in flight is what a person came to check; each tile
// opens that run's live page (its steps, logs, place in line).
export default function RailTop({ app }: {
	/** The app whose page this is; none on the apps overview. */
	app?: string;
}) {
	const talking = useDockedChatHasMessages();
	const [running, setRunning] = useState(0);
	// The running cards fold to their heading (round 15: with four runs the chat kept under a third of the height and
	// This week was cut off). A per-browser choice; the box stays mounted so the count and the poll go on.
	const [runFolded, toggleRun] = useCollapse("rail-top:running-folded", false);
	// Shown only when it has something to show (2026-12-20, phone chat takeover: the map that fills the goal and
	// summary slots is not on screen there, and the empty panel still took a strip above the chat). The slots stay
	// mounted either way (they are portal targets); a MutationObserver sees them fill and empty.
	const root = useRef<HTMLDivElement>(null);
	const [filled, setFilled] = useState(false);
	useEffect(() => {
		const el = root.current;
		if (!el) return;
		const check = () => setFilled(!!el.querySelector(`#${RAIL_GOAL_ID} > *, #${RAIL_SUMMARY_ID} > *`));
		check();
		const mo = new MutationObserver(check);
		mo.observe(el, { childList: true, subtree: true });
		return () => mo.disconnect();
	}, [app]);
	const shown = running > 0 || filled;
	useEffect(() => { setRailSummaryShown(!!app); }, [app]);
	useEffect(() => () => setRailSummaryShown(false), []);
	return (
		<div ref={root} data-rail-sections data-rail-empty={shown ? undefined : ""} className={cn("flex flex-col", talking ? "max-h-[40vh]" : "max-h-[calc(50dvh-2rem)]", !shown && "hidden")}>
			{/* ONE line, above Running: the app's goal and best (2026-12-16, operator: "do B", tester item 4). It is the
			    only goal / best in the rail; each workflow's own are on its node's tag. The map portals it in. */}
			{app && <div id={RAIL_GOAL_ID} className="empty:hidden" />}
			<div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-0.5 pb-3">
				{/* Unfolds rather than snapping in and shoving the chat down (2026-12-13, operator: "the running job
				    boxes appear very abrupt"); the animation restarts each time the section is shown again. */}
				<section hidden={running === 0} aria-label="Running now" data-rail-running className="animate-lumen-unfold">
					<RailStackHeading>
						<button type="button" onClick={toggleRun} aria-expanded={!runFolded} data-rail-running-toggle
							title={runFolded ? "Show the running tasks" : "Fold the running tasks"}
							className="-ml-0.5 inline-flex min-w-0 items-center gap-1.5 rounded px-0.5 hover:bg-ink-50">
							{runFolded ? <ChevronRight className="h-3 w-3 flex-shrink-0 text-ink-600" aria-hidden /> : <ChevronDown className="h-3 w-3 flex-shrink-0 text-ink-600" aria-hidden />}
							<span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-hidden />
							Running <span className="font-normal tabular-nums text-ink-600">· {running}</span>
						</button>
					</RailStackHeading>
					<div hidden={runFolded} data-rail-running-body><RunningNow app={app} onlyApp={!!app} bare onCount={setRunning} /></div>
				</section>
				{app && <div id={RAIL_SUMMARY_ID} />}
			</div>
		</div>
	);
}
