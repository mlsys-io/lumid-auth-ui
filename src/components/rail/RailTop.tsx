// RailTop — the chat rail's top stack on an app's workspace (2026-12-11): one
// area above the chat, every part a collapsible section with the Running panel's
// heading, hairlines between them:
//
//   ⌄ Running                         [2]   running tiles (RunningNow; gone when nothing runs)
//   ⌄ Summary                               the app's Goal / Best results / Needs you / This week
//                                            (ResearchDashboard, portaled in by the app page)
//   ⌄ Ask My Serving Lab                    example asks (pre-fill the composer) + what approving spends
//
// While the chat is empty the stack may fill the rail down to the composer; once a
// conversation starts it keeps to the top 40% and the asks step aside. When the rail
// is closed (or on a phone) the summary tiles go back above the map.

import { MessageSquare, Zap } from "lucide-react";
import RunningNow from "@/components/RunningNow";
import { RAIL_SUMMARY_ID, RailHeading } from "@/components/rail/RailSection";
import { chatGreeting } from "@/lib/chat-greeting";
import { useCollapse } from "@/hooks/useCollapse";
import { useDockedChatHasMessages } from "@/lib/rail-top";
import { cn } from "@/lib/utils";

export default function RailTop({ app, scope, title }: {
	/** The app whose page this is; none on the apps overview. */
	app?: string;
	/** The chat's scope (an app slug or a virtual scope) and its name, for the asks. */
	scope: string;
	title: string;
}) {
	// While the chat is empty the stack may take the rail down to the composer; once a
	// conversation starts it keeps to the top 40% (scrolling inside itself) and the
	// example asks step aside, as the old in-chat greeting did.
	const talking = useDockedChatHasMessages();
	return (
		<div data-rail-sections className={cn("flex flex-col", talking ? "max-h-[40vh]" : "max-h-[calc(100dvh-15rem)]")}>
			{/* Running and Summary scroll; the asks stay put just above the composer. */}
			<div className="min-h-0 flex-1 divide-y divide-ink-100 overflow-y-auto overscroll-contain">
				<RunningNow app={app} />
				{app && <div id={RAIL_SUMMARY_ID} className="py-1.5 empty:hidden" />}
			</div>
			{!talking && <div className="flex-shrink-0 border-t border-ink-100"><RailAsk scope={scope} title={title} /></div>}
		</div>
	);
}

/** The example asks, as a section. Each one pre-fills the composer; the person presses send. */
export function RailAsk({ scope, title }: { scope: string; title: string }) {
	const g = chatGreeting(scope, title);
	const [collapsed, toggle] = useCollapse("studio-rail:ask", false);
	const name = title.trim();
	const prefill = (prompt: string) => {
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: { prompt } }));
		requestAnimationFrame(() => (document.querySelector('textarea[aria-label="Message the assistant"]') as HTMLTextAreaElement | null)?.focus());
	};
	return (
		<section aria-label="Try asking" className="space-y-1.5 py-1.5" data-chat-greeting>
			<RailHeading label={name ? `Ask ${name}` : "Try asking"} collapsed={collapsed} onToggle={toggle} title={g.line} />
			{!collapsed && (
				<div className="space-y-1">
					{g.examples.map((ex) => (
						<button key={ex} type="button" onClick={() => prefill(ex)}
							className="flex w-full items-start gap-2 rounded-lg border border-ink-200 bg-card px-2.5 py-1.5 text-left text-caption text-ink-700 transition-colors hover:border-ink-300 hover:text-ink-900">
							<MessageSquare className="mt-0.5 h-3 w-3 flex-shrink-0 text-ink-500" aria-hidden />
							<span>{ex}</span>
						</button>
					))}
					{g.spendNote && (
						<p className="flex items-start gap-1.5 px-0.5 pt-0.5 text-micro text-ink-600">
							<Zap className="mt-px h-3 w-3 flex-shrink-0 text-ember-700" aria-hidden />
							<span>{g.spendNote}</span>
						</p>
					)}
				</div>
			)}
		</section>
	);
}
