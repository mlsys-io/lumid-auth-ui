// GitConflictDialog — the git badge's "conflict" chip, opened. Studio's copy of an app and git have
// both changed. Says what differs (from the scheduler's own report), and offers two ways out:
//   Try again       sync once more without losing anything (the common stale-conflict case)
//   Match git       drop Studio's changes; the server keeps a backup first (drop_local)
// The destructive one asks twice. The one form format (ui/form-dialog). Tokens only.

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { FormDialog, FormFooter } from "@/components/ui/form-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { me } from "@/api/me";
import { DROP_WORDS, conflictFileList, conflictSummary, localCommitList, queuedWords, type SyncConflict } from "@/lib/git-conflict";
import { cn } from "@/lib/utils";

export default function GitConflictDialog({ app, onClose }: { app: string; onClose: () => void }) {
	const [c, setC] = useState<SyncConflict | null | undefined>(undefined);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState<"retry" | "drop" | null>(null);
	const [sure, setSure] = useState(false);

	useEffect(() => {
		let live = true;
		me.appGitConflict(app).then((r) => live && setC(r), (e) => { if (live) { setC(null); setError(e instanceof Error ? e.message : "Couldn't read the conflict."); } });
		return () => { live = false; };
	}, [app]);

	const send = async (drop: boolean) => {
		setBusy(drop ? "drop" : "retry"); setError("");
		try {
			await me.appGitSync(app, drop);
			toast.success(queuedWords(drop));
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : "Couldn't queue the request.");
			setBusy(null); setSure(false);
		}
	};

	const files = conflictFileList(c);
	const commits = localCommitList(c);
	return (
		<FormDialog title="Studio and git have both changed" size="md" label="Resolve the conflict" busy={busy !== null} onClose={onClose}
			description="Studio did not overwrite either side. Choose what happens to the changes made in Studio."
			footer={<FormFooter busy={busy === "retry"} error={error || null} cancelLabel="Close" onCancel={onClose}
				left={sure
					? <span className="flex items-center gap-2"><span className="text-caption text-brick-700">Remove Studio's changes?</span>
						<button type="button" disabled={busy !== null} onClick={() => send(true)} data-testid="git-conflict-drop-confirm"
							className="rounded-lg bg-brick-600 px-3 py-1.5 text-caption font-medium text-white hover:bg-brick-700 disabled:opacity-50">{busy === "drop" ? "Working…" : "Yes, match git"}</button>
						<button type="button" disabled={busy !== null} onClick={() => setSure(false)} className="text-caption text-ink-600 hover:text-ink-900">No</button></span>
					: <button type="button" disabled={busy !== null || c === undefined} onClick={() => setSure(true)} data-testid="git-conflict-drop"
						className="text-caption font-medium text-brick-700 hover:text-brick-800 disabled:opacity-50">Match git…</button>}
				action="Try again" busyAction="Trying…" onAction={() => send(false)} actionDisabled={busy !== null || c === undefined} />}>
			{c === undefined ? <Skeleton className="h-24 w-full" /> : (
				<div className="space-y-3" data-testid="git-conflict">
					<p className="flex items-start gap-2 text-meta text-ink-900"><AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-brick-700" aria-hidden />{conflictSummary(c)}</p>
					{commits.shown.length > 0 && (
						<section aria-label="Changes made in Studio">
							<h3 className="mb-1 text-caption font-semibold text-ink-800">Made in Studio</h3>
							<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
								{commits.shown.map((x) => <li key={x.sha} className="truncate px-3 py-1.5 text-caption text-ink-900">{x.subject}</li>)}
							</ul>
							{commits.more > 0 && <p className="mt-1 text-micro text-ink-600">and {commits.more} more</p>}
						</section>
					)}
					{files.shown.length > 0 && (
						<section aria-label="Files">
							<h3 className="mb-1 text-caption font-semibold text-ink-800">Files</h3>
							<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
								{files.shown.map((f) => (
									<li key={f.path} className="flex items-center gap-2 px-3 py-1.5 text-caption">
										<span className="min-w-0 truncate font-mono text-ink-900">{f.path}</span>
										{f.both && <span className={cn("ml-auto flex-shrink-0 rounded px-1.5 py-0.5 text-micro font-medium", "bg-brick-50 text-brick-700")}>changed on both</span>}
									</li>
								))}
							</ul>
							{files.more > 0 && <p className="mt-1 text-micro text-ink-600">and {files.more} more</p>}
						</section>
					)}
					<p className="text-caption text-ink-600"><strong className="font-medium text-ink-800">Try again</strong> syncs once more and loses nothing; it clears conflicts that were left over from an earlier sync. <strong className="font-medium text-ink-800">Match git</strong>: {DROP_WORDS}</p>
				</div>
			)}
		</FormDialog>
	);
}
