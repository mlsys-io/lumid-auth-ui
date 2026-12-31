// AppGitBadge — the app header's git state, live (plan G): the app's head on main, its
// published version, when and how it was pushed, linked to the commit on xp.io; a
// "syncing…" or "conflict" word from the scheduler's sync_install result; and the
// Claude Code button for the whole app. Nothing is drawn until a push has been seen
// (the head arrives on the runs stream), except the button.

import { lazy, Suspense, useEffect, useState } from "react";
import { AlertTriangle, GitCommitHorizontal, GitFork, Loader2 } from "lucide-react";
import { useAppGit } from "@/hooks/useAppGit";
import { useExperimentIds } from "@/hooks/useExperimentIds";
import { badgeHead, badgeWords, commitUrl, countedDrafts, refForApp, syncDetail, syncWords } from "@/lib/claude-code";
import ClaudeCodeButton from "./ClaudeCodeButton";
const GitConflictDialog = lazy(() => import("./GitConflictDialog"));
const ForkAppDialog = lazy(() => import("./ForkAppDialog"));
import { cn } from "@/lib/utils";

export default function AppGitBadge({ app, version, className }: { app: string; version?: string | null; className?: string }) {
	const { state, cloneUrl, isOwner } = useAppGit(app);
	const [forking, setForking] = useState(false);
	const [now, setNow] = useState(() => Date.now());
	const [resolving, setResolving] = useState(false);
	const head = badgeHead(state);
	useEffect(() => {
		if (!head) return;
		const t = window.setInterval(() => setNow(Date.now()), 15_000);
		return () => window.clearInterval(t);
	}, [head]);
	// A fresh event also moves the clock.
	useEffect(() => { setNow(Date.now()); }, [head?.sha, head?.pushed_at]);

	const words = head ? badgeWords(state, now, version) : "";
	const sync = head?.branch === "main" ? syncWords(state.sync) : null;
	const drafts = countedDrafts(state, useExperimentIds(app, state));
	const href = head ? commitUrl(cloneUrl, head.sha) : null;
	const pill = cn("inline-flex min-w-[6rem] max-w-full items-center gap-1.5 rounded-md border border-ink-200 bg-card px-2 py-1 text-micro text-ink-700");
	const body = (
		<>
			<GitCommitHorizontal className="h-3.5 w-3.5 flex-shrink-0 text-ink-600" aria-hidden />
			<span className="truncate font-mono">{words}</span>
		</>
	);
	return (
		<div className={cn("flex min-w-0 items-center gap-1", className)} data-app-git>
			{head && (href
				? <a href={href} target="_blank" rel="noreferrer" className={cn(pill, "hover:border-ink-300 hover:text-ink-900")} data-git-badge data-testid="app-git-badge" data-sha={head?.sha}
					title={`${words}${drafts.length ? `\nDrafts: ${drafts.join(", ")}` : ""}\nOpen the commit on xp.io`}>{body}</a>
				: <span className={pill} data-git-badge data-testid="app-git-badge" data-sha={head?.sha} title={words}>{body}</span>)}
			{head && drafts.length > 0 && <span className="hidden flex-shrink-0 rounded-md bg-plum-50 px-1.5 py-1 text-micro font-medium text-plum-700 lg:inline" title={drafts.join(", ")}>{drafts.length} draft{drafts.length === 1 ? "" : "s"}</span>}
			{sync && (() => {
				const chip = cn("inline-flex flex-shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-micro font-medium",
					state.sync === "conflict" ? "bg-brick-50 text-brick-700" : "bg-lagoon-50 text-lagoon-700");
				const inner = (
					<>
						{state.sync === "conflict" ? <AlertTriangle className="h-3 w-3" aria-hidden /> : <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
						<span className="truncate">{sync}</span>
					</>
				);
				return state.sync === "conflict"
					? <button type="button" onClick={() => setResolving(true)} data-git-sync={state.sync} data-testid="git-conflict-chip" title={`${syncDetail(state.sync, state.conflict) ?? ""}\nClick to see what differs and choose`} className={cn(chip, "hover:bg-brick-100")}>{inner}</button>
					: <span data-git-sync={state.sync} role="status" title={syncDetail(state.sync, state.conflict) ?? undefined} className={chip}>{inner}</span>;
			})()}
			{resolving && <Suspense fallback={null}><GitConflictDialog app={app} onClose={() => setResolving(false)} /></Suspense>}
			{/* Someone who installed another person's app can make it their own (the guide's own-copy step rings this).
			    Hidden for the owner, and until refs/resolve has said who owns it. The words hide on a phone. */}
			{isOwner === false && (
				<button type="button" data-guide="app.fork" data-testid="make-own-copy" onClick={() => setForking(true)}
					aria-label="Make my own copy" title="Make your own copy of this app, in your own git repo, so you can change it"
					className="inline-flex h-8 flex-shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-caption font-medium text-ink-700 hover:bg-ink-100 hover:text-ink-900">
					<GitFork className="h-4 w-4" aria-hidden />
					<span className="hidden md:inline">Make my own copy</span>
				</button>
			)}
			{forking && <Suspense fallback={null}><ForkAppDialog app={app} onClose={() => setForking(false)} /></Suspense>}
			<ClaudeCodeButton claudeRef={refForApp(app)} label="Open this app in Claude Code" />
		</div>
	);
}
