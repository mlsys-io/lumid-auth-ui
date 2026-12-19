// AppFolderDialog — the app's files and change record, like a repo page (⋯ → "Files and changes").
//
// Left: the folder (breadcrumbs, folders first, then files). Right: the recent changes of THIS
// folder; pick one for the files it changed and its patch. Read-only: files change through git
// (Claude Code or the git badge's xp.io link), actions through MCP. The one form format
// (ui/form-dialog): pop-up, Close in the footer. Tokens only (ink / gold / brick), so light and
// dark follow the theme. Data: identity GET /me/apps/:app/repo/*.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, File as FileIcon, Folder, GitCommitHorizontal } from "lucide-react";
import { FormDialog, FormFooter } from "@/components/ui/form-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { me } from "@/api/me";
import {
	agoWords, crumbsOf, diffCounts, diffLines, joinPath, sizeWords, sortEntries, statusWords, viaWords,
	type CommitDetail, type RepoCommit, type RepoEntry,
} from "@/lib/app-folder";
import { cn } from "@/lib/utils";

const msg = (e: unknown) => (e instanceof Error ? e.message : "Couldn't read the repo.");

function useRead<T>(load: () => Promise<T>, deps: unknown[]) {
	const [state, set] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: "", loading: true });
	useEffect(() => {
		let live = true;
		set((s) => ({ ...s, loading: true, error: "" }));
		load().then((data) => live && set({ data, error: "", loading: false }), (e) => live && set({ data: null, error: msg(e), loading: false }));
		return () => { live = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, deps);
	return state;
}

function Patch({ patch, truncated }: { patch: string; truncated?: boolean }) {
	const lines = useMemo(() => diffLines(patch), [patch]);
	if (!lines.length) return <p className="text-caption text-ink-600">No text changes (a binary file, or only a mode change).</p>;
	return (
		<div>
			<pre data-testid="app-folder-patch" tabIndex={0} className="max-h-72 overflow-auto rounded-lg border border-ink-200 bg-ink-50 py-1.5 font-mono text-nano leading-relaxed">
				{lines.map((l, i) => (
					<div key={i} className={cn("whitespace-pre px-3",
						l.kind === "add" && "bg-gold-50 text-gold-700",
						l.kind === "del" && "bg-brick-50 text-brick-700",
						l.kind === "hunk" && "text-ink-600",
						l.kind === "meta" && "font-semibold text-ink-700",
						l.kind === "ctx" && "text-ink-800")}>{l.text || " "}</div>
				))}
			</pre>
			{truncated && <p className="mt-1 text-micro text-ink-600">Only the first part is shown. Pick a file to narrow it.</p>}
		</div>
	);
}

function CommitView({ app, commit, folder, onBack }: { app: string; commit: RepoCommit; folder: string; onBack: () => void }) {
	const [only, setOnly] = useState("");
	const st = useRead<CommitDetail>(() => me.repoCommit(app, commit.sha, only), [app, commit.sha, only]);
	const d = st.data;
	const counts = d?.patch ? diffCounts(d.patch) : null;
	return (
		<div className="space-y-2.5" data-testid="app-folder-commit">
			<button type="button" onClick={onBack} className="text-caption font-medium text-ink-600 hover:text-ink-900">← All changes{folder ? ` in ${folder}` : ""}</button>
			<div>
				<h4 className="text-meta font-semibold text-ink-900">{commit.subject}</h4>
				<p className="text-caption text-ink-600">
					<span className="font-mono">{commit.short_sha}</span> · {commit.author} · {agoWords(commit.timestamp)}
					{viaWords(commit) && <> · <span className="text-gold-700">{viaWords(commit)}</span></>}
				</p>
			</div>
			{st.loading && !d && <Skeleton className="h-24 w-full" />}
			{st.error && <p role="alert" className="text-caption text-brick-700">{st.error}</p>}
			{d && (
				<>
					<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200" data-testid="app-folder-files">
						{(d.files ?? []).map((f) => (
							<li key={f.path}>
								<button type="button" onClick={() => setOnly(only === f.path ? "" : f.path)} aria-pressed={only === f.path}
									className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-caption hover:bg-ink-50", only === f.path && "bg-gold-50/60")}>
									<span className="w-16 flex-shrink-0 text-ink-600">{statusWords(f.status)}</span>
									<span className="min-w-0 truncate font-mono text-ink-900">{f.path}</span>
								</button>
							</li>
						))}
					</ul>
					{counts && <p className="text-micro text-ink-600"><span className="text-gold-700">+{counts.added}</span> <span className="text-brick-700">−{counts.removed}</span>{only && <> in {only}</>}</p>}
					<Patch patch={d.patch ?? ""} truncated={d.patch_truncated} />
				</>
			)}
		</div>
	);
}

export default function AppFolderDialog({ app, onClose }: { app: string; onClose: () => void }) {
	const ref = "main";
	const [folder, setFolder] = useState("");
	const [commit, setCommit] = useState<RepoCommit | null>(null);
	const tree = useRead(() => me.repoTree(app, ref, folder), [app, folder]);
	const log = useRead(() => me.repoCommits(app, ref, folder, 30), [app, folder]);
	const entries: RepoEntry[] = useMemo(() => sortEntries(tree.data?.entries ?? []), [tree.data]);
	const open = useCallback((e: RepoEntry) => { if (e.type === "tree") { setFolder(joinPath(folder, e.name)); setCommit(null); } }, [folder]);
	const crumbs = crumbsOf(folder);

	return (
		<FormDialog title="Files and changes" size="xl" label="Files and changes" onClose={onClose}
			description={<>What this app is made of, and what changed in it. Edit through git or Claude Code; this view only reads.</>}
			footer={<FormFooter cancelLabel="Close" onCancel={onClose} />}>
			<nav aria-label="Folder" className="flex flex-wrap items-center gap-1 text-meta" data-testid="app-folder-crumbs">
				<button type="button" onClick={() => { setFolder(""); setCommit(null); }} className={cn("rounded px-1 font-medium hover:bg-ink-100", !folder ? "text-ink-900" : "text-ink-600")}>{app}</button>
				{crumbs.map((c, i) => (
					<span key={c.path} className="inline-flex items-center gap-1">
						<ChevronRight className="h-3.5 w-3.5 text-ink-500" aria-hidden />
						<button type="button" onClick={() => { setFolder(c.path); setCommit(null); }} className={cn("rounded px-1 font-medium hover:bg-ink-100", i === crumbs.length - 1 ? "text-ink-900" : "text-ink-600")}>{c.label}</button>
					</span>
				))}
			</nav>
			<div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
				<section aria-label="Files" className="min-w-0">
					{tree.loading && !tree.data && <Skeleton className="h-40 w-full" />}
					{tree.error && <p role="alert" className="text-caption text-brick-700">{tree.error}</p>}
					{tree.data && (
						<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200" data-testid="app-folder-list">
							{folder && (
								<li><button type="button" onClick={() => { setFolder(crumbs.length > 1 ? crumbs[crumbs.length - 2].path : ""); setCommit(null); }}
									className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-caption text-ink-600 hover:bg-ink-50">.. up one folder</button></li>
							)}
							{entries.map((e) => (
								<li key={e.name}>
									{e.type === "tree" ? (
										<button type="button" onClick={() => open(e)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-meta hover:bg-ink-50">
											<Folder className="h-4 w-4 flex-shrink-0 text-gold-700" aria-hidden /><span className="min-w-0 truncate font-medium text-ink-900">{e.name}</span>
										</button>
									) : (
										<div className="flex items-center gap-2 px-3 py-1.5 text-meta">
											<FileIcon className="h-4 w-4 flex-shrink-0 text-ink-500" aria-hidden /><span className="min-w-0 truncate text-ink-900">{e.name}</span>
											<span className="ml-auto flex-shrink-0 text-micro text-ink-600">{sizeWords(e.size)}</span>
										</div>
									)}
								</li>
							))}
							{!entries.length && <li className="px-3 py-3 text-caption text-ink-600">Nothing in this folder.</li>}
						</ul>
					)}
				</section>
				<section aria-label="Changes" data-testid="app-folder-changes" className="min-w-0">
					{commit ? <CommitView app={app} commit={commit} folder={folder} onBack={() => setCommit(null)} /> : (
						<>
							<h3 className="mb-1.5 text-meta font-semibold text-ink-900">Recent changes{folder ? ` in ${folder}` : ""}</h3>
							{log.loading && !log.data && <Skeleton className="h-40 w-full" />}
							{log.error && <p role="alert" className="text-caption text-brick-700">{log.error}</p>}
							{log.data && (
								<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
									{log.data.commits.map((c) => (
										<li key={c.sha}>
											<button type="button" onClick={() => setCommit(c)} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-ink-50">
												<GitCommitHorizontal className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-500" aria-hidden />
												<span className="min-w-0">
													<span className="block truncate text-meta text-ink-900">{c.subject}</span>
													<span className="block text-micro text-ink-600">
														<span className="font-mono">{c.short_sha}</span> · {c.author} · {agoWords(c.timestamp)}
														{viaWords(c) && <> · <span className="text-gold-700">{viaWords(c)}</span></>}
													</span>
												</span>
											</button>
										</li>
									))}
									{!log.data.commits.length && <li className="px-3 py-3 text-caption text-ink-600">No changes recorded here.</li>}
								</ul>
							)}
						</>
					)}
				</section>
			</div>
		</FormDialog>
	);
}
