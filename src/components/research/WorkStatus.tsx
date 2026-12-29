// WorkStatus — what Claude Code is doing on an experiment, in its panel: its open terminals, its pull requests and their
// checks, and the preview (lib/terminals, hooks/useTerminals). Nothing when there is none. The node on the map says the
// same in one or two lines; the links are here, because a node is itself a button.

import { ExternalLink, GitPullRequest, SquareTerminal } from "lucide-react";
import { asOfWords, prTone, STATE_WORDS, terminalName, type Terminal, type Work, type WorkTone } from "@/lib/terminals";
import { cn } from "@/lib/utils";

export const WORK_TONE: Record<WorkTone, string> = {
	ok: "text-gold-700", running: "text-lagoon-700", failing: "text-brick-700", attention: "text-ember-700", idle: "text-ink-600",
};
const CHECKS = { passing: "checks passing", failing: "checks failing", running: "checks running", none: "no checks" } as const;
const linkCls = "inline-flex min-w-0 items-center gap-1 font-medium text-ink-900 underline-offset-2 hover:underline";

/** An address from a work report: lib/terminals has already dropped anything but https. */
function Out({ href, children }: { href: string; children: React.ReactNode }) {
	return <a href={href} target="_blank" rel="noopener noreferrer" className={linkCls}><span className="min-w-0 truncate">{children}</span><ExternalLink aria-hidden className="h-3 w-3 flex-shrink-0 text-ink-600" /></a>;
}

export default function WorkStatus({ terminals, work, now }: { terminals?: Terminal[]; work?: Work; now: number }) {
	const has = !!work && (work.prs.length > 0 || !!work.preview_url);
	if (!terminals?.length && !has) return null;
	return (
		<section aria-label="Work in Claude Code" className="space-y-1.5" data-exp-work>
			<h3 className="eyebrow">Claude Code</h3>
			<ul className="space-y-1 text-caption">
				{terminals?.map((t) => (
					<li key={t.id} className="flex min-w-0 items-center gap-1.5" data-work-terminal={t.state}>
						<SquareTerminal aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
						<span className="min-w-0 truncate text-ink-900" title={t.project_dir || undefined}>{terminalName(t)}{t.name && t.machine ? <span className="text-ink-600"> on {t.machine}</span> : null}</span>
						<span className={cn("ml-auto flex-shrink-0", WORK_TONE[t.state === "waiting" ? "attention" : t.state === "busy" ? "running" : "idle"])}>{STATE_WORDS[t.state]}</span>
					</li>
				))}
				{work?.prs.map((p) => (
					<li key={`${p.repo}#${p.number}`} className="flex min-w-0 items-center gap-1.5" data-work-pr={p.number}>
						<GitPullRequest aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
						{p.url ? <Out href={p.url}>{p.repo} #{p.number}</Out> : <span className="min-w-0 truncate text-ink-900">{p.repo} #{p.number}</span>}
						<span className={cn("ml-auto flex-shrink-0", WORK_TONE[prTone(p)])}>{p.state === "merged" || p.state === "closed" ? p.state : [p.state, CHECKS[p.checks]].filter(Boolean).join(" · ")}</span>
					</li>
				))}
				{work?.preview_url && <li className="flex min-w-0 items-center gap-1.5" data-work-preview><Out href={work.preview_url}>Open the preview</Out></li>}
			</ul>
			{has && asOfWords(work, now) && <p className="text-micro text-ink-600" data-work-as-of>Pull requests and preview {asOfWords(work, now)}</p>}
		</section>
	);
}
