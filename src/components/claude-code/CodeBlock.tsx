// CodeBlock — a command to copy, in the Claude Code dialog.

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/lib/save-text";

export default function CodeBlock({ text, label }: { text: string; label: string }) {
	const [done, setDone] = useState(false);
	const copy = async () => {
		if (await copyText(text)) { setDone(true); window.setTimeout(() => setDone(false), 1600); }
		else toast.error("Couldn't copy. Select the text and copy it by hand.");
	};
	return (
		// The copy button has its own column: a long line scrolls inside the code's box and never runs under it
		// (a right padding only pads the END of a scrolled line, so the clone line ran under the icon).
		<div className="flex items-start rounded-lg border border-ink-200 bg-ink-50">
			<pre aria-label={label} data-cc-block={label} data-testid="cc-command-block" tabIndex={0}
				className="min-w-0 flex-1 overflow-x-auto py-2.5 pl-3 pr-2 font-mono text-caption leading-relaxed text-ink-900">{text}</pre>
			<button type="button" onClick={copy} aria-label={`Copy: ${label}`} title="Copy" data-cc-copy
				className="m-1.5 inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-ink-50 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
				{done ? <Check className="h-3.5 w-3.5 text-gold-700" /> : <Copy className="h-3.5 w-3.5" />}
			</button>
		</div>
	);
}
