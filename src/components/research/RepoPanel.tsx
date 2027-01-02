// RepoPanel — one repository of the app, over the graph: what it is, whether it is healthy, what is open, what is live,
// its sessions, and the way to start work on it (lib/repos). Titles, notes and names of checks are other people's
// words: shown, never followed.

import { useState, type CSSProperties } from "react";
import { FolderOpen, GitPullRequest, SquareTerminal, X } from "lucide-react";
import CodeBlock from "@/components/claude-code/CodeBlock";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/form-dialog";
import { CHECKS, DeliveryStatus, Out, WORK_TONE } from "@/components/research/WorkStatus";
import { refreshAppWork } from "@/hooks/useTerminals";
import type { AppWords } from "@/lib/app-labels";
import { agoWords } from "@/lib/claude-code";
import { openPRs, RELEASE_WORDS, workOnWords, type Repo, type RepoReport } from "@/lib/repos";
import { prTone, type Work, type WorkTone } from "@/lib/terminals";
import { cn } from "@/lib/utils";

export interface RepoSession { id: string; label: string; status: { text: string; tone: WorkTone }; /** It mainly works elsewhere. */ also: boolean }

const CHECK_TONE: Record<keyof typeof CHECKS, WorkTone> = { passing: "ok", failing: "failing", running: "running", none: "idle" };

function Row({ name, children }: { name: string; children: React.ReactNode }) {
	return <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 py-1.5"><dt className="text-ink-600">{name}</dt><dd className="min-w-0 break-words text-ink-900">{children}</dd></div>;
}

/** `repo` is null for the sessions that no repository is known for. */
export default function RepoPanel({ app, repo, report, sessions, work, now, L, onSelect, onClose, style }: {
	app: string; repo: Repo | null; report: RepoReport; sessions: RepoSession[]; work: Work[]; now: number; L: AppWords;
	onSelect: (id: string) => void; onClose: () => void; style?: CSSProperties;
}) {
	const [starting, setStarting] = useState(false);
	const s = repo ? report.repos.get(repo.id) : undefined;
	const prs = repo ? openPRs(repo, s, work) : [];
	const title = repo?.id ?? "No repository yet";
	const ago = report.as_of ? agoWords(report.as_of, now) : "";
	return (
		<div role="dialog" aria-label={`Repository: ${title}`} style={style} data-repo-panel={repo?.id ?? ""}
			className="absolute right-3 top-12 z-[6100] flex flex-col overflow-hidden rounded-xl border border-ink-200 bg-card shadow-e3 map-panel-in">
			<div className="space-y-1 border-b border-ink-100 px-3.5 pb-3 pt-3">
				<div className="flex items-center gap-2">
					<span className="eyebrow text-plum-700">Repository</span>
					<button type="button" onClick={onClose} aria-label="Close" className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-600 hover:bg-ink-100"><X className="h-3.5 w-3.5" /></button>
				</div>
				<h2 className="break-words text-title font-semibold text-ink-900">{title}</h2>
				<p className="break-words text-caption text-ink-700">{repo ? repo.about || "Nothing is written about it yet." : `It is not known yet which repository ${sessions.length === 1 ? `this ${L.one("experiment")} works` : `these ${L.many("experiment")} work`} in. A terminal says it once it changes files.`}</p>
				{repo && (
					<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1.5 text-caption">
						<Button type="button" size="sm" variant="accent" onClick={() => setStarting(true)} data-repo-work><SquareTerminal aria-hidden className="h-3.5 w-3.5" />Work on this</Button>
						<Out href={repo.remote}>{new URL(repo.remote).host}</Out>
					</div>
				)}
			</div>
			<div className="scrollbar-hide min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3 text-caption">
				{repo && (
					<section aria-label="How it is" className="space-y-1">
						{!s && <p className="text-ink-600" data-repo-no-report>No report about it yet. It comes from a Claude Code terminal with the Lumid plugin that is signed in to the repository.</p>}
						<dl className="divide-y divide-ink-100">
							{s && <Row name="Branch">{repo.branch && <span className="font-mono text-micro">{repo.branch}</span>} <span className={WORK_TONE[CHECK_TONE[s.checks]]}>{CHECKS[s.checks]}</span></Row>}
							{s && s.health.state !== "unknown" && (
								<Row name="Health">{s.health.state === "ok" ? <span className={WORK_TONE.ok}>all checks pass</span> : (
									<div className={WORK_TONE.failing} data-repo-health>failing{s.health.failing.length > 0 && <ul className="mt-0.5 space-y-0.5 text-micro">{s.health.failing.map((f, i) => <li key={i} className="break-words font-mono">{f}</li>)}</ul>}</div>
								)}</Row>
							)}
							{s?.live && <Row name="Live now"><span data-repo-live>{s.live}</span></Row>}
							{s?.last_release && <Row name="Last version">{s.last_release.tag}{s.last_release.at && <span className="text-ink-600">, {agoWords(s.last_release.at, now)}</span>}</Row>}
							{s && s.unreleased !== null && <Row name="Not live yet"><span data-repo-unreleased>{s.unreleased === 0 ? "nothing" : `${s.unreleased} ${s.unreleased === 1 ? "commit" : "commits"}`}</span></Row>}
							{repo.release && <Row name="Going live"><span data-repo-release>{RELEASE_WORDS[repo.release.how]}{repo.release.note && <span className="mt-0.5 block text-micro leading-relaxed text-ink-600">{repo.release.note}</span>}</span></Row>}
							{repo.fixed && <Row name="Where"><span className="inline-flex items-start gap-1.5" data-repo-fixed><FolderOpen aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-600" />It stays in the folder it is in now.</span></Row>}
						</dl>
					</section>
				)}
				{prs.length > 0 && (
					<section aria-label="Open pull requests" className="space-y-1.5" data-repo-prs>
						<h3 className="eyebrow">Open pull requests</h3>
						<ul className="space-y-2">
							{prs.map((p) => (
								<li key={p.number} data-repo-pr={p.number}>
									<div className="flex min-w-0 items-center gap-1.5">
										<GitPullRequest aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
										{p.url ? <Out href={p.url}>#{p.number}</Out> : <span className="text-ink-900">#{p.number}</span>}
										<span className={cn("ml-auto flex-shrink-0", WORK_TONE[prTone({ state: "open", checks: p.checks })])}>{CHECKS[p.checks]}</span>
									</div>
									{p.title && <p className="line-clamp-2 break-words pl-5 text-ink-700" title={p.title}>{p.title}</p>}
									{p.delivery && repo && <DeliveryStatus d={p.delivery} name={`${repo.id} #${p.number}`} onDone={() => refreshAppWork(app)} />}
								</li>
							))}
						</ul>
					</section>
				)}
				<section aria-label={L.Many("experiment")} className="space-y-1" data-repo-sessions>
					<h3 className="eyebrow">{L.Many("experiment")}</h3>
					{sessions.length === 0 ? <p className="text-ink-600">None works on it now.</p> : (
						<ul className="-mx-1.5">
							{sessions.map((e) => (
								<li key={e.id}>
									<button type="button" onClick={() => onSelect(`exp:${e.id}`)} className="block w-full rounded-md px-1.5 py-1 text-left hover:bg-ink-50">
										<span className="block truncate font-medium text-ink-900">{e.label}</span>
										<span className={cn("block truncate text-micro", WORK_TONE[e.status.tone])}>{e.status.text}{e.also && <span className="text-ink-600"> · mainly works elsewhere</span>}</span>
									</button>
								</li>
							))}
						</ul>
					)}
				</section>
				{repo && s && ago && <p className="text-micro text-ink-600" data-repo-as-of>Checks, pull requests and versions as of {ago}.</p>}
			</div>
			{repo && starting && (
				<FormDialog title={`Work on ${repo.id}`} description="Say this to Claude Code, in any terminal with the Lumid plugin." onClose={() => setStarting(false)}>
					<div className="space-y-2">
						<CodeBlock text={workOnWords(repo)} label="What to say to Claude" />
						<p className="text-caption text-ink-600">Add what you want to change. Claude makes {L.a("experiment")} for it{repo.fixed ? " and works in the folder where the repository is" : " with its own copy of the repository"}.</p>
					</div>
				</FormDialog>
			)}
		</div>
	);
}
