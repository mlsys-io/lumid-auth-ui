// useRepos — the repositories an app lists in its own repo (repos.yaml), and what the person's terminals last reported
// about them (lib/repos). The file is read again when main gets a push, the report when the stream says it changed.
// An app without the file has none, and its report is never asked for.

import { useEffect, useState, useSyncExternalStore } from "react";
import { me } from "@/api/me";
import { useAppGit } from "@/hooks/useAppGit";
import { liveStore, type Store } from "@/hooks/useTerminals";
import { NO_REPORT, NO_REPOS, parseRepoReport, parseRepos, type RepoList, type RepoReport } from "@/lib/repos";

const files = new Map<string, { sha: string; list: RepoList }>();

const byApp = new Map<string, Store<RepoReport>>();
const NOT_READ: Store<RepoReport> = { get: () => NO_REPORT, subscribe: () => () => {}, refresh: () => {} };
function reportOf(app: string): Store<RepoReport> {
	let s = byApp.get(app);
	if (!s) {
		// A frame only says that there is a newer report.
		const store: Store<RepoReport> = liveStore<RepoReport>(NO_REPORT, () => me.appRepos(app).then(parseRepoReport), "repos", (v, f) => {
			if ((f as { app?: unknown } | null)?.app === app) queueMicrotask(store.refresh);
			return v;
		});
		byApp.set(app, s = store);
	}
	return s;
}

/** `list` is undefined while the file is read for the first time. */
export function useRepos(app: string): { list: RepoList | undefined; report: RepoReport } {
	const { state, cloneUrl, isOwner } = useAppGit(app);
	const sha = state.heads.main?.sha ?? "";
	const [, redraw] = useState(0);
	useEffect(() => {
		if (!cloneUrl || isOwner === false) return;
		const had = files.get(app);
		if (had && had.sha === sha) return;
		let live = true;
		// A failed read keeps what was there: the graph must not lose its repositories to a slow answer.
		me.repoFile(cloneUrl, ["main"], "repos.yaml").then((t) => (t === null ? NO_REPOS : parseRepos(t)), () => had?.list ?? NO_REPOS)
			.then((list) => { if (live) { files.set(app, { sha, list }); redraw((n) => n + 1); } });
		return () => { live = false; };
	}, [app, cloneUrl, isOwner, sha]);
	const list = isOwner === false ? NO_REPOS : files.get(app)?.list;
	const store = list?.repos.length ? reportOf(app) : NOT_READ;
	return { list, report: useSyncExternalStore(store.subscribe, store.get) };
}
