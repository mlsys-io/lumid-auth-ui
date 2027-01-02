// WorkStatus — what Claude Code is doing on an experiment, in its panel: its open terminals, its session in the cloud, its pull requests and their
// checks, and the preview (lib/terminals, hooks/useTerminals). Nothing when there is none. The node on the map says the
// same in one or two lines; the links are here, because a node is itself a button.

import { Check, Circle, CircleDot, Cloud, ExternalLink, GitPullRequest, Minus, SquareTerminal, X } from "lucide-react";
import ApproveRelease from "@/components/research/ApproveRelease";
import { refreshAppWork } from "@/hooks/useTerminals";
import { asOfWords, canApprove, cloudLine, cloudWords, deliveryWords, DELIVERY_STEPS, prTone, STATE_WORDS, terminalName, type CloudSession, type Delivery, type StepState, type Terminal, type Work, type WorkTone } from "@/lib/terminals";
import { cn } from "@/lib/utils";

export const WORK_TONE: Record<WorkTone, string> = {
	ok: "text-gold-700", running: "text-lagoon-700", failing: "text-brick-700", attention: "text-ember-700", idle: "text-ink-600",
};
export const CHECKS = { passing: "checks passing", failing: "checks failing", running: "checks running", none: "no checks" } as const;
const linkCls = "inline-flex min-w-0 items-center gap-1 font-medium text-ink-900 underline-offset-2 hover:underline";

/** An address from a work report: lib/terminals has already dropped anything but https. */
export function Out({ href, children }: { href: string; children: React.ReactNode }) {
	return <a href={href} target="_blank" rel="noopener noreferrer" className={linkCls}><span className="min-w-0 truncate">{children}</span><ExternalLink aria-hidden className="h-3 w-3 flex-shrink-0 text-ink-600" /></a>;
}

const STEP: Record<StepState, { Icon: typeof Check; tone: WorkTone; word: string }> = {
	pending: { Icon: Circle, tone: "idle", word: "not started" }, running: { Icon: CircleDot, tone: "running", word: "running" },
	waiting: { Icon: CircleDot, tone: "attention", word: "waiting" }, done: { Icon: Check, tone: "ok", word: "done" },
	skipped: { Icon: Minus, tone: "idle", word: "skipped" }, failed: { Icon: X, tone: "failing", word: "failed" },
};

/** A pull request's way to production: one line in words, its steps, and why it failed. */
export function DeliveryStatus({ d, name, onDone }: { d: Delivery; name: string; onDone: () => void }) {
	const w = deliveryWords(d);
	return (
		<div className="mt-0.5 space-y-0.5 pl-5" data-work-delivery={d.state}>
			<p className={WORK_TONE[w.tone]}>{w.text}</p>
			{d.steps.length > 0 && (
				<ol aria-label="Delivery steps" className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-micro text-ink-600">
					{d.steps.map((s) => {
						const { Icon, tone, word } = STEP[s.state];
						return <li key={s.name} className="inline-flex items-center gap-0.5" data-step={s.name} title={word}><Icon aria-hidden className={cn("h-3 w-3 flex-shrink-0", WORK_TONE[tone])} />{DELIVERY_STEPS[s.name]}<span className="sr-only"> {word}</span></li>;
					})}
				</ol>
			)}
			{canApprove(d) && <ApproveRelease d={d} name={name} onDone={onDone} />}
			{d.state === "failed" && d.detail && <p className="break-words text-micro text-ink-600">{d.detail}</p>}
		</div>
	);
}

/** "9:40 PM", in the person's own clock. */
export const clockWords = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export default function WorkStatus({ app, terminals, cloud, work, now }: { app: string; terminals?: Terminal[]; cloud?: CloudSession; work?: Work; now: number }) {
	const has = !!work && (work.prs.length > 0 || !!work.preview_url);
	const there = cloudLine(cloud);
	if (!terminals?.length && !cloud && !has) return null;
	return (
		<section aria-label="Work in Claude Code" className="space-y-1.5" data-exp-work>
			<h3 className="eyebrow">Claude Code</h3>
			<ul className="space-y-1 text-caption">
				{cloud && there && (
					<li data-work-cloud={cloud.state}>
						<div className="flex min-w-0 items-center gap-1.5">
							<Cloud aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
							<span className={cn("min-w-0", WORK_TONE[there.tone])}>{there.text}</span>
						</div>
						<p className="mt-0.5 break-words pl-5 text-micro leading-relaxed text-ink-600">{cloudWords(cloud, clockWords)}</p>
					</li>
				)}
				{terminals?.map((t) => (
					<li key={t.id} className="flex min-w-0 items-center gap-1.5" data-work-terminal={t.state}>
						<SquareTerminal aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
						<span className="min-w-0 truncate text-ink-900" title={t.project_dir || undefined}>{terminalName(t)}{t.name && t.machine ? <span className="text-ink-600"> on {t.machine}</span> : null}</span>
						<span className={cn("ml-auto flex-shrink-0", WORK_TONE[t.state === "waiting" ? "attention" : t.state === "busy" ? "running" : "idle"])}>{STATE_WORDS[t.state]}</span>
					</li>
				))}
				{work?.prs.map((p) => (
					<li key={`${p.repo}#${p.number}`} data-work-pr={p.number}><div className="flex min-w-0 items-center gap-1.5">
						<GitPullRequest aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
						{p.url ? <Out href={p.url}>#{p.number} {p.repo}</Out> : <span className="min-w-0 truncate text-ink-900">#{p.number} {p.repo}</span>}
						<span className={cn("ml-auto flex-shrink-0", WORK_TONE[prTone(p)])}>{p.state === "merged" || p.state === "closed" ? p.state : [p.state, CHECKS[p.checks]].filter(Boolean).join(" · ")}</span>
					</div>{p.delivery && <DeliveryStatus d={p.delivery} name={`${p.repo} #${p.number}`} onDone={() => refreshAppWork(app)} />}</li>
				))}
				{work?.preview_url && <li className="flex min-w-0 items-center gap-1.5" data-work-preview><Out href={work.preview_url}>Open the preview</Out></li>}
			</ul>
			{has && asOfWords(work, now) && <p className="text-micro text-ink-600" data-work-as-of>Pull requests and preview {asOfWords(work, now)}</p>}
		</section>
	);
}
