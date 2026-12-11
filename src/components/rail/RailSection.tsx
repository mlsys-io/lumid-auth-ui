// RailSection — one section of the chat rail's top stack (2026-12-11, operator:
// "the Try asking in the chatbox, the running job panel, the goals / best results /
// needs you / this week cards should be consolidated in the same area on the top of
// the chatbox, like the running job panel now"). Every section has the Running
// panel's heading: a chevron, its name, an optional count; shut or open is kept in
// this browser per section (`useCollapse`).

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** The id of the rail's Summary slot; the app page portals its summary tiles into it. */
export const RAIL_SUMMARY_ID = "rail-summary-slot";
/** The right end of the rail panel's tab row, shown while Summary is the tab; the summary puts Customize there. */
export const RAIL_TAB_ASIDE_ID = "rail-tab-aside";
/** Where the app's summary tiles put their tabs, between Running and Ask. */
export const RAIL_TILE_TABS_ID = "rail-tile-tabs";

/** One tab of the rail panel's tab row. */
export function RailTab({ active, onClick, children, tab }: { active: boolean; onClick: () => void; children: ReactNode; tab: string }) {
	return (
		<button type="button" role="tab" aria-selected={active} data-rail-tab={tab} onClick={onClick}
			className={cn("inline-flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-meta transition-colors",
				active ? "bg-ink-100 font-medium text-ink-900" : "text-ink-600 hover:bg-ink-50 hover:text-ink-900")}>
			{children}
		</button>
	);
}

/** A tab's count. */
export const RailTabCount = ({ n }: { n: number }) => <span className="rounded bg-card px-1 font-mono text-nano tabular-nums text-ink-600">{n}</span>;

export function RailHeading({ label, count, collapsed, onToggle, title, aside }: {
	label: string;
	count?: number;
	collapsed: boolean;
	onToggle: () => void;
	title?: string;
	/** A small action at the right end of the row (e.g. Customize), outside the toggle. */
	aside?: ReactNode;
}) {
	return (
		<div className="flex items-center gap-2">
			<button type="button" onClick={onToggle} aria-expanded={!collapsed} title={title} data-rail-heading={label}
				className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1 text-meta text-ink-600 transition-colors hover:text-ink-900">
				<ChevronDown className={cn("h-3.5 w-3.5 flex-shrink-0 transition-transform duration-150", collapsed && "-rotate-90")} aria-hidden />
				<span className="truncate">{label}</span>
				{count != null && (
					<span className="ml-auto min-w-[1.25rem] rounded bg-muted px-1 text-center font-mono text-nano tabular-nums text-ink-600">{count}</span>
				)}
			</button>
			{aside}
		</div>
	);
}
