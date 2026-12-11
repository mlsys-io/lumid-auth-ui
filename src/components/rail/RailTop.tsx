// RailTop — the chat rail's top panel on an app's workspace (2026-12-11). Operator:
// "the Try asking in the chatbox, the running job panel, the goals / best results /
// needs you / this week cards should be consolidated in the same area on the top of the
// chatbox" → "too busy; the chatbox area should be at least half height" → "the above
// content should be consolidated". ONE panel, one row of tabs, one area under it:
//
//   ● Running 1 · Summary · Ask My Serving Lab   ← tabs (Running only while something runs,
//   ┌──────────────────────────────────┐            Ask only while the chat is empty)
//   │ the chosen tab's content          │         ← scrolls inside itself
//   └──────────────────────────────────┘
//   … the chat (at least half the rail)
//
// Running = RunningNow (bare); Summary = the app page's summary tiles, portaled into
// #rail-summary-slot (ResearchDashboard inRail); Ask = example asks + what approving
// spends. The tab you pick is kept in this browser. All three stay mounted (inactive ones
// hidden), so the portal target and the Running poll never come and go with a click.

import { useEffect, useRef, useState } from "react";
import { MessageSquare, Zap } from "lucide-react";
import RunningNow from "@/components/RunningNow";
import { RAIL_SUMMARY_ID, RAIL_TAB_ASIDE_ID } from "@/components/rail/RailSection";
import { chatGreeting } from "@/lib/chat-greeting";
import { useDockedChatHasMessages } from "@/lib/rail-top";
import { cn } from "@/lib/utils";

type Tab = "running" | "summary" | "ask";
const TAB_KEY = "studio-rail:tab";
const readTab = (): Tab | null => {
	try { const v = localStorage.getItem(TAB_KEY); return v === "running" || v === "summary" || v === "ask" ? v : null; } catch { return null; }
};

export default function RailTop({ app, scope, title }: {
	/** The app whose page this is; none on the apps overview. */
	app?: string;
	/** The chat's scope (an app slug or a virtual scope) and its name, for the asks. */
	scope: string;
	title: string;
}) {
	const talking = useDockedChatHasMessages();
	const [running, setRunning] = useState(0);
	const [picked, setPicked] = useState<Tab | null>(readTab);
	const pick = (t: Tab) => { setPicked(t); try { localStorage.setItem(TAB_KEY, t); } catch { /* private mode */ } };
	const name = title.trim();
	const tabs: { id: Tab; label: string; count?: number }[] = [
		...(running > 0 ? [{ id: "running" as const, label: "Running", count: running }] : []),
		...(app ? [{ id: "summary" as const, label: "Summary" }] : []),
		...(!talking ? [{ id: "ask" as const, label: name ? `Ask ${name}` : "Try asking" }] : []),
	];
	// The picked tab when it is there; else what's running, else the summary, else the asks.
	const tab: Tab | null = tabs.find((t) => t.id === picked)?.id ?? tabs[0]?.id ?? null;
	// A run that starts while you are on the asks brings Running forward (not over a Summary you chose).
	const prevRunning = useRef(0);
	useEffect(() => {
		if (running > prevRunning.current && picked === "ask") setPicked("running");
		prevRunning.current = running;
	}, [running, picked]);

	return (
		<div data-rail-sections className={cn("flex flex-col", talking ? "max-h-[40vh]" : "max-h-[calc(50dvh-2rem)]", !tabs.length && "hidden")}>
			{tabs.length > 0 && (
				<div role="tablist" aria-label="Above the chat" className="flex flex-shrink-0 items-center gap-0.5 pb-2">
					{tabs.map((t) => (
						<button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-rail-tab={t.id} onClick={() => pick(t.id)}
							className={cn("inline-flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-meta transition-colors",
								tab === t.id ? "bg-ink-100 font-medium text-ink-900" : "text-ink-600 hover:bg-ink-50 hover:text-ink-900")}>
							{t.id === "running" && <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-lagoon-500 animate-lumen-breathe" aria-hidden />}
							<span className="truncate">{t.label}</span>
							{t.count != null && <span className="rounded bg-card px-1 font-mono text-nano tabular-nums text-ink-600">{t.count}</span>}
						</button>
					))}
					{app && <span id={RAIL_TAB_ASIDE_ID} hidden={tab !== "summary"} className="ml-auto flex-shrink-0 pl-2" />}
				</div>
			)}
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
				<div hidden={tab !== "running"}><RunningNow app={app} bare onCount={setRunning} /></div>
				{app && <div hidden={tab !== "summary"}><div id={RAIL_SUMMARY_ID} /></div>}
				{!talking && <div hidden={tab !== "ask"}><RailAsk scope={scope} title={title} /></div>}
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
