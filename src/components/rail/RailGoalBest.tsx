// RailGoalBest — the ONE line at the top of the chat rail: the app's goal and its best result, as a workflow's node
// tag says them (2026-12-16, operator: "do B" on tester item 4, "the four cards only show when the rail is collapsed,
// hard to find"). Not a tile and not a tab: the 2026-12-11 decision (Goals / Best results live on each workflow's tag)
// stands; this is a single row that makes them findable. Click selects that workflow on the map.

import { Target } from "lucide-react";
import { cn } from "@/lib/utils";

export default function RailGoalBest({ line, onSelect }: {
	line: { select: string; text: string; reached: boolean; others: string[] };
	onSelect: (id: string) => void;
}) {
	const title = [line.text, ...line.others].join("\n");
	return (
		<button type="button" onClick={() => onSelect(line.select)} title={title} data-rail-goal-best
			className="mb-2 flex w-full min-w-0 items-center gap-1.5 rounded-md border border-ink-200 bg-card px-2 py-1 text-left text-caption text-ink-800 hover:bg-ink-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
			<Target className={cn("h-3.5 w-3.5 flex-shrink-0", line.reached ? "text-gold-700" : "text-ink-600")} aria-hidden />
			<span className="min-w-0 flex-1 truncate">{line.text}</span>
			{line.others.length > 0 && <span className="flex-shrink-0 text-micro text-ink-600">+{line.others.length}</span>}
		</button>
	);
}
