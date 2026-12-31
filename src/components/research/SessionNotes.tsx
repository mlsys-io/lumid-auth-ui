// SessionNotes — what a Claude Code session is about and where it stands, in its panel: the notes the plugin keeps, and
// how its last /lumid:check ended (lib/session-notes). Nothing when there is none.

import { useState } from "react";
import { Check, Minus, X } from "lucide-react";
import { clockWords, WORK_TONE } from "@/components/research/WorkStatus";
import type { AppWords } from "@/lib/app-labels";
import { lastCheckWords, secondsWords, type LastCheck, type SessionNotes as Notes } from "@/lib/session-notes";
import { cn } from "@/lib/utils";

/** Lines of each section before "Show all". */
const SHORT = 3;

/** "10:32 AM", with the day when it isn't today. */
function whenWords(iso: string): string {
	const d = new Date(iso);
	return d.toDateString() === new Date().toDateString() ? clockWords(iso) : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clockWords(iso)}`;
}

export default function SessionNotes({ notes }: { notes: Notes }) {
	const [all, setAll] = useState(false);
	if (!notes.sections.length) return null;
	const hidden = notes.sections.reduce((n, s) => n + Math.max(0, s.lines.length - SHORT), 0);
	return (
		<section aria-label="Notes" className="space-y-1.5" data-exp-notes>
			<div className="flex items-baseline gap-2">
				<h3 className="eyebrow">Notes</h3>
				{notes.savedAt && <span className="ml-auto text-micro text-ink-600">saved {whenWords(notes.savedAt)}</span>}
			</div>
			<dl className="space-y-1.5 text-caption leading-relaxed">
				{notes.sections.map((s) => {
					// The latest finished work is at the end of its list.
					const lines = all ? s.lines : s.name === "Done" || s.name === "Decisions" ? s.lines.slice(-SHORT) : s.lines.slice(0, SHORT);
					return (
						<div key={s.name} data-notes-section={s.name}>
							<dt className="font-medium text-ink-900">{s.name}</dt>
							<dd><ul className="list-disc space-y-0.5 pl-4 text-ink-700 marker:text-ink-300">{lines.map((l, i) => <li key={i} className="break-words">{l}</li>)}</ul></dd>
						</div>
					);
				})}
			</dl>
			{(hidden > 0 || all) && (
				<button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="text-micro text-ink-700 underline decoration-dotted hover:text-ink-900">{all ? "Show less" : `Show ${hidden} more`}</button>
			)}
		</section>
	);
}

const MARK = { passed: { Icon: Check, tone: "ok", word: "passed" }, failed: { Icon: X, tone: "failing", word: "failed" }, "not run": { Icon: Minus, tone: "idle", word: "did not run" } } as const;

export function LastCheckLine({ last, L }: { last: LastCheck; L: AppWords }) {
	const w = lastCheckWords(last);
	return (
		<section aria-label={`Last ${L.one("run")}`} className="space-y-1" data-exp-last-check={w.tone}>
			<div className="flex items-baseline gap-2">
				<h3 className="eyebrow">Last {L.one("run")}</h3>
				<span className={cn("text-caption font-medium", WORK_TONE[w.tone])}>{w.text}</span>
				<span className="ml-auto flex-shrink-0 text-micro text-ink-600">{whenWords(last.at)}</span>
			</div>
			<ul className="space-y-0.5 text-caption">
				{last.results.map((r, i) => {
					const { Icon, tone, word } = MARK[r.status];
					return (
						<li key={i} className="flex min-w-0 items-center gap-1.5">
							<Icon aria-hidden className={cn("h-3.5 w-3.5 flex-shrink-0", WORK_TONE[tone])} />
							<span className="min-w-0 truncate text-ink-900">{r.name}</span>
							<span className="ml-auto flex-shrink-0 text-ink-600">{word}{r.seconds > 0 ? ` · ${secondsWords(r.seconds)}` : ""}</span>
						</li>
					);
				})}
			</ul>
			<p className="break-words text-micro text-ink-600">Commit <span className="font-mono">{last.commit.slice(0, 8)}</span>{last.branch ? ` on ${last.branch}` : ""}. The output is in the terminal it ran from.</p>
		</section>
	);
}
