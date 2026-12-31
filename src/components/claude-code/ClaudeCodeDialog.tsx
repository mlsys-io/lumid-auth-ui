// ClaudeCodeDialog — "Open in Claude Code" (CLAUDE-CODE.md sections 7 and 11).
//
// No link, script or handoff code: it shows copyable command blocks built from
// GET /me/refs/resolve. Selecting an object is moving the user's checkout to that
// state. The rule it teaches: files go through git, actions go through MCP.
//
//   1 Set up this computer (once)   two commands typed in Claude Code: the plugin, and /lumid:login. The shell lines are
//                                   under "Without the plugin". Tokens are made and revoked on the token page only.
//   2 Open this <object>            clone if not cloned yet, move the checkout, open it in Claude Code
//                                   (idempotent: paste it again in the same folder and it reuses the clone)
//
// Above them, when there is one: an open terminal to switch to this, or the session to continue (SwitchTerminal).
//
// A session that is in the cloud can only be brought back, by a terminal on the computer it came from: that is all it shows.
//
// The one form format (ui/form-dialog): pop-up, labelled fields, Cancel + accent primary.
// Only tokens (ink / gold / brick) are used, so light and dark follow the theme.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Cloud, Copy, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { FormDialog, FormFooter } from "@/components/ui/form-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { me, ME_BASE } from "@/api/me";
import { listPATs, type PATInfo } from "@/api/identity";
import { copyText } from "@/lib/save-text";
import {
	NEW_TOKEN_PATH, PLUGIN_INSTALL, PLUGIN_LOGIN, buildChatBlocks, sessionCommand, chatThread, pushWords, connectedTokens, continueWords, createContinueRunner, groundedApp, expiryState, expiryWords, openTitle, refApp, refWords, tokenNeedingRotation,
	type ContinueState, type RefResolve,
} from "@/lib/claude-code";
import { cn } from "@/lib/utils";
import { useAppWords } from "@/hooks/useAppWords";
import CodeBlock from "@/components/claude-code/CodeBlock";
import SwitchTerminal from "@/components/claude-code/SwitchTerminal";
import { clockWords, WORK_TONE } from "@/components/research/WorkStatus";
import { refreshCloudSession, useCloudSession } from "@/hooks/useTerminals";
import { cloudLine, cloudOn, cloudWords, experimentOf } from "@/lib/terminals";

// One runner for the page: a strict-mode double mount or a quick reopen shares the call in flight.
const runContinue = createContinueRunner(ME_BASE, (url, init) => fetch(url, init));

function Step({ n, title, children, hint }: { n: number; title: string; children: React.ReactNode; hint?: React.ReactNode }) {
	return (
		<section className="space-y-2" data-cc-step={n}>
			<h3 className="flex items-center gap-2 text-meta font-semibold text-ink-900">
				<span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full bg-ink-900 text-micro font-semibold text-white">{n}</span>
				{title}
			</h3>
			{hint && <p className="text-caption text-ink-600">{hint}</p>}
			{children}
		</section>
	);
}

/** With a command to type in Claude Code, that is what shows; the shell steps fold away under it. */
function Shell({ typed, away, children }: { typed: string | null; away?: boolean; children: React.ReactNode }) {
	if (!typed) return <>{children}</>;
	return (
		<>
			<div className="space-y-2" data-cc-typed>
				<p className="text-caption text-ink-700">{away ? "Or type this in Claude Code, on that computer:" : "Or type this in Claude Code:"}</p>
				<CodeBlock label="open in Claude Code" text={typed} />
			</div>
			{!away && <details data-cc-first-time>
				<summary className="cursor-pointer text-caption font-medium text-gold-700 underline-offset-2 hover:underline">First time, or on another computer</summary>
				<div className="mt-3 space-y-4">{children}</div>
			</details>}
		</>
	);
}

export default function ClaudeCodeDialog({ claudeRef, onClose }: { claudeRef: string; onClose: () => void }) {
	const [res, setRes] = useState<RefResolve | null>(null);
	const L = useAppWords(refApp(claudeRef));
	const [err, setErr] = useState<string | null>(null);
	const [tokens, setTokens] = useState<PATInfo[] | null>(null);
	const [machineOpen, setMachineOpen] = useState<boolean | null>(null);
	const [cont, setCont] = useState<ContinueState>({ kind: "skip" });
	const [attempt, setAttempt] = useState(0);
	const polls = useRef(0); // automatic "already saving" re-checks; a manual Retry resets it
	const [showStale, setShowStale] = useState(false);

	// Chat grounded on an app: save the sandbox working copy to cc/<thread> BEFORE showing the commands.
	const thread = chatThread(claudeRef);
	const app = res && thread ? groundedApp(res) : null;
	useEffect(() => {
		if (!thread || !app) { setCont({ kind: "skip" }); return; }
		let live = true;
		setCont({ kind: "saving" }); setShowStale(false);
		let timer: number | undefined;
		void runContinue(thread, app).then((st) => {
			if (!live) return;
			setCont(st);
			// Another save of this thread is running: look again shortly instead of failing.
			// Capped: after ~1 minute (20 looks) stop waiting and offer Retry instead of polling forever.
			if (st.kind === "saving") {
				if (polls.current >= 20) setCont({ kind: "error", message: "Saving is taking longer than expected." } as ContinueState);
				else timer = window.setTimeout(() => { if (live) { polls.current += 1; setAttempt((n) => n + 1); } }, 3000);
			}
		});
		return () => { live = false; window.clearTimeout(timer); };
	}, [thread, app, attempt]);

	useEffect(() => {
		let live = true;
		setRes(null); setErr(null);
		me.resolveRef(claudeRef).then((r) => { if (live) setRes(r); })
			.catch((e) => { if (live) setErr(e?.message || "Couldn't look this up."); });
		return () => { live = false; };
	}, [claudeRef]);

	const loadTokens = useCallback(async () => {
		try { setTokens(await listPATs()); } catch { setTokens([]); }
	}, []);
	useEffect(() => { void loadTokens(); }, [loadTokens]);

	const nowSec = Math.floor(Date.now() / 1000);
	const connected = useMemo(() => connectedTokens(tokens ?? []), [tokens]);
	const due = useMemo(() => tokenNeedingRotation(tokens ?? [], nowSec), [tokens, nowSec]);
	// Collapsed once the user already has a token.
	const open = machineOpen ?? (tokens !== null && connected.length === 0);

	const saved = cont.kind === "saved" ? cont : null;
	// A turn's session id is saved after the dialog's first look-up (the dialog can open the moment the
	// reply lands), so look again once the branch is pushed; otherwise the block has no `claude --resume`.
	useEffect(() => {
		if (!saved) return;
		let live = true;
		let timer = 0;
		let tries = 0;
		const look = () => {
			me.resolveRef(claudeRef).then((r) => {
				if (!live) return;
				setRes(r);
				// the session id may still be on its way to the saved chat: ask again a few times
				if (!r.session_id && (tries += 1) < 6) timer = window.setTimeout(look, 2000);
			}).catch(() => {});
		};
		look();
		return () => { live = false; window.clearTimeout(timer); };
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [saved?.branch, claudeRef]);
	const blocks = res && cont.kind !== "saving" ? buildChatBlocks(res, saved) : null;
	// After a failed save the commands are only offered on request, and marked as possibly stale.
	const showBlocks = !!blocks && (cont.kind !== "error" || showStale);
	const inCloud = useCloudSession();
	useEffect(() => { refreshCloudSession(); }, []);
	const cloudApp = refApp(claudeRef), cloudExp = cloudApp ? experimentOf(claudeRef, cloudApp) : null;
	const away = cloudApp && cloudExp ? cloudOn(inCloud, cloudApp, cloudExp) : undefined;
	const there = cloudLine(away);
	const typed = sessionCommand(claudeRef) ?? (away ? "/lumid:sessions" : null);
	const copyAll = async () => {
		if (!blocks) return;
		if (await copyText(typed ?? blocks.open)) toast.success("Copied"); else toast.error("Couldn't copy. Select the text and copy it by hand.");
	};

	return (
		<FormDialog size="lg" title="Open in Claude Code" label="Open in Claude Code" onClose={onClose}
			description={<>Move your own terminal to {refWords(claudeRef, L)}. Files go through git; actions ({L.many("run")}, feedback, results) go through the Lumid tools.</>}
			// One way to close: the ✕ (a footer "Close" beside it was a second, 2026-12-21 fresh-user pass).
			footer={<FormFooter action={typed ? "Copy command" : "Copy commands"} actionIcon={<Copy className="h-3.5 w-3.5" />}
				actionDisabled={!blocks || !showBlocks} onAction={copyAll}
				note={away ? undefined : pushWords(res)} />}>
			{err && <p role="alert" className="rounded-lg border border-brick-200 bg-brick-50 px-3 py-2 text-caption text-brick-700">{err}</p>}
			{!err && !res && <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-24 rounded-lg" /><Skeleton className="h-16 rounded-lg" /></div>}

			{res && cont.kind !== "skip" && (
				<div data-testid="cc-continue" data-state={cont.kind} role={cont.kind === "error" ? "alert" : "status"}
					className={cn("space-y-2 rounded-lg border px-3 py-2 text-caption",
						cont.kind === "error" ? "border-brick-200 bg-brick-50 text-brick-700" : "border-ink-200 bg-ink-50 text-ink-700")}>
					<p className="flex items-center gap-2">
						{cont.kind === "saving" && <RefreshCw aria-hidden className="h-3.5 w-3.5 animate-spin" />}
						{cont.kind === "saved" && <Check aria-hidden className="h-3.5 w-3.5 text-gold-700" />}
						<span className="min-w-0 flex-1">{continueWords(cont)}</span>
					</p>
					{cont.kind === "saving" && res.pushed !== true && <p className="text-micro text-ink-600">The branch has not been pushed yet; the commands appear once it is.</p>}
					{cont.kind === "error" && (
						<div className="flex flex-wrap items-center gap-2">
							<Button type="button" size="sm" variant="secondary" onClick={() => { polls.current = 0; setAttempt((n) => n + 1); }}>
								<RefreshCw className="h-3.5 w-3.5" />Retry
							</Button>
							{!showStale && <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setShowStale(true)}>Show the commands anyway</button>}
						</div>
					)}
				</div>
			)}
			{res && cont.kind === "skip" && thread && (
				<p className="text-caption text-ink-600" data-testid="cc-session-only">This conversation is not tied to an app, so only the session comes with you; there is no code to pull.</p>
			)}

			{showBlocks && <>
				{cont.kind === "error" && <p className="text-caption font-medium text-ember-700" data-testid="cc-stale">These commands may be out of date: your latest session was not saved to git.</p>}
				{away && there && (
					<div className="flex items-start gap-2 text-caption" role="status" data-cc-cloud={away.state}>
						<Cloud aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
						<p className="min-w-0 break-words text-ink-700"><span className={cn("font-medium", WORK_TONE[there.tone])}>{there.text}.</span> {cloudWords(away, clockWords)}</p>
					</div>
				)}
				<SwitchTerminal claudeRef={claudeRef} res={res!} openCommand={blocks.open} typed={!!typed} cloud={away} canSend={!inCloud && !!sessionCommand(claudeRef)} />
				<Shell typed={typed} away={!!away}>
				<Step n={1} title="Set up this computer (once)"
					hint={open ? undefined : <>This account already has a Claude Code token. <button type="button" className="font-medium text-gold-700 underline-offset-2 hover:underline" onClick={() => setMachineOpen(true)}>Show these commands again</button></>}>
					{open && <>
						{due && (
							<p role="alert" className="rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-caption text-ember-700" data-cc-expiry-warning>
								Your token “{due.name}” {expiryWords(expiryState(due.expires_at, nowSec))}. Type <code className="font-mono">{PLUGIN_LOGIN}</code> to replace it before it stops working.
							</p>
						)}
						<p className="text-caption text-ink-700">In Claude Code, type these one after the other:</p>
						<CodeBlock label="install the plugin" text={PLUGIN_INSTALL} />
						<CodeBlock label="sign in" text={PLUGIN_LOGIN} />
						<p className="text-caption text-ink-600">The second shows a link. Open it and press Approve; there is no token to copy.</p>
						<details className="group" data-cc-other-ways>
							<summary className="cursor-pointer text-caption font-medium text-gold-700 underline-offset-2 hover:underline">Without the plugin</summary>
							<div className="mt-2 space-y-2">
								<p className="text-caption text-ink-600">
									Make a “Claude Code” token under <Link to={NEW_TOKEN_PATH} onClick={onClose} className="font-medium text-gold-700 underline-offset-2 hover:underline">Personal access tokens</Link>, put it in the first line, and run this in a terminal.
								</p>
								<CodeBlock label="set up this computer" text={blocks.machine} />
								<p className="text-caption text-ink-600">If git has no credential helper yet, the second line sets <code className="font-mono">store</code> for xp.io, which keeps the token in <code className="font-mono">~/.git-credentials</code>.</p>
							</div>
						</details>
						{connected.length > 0 && (
							<p className="text-caption text-ink-600" data-cc-connected>
								You have {connected.length} Claude Code {connected.length === 1 ? "token" : "tokens"}. See or revoke {connected.length === 1 ? "it" : "them"} under <Link to="/studio/account/tokens" onClick={onClose} className="font-medium text-gold-700 underline-offset-2 hover:underline">Personal access tokens</Link>.
							</p>
						)}
					</>}
				</Step>

				<Step n={2} title={openTitle(claudeRef, L)} hint="Paste it in the folder that holds your clones. It clones the app the first time, moves your copy to this state, then opens it in Claude Code.">
					<CodeBlock label="open this" text={blocks.open} />
					<ul className="list-disc space-y-0.5 pl-5 text-caption text-ink-600">
						{blocks.notes.map((n) => <li key={n}>{n}</li>)}
					</ul>
				</Step>
				</Shell>
			</>}
		</FormDialog>
	);
}
