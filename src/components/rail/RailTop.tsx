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

import { useEffect, useState } from "react";
import RunningNow from "@/components/RunningNow";
import { RAIL_SUMMARY_ID, RAIL_TAB_ASIDE_ID, RAIL_TILE_TABS_ID, RailTab, RailTabCount } from "@/components/rail/RailSection";
import { setRailSummaryShown, setRailTab, useDockedChatHasMessages, useRailTab } from "@/lib/rail-top";
import { cn } from "@/lib/utils";

export default function RailTop({ app }: {
	/** The app whose page this is; none on the apps overview. */
	app?: string;
}) {
	const talking = useDockedChatHasMessages();
	const [running, setRunning] = useState(0);
	const picked = useRailTab();
	// What the panel shows: the picked tab when it is there; a tile tab ("tile:…") means the
	// app's summary (ResearchDashboard draws those tabs and the tile). Else what's running,
	// else the summary. (A kept "ask" from before the Ask tab went falls through.)
	const mode: "running" | "summary" | null =
		picked === "running" && running > 0 ? "running"
			: picked?.startsWith("tile:") && app ? "summary"
				: running > 0 ? "running" : app ? "summary" : null;
	useEffect(() => { setRailSummaryShown(mode === "summary"); }, [mode]);
	useEffect(() => () => setRailSummaryShown(false), []);
	return (
		<div data-rail-sections className={cn("flex flex-col", talking ? "max-h-[40vh]" : "max-h-[calc(50dvh-2rem)]", !mode && "hidden")}>
			<div className="flex flex-shrink-0 items-center gap-2 pb-2">
				<div role="tablist" aria-label="Above the chat"
					className="flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-ink-50 p-0.5 [scrollbar-width:none]">
					{running > 0 && (
						<RailTab tab="running" active={mode === "running"} onClick={() => setRailTab("running")}>
							<span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-hidden />Running<RailTabCount n={running} />
						</RailTab>
					)}
					{/* The app's summary tiles, one tab each (portaled in by the app page). */}
					{app && <span id={RAIL_TILE_TABS_ID} className="contents" />}
				</div>
				{app && <span id={RAIL_TAB_ASIDE_ID} hidden={mode !== "summary"} className="ml-auto flex-shrink-0" />}
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-0.5 pb-3">
				<div hidden={mode !== "running"}><RunningNow app={app} onlyApp={!!app} bare onCount={setRunning} /></div>
				{app && <div hidden={mode !== "summary"}><div id={RAIL_SUMMARY_ID} /></div>}
			</div>
		</div>
	);
}
