// Manage → "This app's data" (services 4a, 2026-12-10): what the app reads
// (its spec's `data:` — dataset repos, Data Warehouse tables, folders) and what
// it keeps on Lumid (its runs, data, state, code and trash, with sizes from
// identity /me/storage?app=, measured by the scheduler every few hours).
// Nothing here removes anything: cleanup stays off until the operator turns it on.
// Under it, how long the app keeps runs and trash (spec `storage:`, services 4b)
// and what a cleanup WOULD remove (the scheduler's dry run).
// Words: lib/storage-words.ts (tested).
import { useEffect, useState } from "react";
import { Database, FolderOpen, HardDrive, Table2 } from "lucide-react";
import { me } from "@/api/me";
import { ManageSection } from "./ManageSection";
import { appKeepsRows, asStorage, cleanupLine, measuredWords, quotaLine, readsRows, retentionLine, type MeStorage } from "@/lib/storage-words";
import { cn } from "@/lib/utils";

const READ_ICON = { table: Table2, dataset: Database, folder: FolderOpen } as const;
const QUOTA_TONE = { ok: "text-ink-700", near: "text-ember-700", over: "text-brick-700" } as const;

export default function AppDataSection({ app, spec }: { app: string; spec: Record<string, unknown> | null }) {
	const [view, setView] = useState<MeStorage | null>(null);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let live = true;
		setView(null); setFailed(false);
		me.storage(app).then((v) => { if (live) setView(asStorage(v)); }).catch(() => { if (live) setFailed(true); });
		return () => { live = false; };
	}, [app]);

	const reads = readsRows(spec);
	const mine = view?.apps.find((a) => a.app === app);
	const keeps = appKeepsRows(mine);
	const quota = quotaLine(view?.quota, view?.quota_source);
	if (reads.length === 0 && (failed || !view)) return null;

	return (
		<ManageSection icon={<HardDrive className="h-3.5 w-3.5" />} title="This app's data" data-manage-data
			hint="What it reads, and what it keeps on Lumid for you. Nothing is removed automatically.">
			<div id="storage" className="grid gap-4 md:grid-cols-2">
				<div className="min-w-0 space-y-1.5">
					<h3 className="eyebrow text-ink-600">What it reads</h3>
					{reads.length === 0 ? (
						<p className="text-caption text-ink-600">No data declared. Its workflows read live or external data.</p>
					) : (
						<ul className="space-y-1">
							{reads.map((r, i) => {
								const Icon = READ_ICON[r.kind];
								return (
									<li key={`${r.kind}-${r.name}-${i}`} className="flex min-w-0 items-center gap-1.5 text-meta" title={r.title} data-reads={r.kind}>
										<Icon className="h-3.5 w-3.5 flex-shrink-0 text-gold-700" aria-hidden />
										<span className="text-caption text-ink-600">{r.kind === "table" ? "Table" : r.kind === "folder" ? "Folder" : "Dataset"}</span>
										{r.href
											? <a href={r.href} target="_blank" rel="noreferrer" className="min-w-0 truncate font-mono text-caption text-gold-700 hover:underline">{r.name}</a>
											: <span className="min-w-0 truncate font-mono text-caption text-ink-800">{r.name}</span>}
									</li>
								);
							})}
						</ul>
					)}
				</div>
				{view && (
					<div className="min-w-0 space-y-1.5" data-app-keeps>
						<h3 className="eyebrow text-ink-600">What it keeps</h3>
						{!view.measured ? (
							<p className="text-caption text-ink-600">Not measured yet. Sizes appear within a few hours.</p>
						) : (
							<>
								<ul className="divide-y divide-ink-100">
									{keeps.map((k) => (
										<li key={k.kind} className="flex flex-wrap items-baseline gap-x-2 py-1" title={k.about} data-keeps={k.kind}>
											<span className="w-16 flex-shrink-0 text-meta font-medium text-ink-900">{k.label}</span>
											<span className={cn("text-meta tabular-nums", k.empty ? "text-ink-600" : "text-ink-800")}>{k.size}</span>
											<span className="min-w-0 basis-full text-caption text-ink-600 sm:basis-auto sm:flex-1 sm:truncate">{k.about}</span>
										</li>
									))}
								</ul>
								<p className="text-caption text-ink-600">
									{view.partial ? "At least these sizes (a large app is measured in part) · " : ""}{measuredWords(view.as_of)}
								</p>
								{mine?.retention && (
									<div className="space-y-0.5 border-t border-ink-100 pt-1.5" data-app-retention>
										<p className="text-caption text-ink-800">{retentionLine(mine.retention)}</p>
										<p className="text-caption text-ink-600" data-app-cleanup>{cleanupLine(mine.retention)}</p>
									</div>
								)}
								{quota && <p className={cn("text-caption font-medium", QUOTA_TONE[quota.level])}>All your apps: {quota.text}</p>}
							</>
						)}
					</div>
				)}
			</div>
		</ManageSection>
	);
}
