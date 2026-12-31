// ClaudeCodeButton — the terminal icon that sits beside the Ask buttons.
// It only holds a ref; the dialog (lazy) resolves it. A ref the grammar refuses draws nothing.

import { lazy, Suspense, useState } from "react";
import { SquareTerminal } from "lucide-react";
import { isCanonicalRef } from "@/lib/claude-code";
import { cn } from "@/lib/utils";

const Dialog = lazy(() => import("./ClaudeCodeDialog"));

export default function ClaudeCodeButton({ claudeRef, className, label, labeled = false }: {
	claudeRef: string | null | undefined;
	className?: string;
	/** Accessible name; defaults to "Open in Claude Code". */
	label?: string;
	/** Draw the words beside the icon (the app header). */
	labeled?: boolean;
}) {
	const [open, setOpen] = useState(false);
	if (!claudeRef || !isCanonicalRef(claudeRef)) return null;
	const name = label || "Open in Claude Code";
	return (
		<>
			<button type="button" data-testid="claude-code-button" data-claude-code={claudeRef} data-guide="claude_code.button" aria-label={name} title={`${name}: the commands to continue in your terminal`}
				onClick={(e) => { e.stopPropagation(); setOpen(true); }}
				// 40 px on a phone (a touch target; the header's icon was 32 px, 2026-12-21 fresh-user pass), 32 on a desktop.
				// A caller's own size (a panel's small icon row) is kept as given.
				className={cn("inline-flex flex-shrink-0 items-center justify-center gap-1.5 rounded-md text-ink-700 hover:bg-ink-100 hover:text-ink-900",
					className ? "h-8" : "h-10 lg:h-8",
					labeled ? "px-2 text-caption font-medium" : className ? "w-8" : "w-10 lg:w-8", className)}>
				<SquareTerminal className="h-4 w-4" aria-hidden />
				{labeled && <span>Claude Code</span>}
			</button>
			{open && <Suspense fallback={null}><Dialog claudeRef={claudeRef} onClose={() => setOpen(false)} /></Suspense>}
		</>
	);
}
