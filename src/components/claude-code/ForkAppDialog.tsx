// ForkAppDialog — "Make your own copy" of an installed app, in the one form format (ui/form-dialog): what happens in
// plain words, then Make my copy. It stays open until the copy is installed (identity POST /me/apps/:app/fork →
// the install intent), saying each phase. Opened by the app header's MakeOwnCopyButton and by the guide's
// own-copy step ("Do it for me"), so both say the same thing. Words: lib/app-fork.ts (tested).

import { useEffect, useState } from "react";
import { CheckCircle2, GitFork, Loader2 } from "lucide-react";
import { me, MeApiError, waitForIntent } from "@/api/me";
import { reresolveAppGit, useAppGit } from "@/hooks/useAppGit";
import { plainCause } from "@/lib/activity";
import {
	APP_FORKED_EVENT, elapsedWords, forkCarried, forkCarriedWords, forkErrorWords, forkInstallError, forkPhaseWords, forkWhatHappens,
	type ForkPhase,
} from "@/lib/app-fork";
import { FormDialog, FormFooter } from "@/components/ui/form-dialog";

const INSTALL_WAIT_MS = 150_000;

export default function ForkAppDialog({ app, onClose }: { app: string; onClose: () => void }) {
	const { isOwner } = useAppGit(app);
	const [phase, setPhase] = useState<ForkPhase>("confirm");
	const [error, setError] = useState<string | null>(null);
	const [carried, setCarried] = useState<string[]>([]);
	const working = phase === "copying" || phase === "installing";
	// The working line counts the seconds, so a slow step is visibly still going (12-20: three silent minutes).
	const [started, setStarted] = useState(0);
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!working) return;
		const t = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(t);
	}, [working]);

	const finished = () => {
		reresolveAppGit(app);
		window.dispatchEvent(new CustomEvent("studio:data", { detail: { scopes: ["apps", "workflows", "loops", "config"], tool: "app-fork", app } }));
		window.dispatchEvent(new CustomEvent(APP_FORKED_EVENT, { detail: { app } }));
	};

	const fork = async () => {
		setError(null);
		setCarried([]);
		setStarted(Date.now());
		setNow(Date.now());
		setPhase("copying");
		try {
			const r = await me.forkApp(app);
			setPhase("installing");
			let done;
			try { done = await waitForIntent(r.intent_id, { timeoutMs: INSTALL_WAIT_MS }); }
			catch (e) {
				// The copy exists; only the install is slow. Say so rather than calling it a failure.
				if (e instanceof MeApiError && e.ret_code === 1408) { setPhase("slow"); return; }
				throw e;
			}
			const err = forkInstallError(done.result);
			// In full: the reason names the files that could not go along, and what to do (never cut to "…").
			if (err) { setError(forkErrorWords(err, app)); setPhase("failed"); return; }
			setCarried(forkCarried(done.result));
			setPhase("done");
			finished();
		} catch (e) {
			setError(`It didn't make a copy: ${plainCause(e instanceof MeApiError ? e.message : String((e as Error)?.message ?? e), 600)}`);
			setPhase("failed");
		}
	};

	const owner = isOwner === true && phase === "confirm";
	const status = forkPhaseWords(phase, app);
	// Nothing left to choose: the ✕ closes it (a footer "Close" beside the ✕ was a second way, 2026-12-21 fresh-user pass).
	const footer = owner || phase === "done" || phase === "slow"
		? undefined
		: (
			<FormFooter busy={working} onCancel={onClose} error={phase === "failed" ? error : null}
				action={phase === "failed" ? "Try again" : "Make my copy"} busyAction={phase === "copying" ? "Copying…" : "Installing…"}
				actionIcon={<GitFork className="h-3.5 w-3.5" aria-hidden />} onAction={() => void fork()} />
		);

	return (
		<FormDialog title="Make your own copy" label="Make your own copy" busy={working} onClose={onClose} footer={footer}
			description={owner ? `You made ${app}, so it is already yours.` : `So you can change ${app}: a copy that is yours, in your own git repo.`}>
			<div data-fork-dialog={phase} className="space-y-3">
				{owner ? (
					<p className="text-meta text-ink-700">There is nothing to copy: {app} already lives in your own git repo, and you can change it.</p>
				) : (
					<ul className="space-y-2">
						{forkWhatHappens(app).map((line) => (
							<li key={line} className="flex items-start gap-2 text-meta text-ink-700">
								<span aria-hidden className="mt-[0.45rem] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-gold-600" />
								<span>{line}</span>
							</li>
						))}
					</ul>
				)}
				{phase === "done" && carried.length > 0 && (
					<p data-fork-carried className="text-caption text-ink-700">{forkCarriedWords(carried)}</p>
				)}
				{status && phase !== "failed" && (
					<p role="status" data-fork-status={phase}
						className={phase === "done" ? "flex items-start gap-2 rounded-lg bg-gold-50 px-3 py-2 text-caption text-gold-800" : "flex items-start gap-2 rounded-lg bg-lagoon-50 px-3 py-2 text-caption text-lagoon-800"}>
						{phase === "done"
							? <CheckCircle2 aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
							: <Loader2 aria-hidden className={phase === "slow" ? "mt-0.5 h-3.5 w-3.5 flex-shrink-0" : "mt-0.5 h-3.5 w-3.5 flex-shrink-0 animate-spin"} />}
						<span>{status}{working && started ? ` (${elapsedWords(now - started)})` : ""}</span>
					</p>
				)}
			</div>
		</FormDialog>
	);
}
