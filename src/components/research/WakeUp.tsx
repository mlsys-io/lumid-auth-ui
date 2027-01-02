// WakeUp — an archived session, in its panel: what that means, and the way back. An open terminal is asked to open it,
// with the same request as "Switch <terminal> to this"; with none open, the Claude Code dialog says what to type.

import { lazy, Suspense, useState } from "react";
import { Moon } from "lucide-react";
import { Button } from "@/components/ui/button";
import SwitchTerminal from "@/components/claude-code/SwitchTerminal";
import { useTerminals } from "@/hooks/useTerminals";
import { agoWords, sessionCommand } from "@/lib/claude-code";
import type { AppWords } from "@/lib/app-labels";

const Dialog = lazy(() => import("@/components/claude-code/ClaudeCodeDialog"));
const NOT_LOOKED_UP = {};

export default function WakeUp({ claudeRef, sleptAt, L }: { claudeRef: string; sleptAt?: string; L: AppWords }) {
	const terminals = useTerminals();
	const [open, setOpen] = useState(false);
	const ago = sleptAt ? agoWords(sleptAt, Date.now()) : "";
	return (
		<section aria-label="Archived" className="space-y-2 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2.5" data-exp-archived>
			<p className="flex items-start gap-2 text-caption text-ink-700">
				<Moon aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
				<span>This {L.one("experiment")} was archived{ago ? ` ${ago}` : ""}. Its notes and branches are kept, and Claude goes on from its summary.</span>
			</p>
			{terminals.length > 0
				? <SwitchTerminal wake claudeRef={claudeRef} res={NOT_LOOKED_UP} openCommand={sessionCommand(claudeRef) ?? `/mcp__lumid__open ${claudeRef}`} typed />
				: <Button type="button" size="sm" variant="accent" onClick={() => setOpen(true)} data-wake-up>Wake up</Button>}
			{open && <Suspense fallback={null}><Dialog claudeRef={claudeRef} onClose={() => setOpen(false)} /></Suspense>}
		</section>
	);
}
