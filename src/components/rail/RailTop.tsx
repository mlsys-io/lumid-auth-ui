// RailTop — the chat rail's top panel on an app's workspace (2026-12-11). Operator:
// "the Try asking in the chatbox, the running job panel, the goals / best results /
// needs you / this week cards should be consolidated in the same area on the top of the
// chatbox" → "too busy; the chatbox area should be at least half height" → "the above
// content should be consolidated". ONE panel, one row of tabs, one area under it:
//
//   ● Running 1 · Goals · Best results · Needs you · This week · Ask   ← tabs (Running only while
//   ┌──────────────────────────────────┐   something runs, Ask only while the chat is empty;
//                                          the middle ones are the app's own summary tiles)
//   │ the chosen tab's content          │         ← scrolls inside itself
//   └──────────────────────────────────┘
//   … the chat (at least half the rail)
//
// Running = RunningNow (bare; on an app's page only that app's runs and data jobs); the
// tile tabs and the chosen tile are ResearchDashboard inRail's, portaled into
// #rail-tile-tabs and #rail-summary-slot ("you may use tabs to organize"); Ask = example
// asks + what approving spends. The tab you pick is kept in this browser (lib/rail-top). All three stay mounted (inactive ones
// hidden), so the portal target and the Running poll never come and go with a click.

import { useEffect, useRef, useState } from "react";
import { MessageSquare, Zap } from "lucide-react";
import RunningNow from "@/components/RunningNow";
import { RAIL_SUMMARY_ID, RAIL_TAB_ASIDE_ID, RAIL_TILE_TABS_ID, RailTab, RailTabCount } from "@/components/rail/RailSection";
import { chatGreeting } from "@/lib/chat-greeting";
import { setRailSummaryShown, setRailTab, useDockedChatHasMessages, useRailTab } from "@/lib/rail-top";
import { cn } from "@/lib/utils";

export default function RailTop({ app, scope, title }: {
	/** The app whose page this is; none on the apps overview. */
	app?: string;
	/** The chat's scope (an app slug or a virtual scope) and its name, for the asks. */
	scope: string;
	title: string;
}) {
	const talking = useDockedChatHasMessages();
	const [running, setRunning] = useState(0);
	const picked = useRailTab();
	// What the panel shows: the picked tab when it is there; a tile tab ("tile:…") means the
	// app's summary (ResearchDashboard draws those tabs and the tile). Else what's running,
	// else the summary, else the asks.
	const mode: "running" | "summary" | "ask" | null =
		picked === "running" && running > 0 ? "running"
			: picked === "ask" && !talking ? "ask"
				: picked?.startsWith("tile:") && app ? "summary"
					: running > 0 ? "running" : app ? "summary" : !talking ? "ask" : null;
	useEffect(() => { setRailSummaryShown(mode === "summary"); }, [mode]);
	useEffect(() => () => setRailSummaryShown(false), []);
	// A run that starts while you are on the asks brings Running forward (not over a tile you chose).
	const prevRunning = useRef(0);
	useEffect(() => {
		if (running > prevRunning.current && picked === "ask") setRailTab("running");
		prevRunning.current = running;
	}, [running, picked]);

	return (
		<div data-rail-sections className={cn("flex flex-col", talking ? "max-h-[40vh]" : "max-h-[calc(50dvh-2rem)]", !mode && "hidden")}>
			<div role="tablist" aria-label="Above the chat" className="flex flex-shrink-0 items-center gap-0.5 overflow-x-auto pb-2 [scrollbar-width:none]">
				{running > 0 && (
					<RailTab tab="running" active={mode === "running"} onClick={() => setRailTab("running")}>
						<span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-hidden />Running<RailTabCount n={running} />
					</RailTab>
				)}
				{/* The app's summary tiles, one tab each (portaled in by the app page). */}
				{app && <span id={RAIL_TILE_TABS_ID} className="contents" />}
				{!talking && <RailTab tab="ask" active={mode === "ask"} onClick={() => setRailTab("ask")}>Ask</RailTab>}
				{app && <span id={RAIL_TAB_ASIDE_ID} hidden={mode !== "summary"} className="ml-auto flex-shrink-0 pl-2" />}
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
				<div hidden={mode !== "running"}><RunningNow app={app} onlyApp={!!app} bare onCount={setRunning} /></div>
				{app && <div hidden={mode !== "summary"}><div id={RAIL_SUMMARY_ID} /></div>}
				{!talking && <div hidden={mode !== "ask"}><RailAsk scope={scope} title={title} /></div>}
			</div>
		</div>
	);
}

/** The example asks. Each one pre-fills the composer; the person presses send. */
export function RailAsk({ scope, title }: { scope: string; title: string }) {
	const g = chatGreeting(scope, title);
	const prefill = (prompt: string) => {
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt } }));
		requestAnimationFrame(() => (document.querySelector('textarea[aria-label="Message the assistant"]') as HTMLTextAreaElement | null)?.focus());
	};
	return (
		<section aria-label="Try asking" className="space-y-1" data-chat-greeting>
			{g.examples.map((ex) => (
				<button key={ex} type="button" onClick={() => prefill(ex)} title={ex}
					className="flex w-full items-center gap-2 rounded-md border border-ink-200 bg-card px-2 py-1 text-left text-caption text-ink-700 transition-colors hover:border-ink-300 hover:text-ink-900">
					<MessageSquare className="h-3 w-3 flex-shrink-0 text-ink-500" aria-hidden />
					<span className="min-w-0 truncate">{ex}</span>
				</button>
			))}
			{g.spendNote && (
				<p className="flex items-start gap-1.5 px-0.5 pt-0.5 text-micro text-ink-600">
					<Zap className="mt-px h-3 w-3 flex-shrink-0 text-ember-700" aria-hidden />
					<span>{g.spendNote}</span>
				</p>
			)}
		</section>
	);
}
