// ClaudeCodeDialog — "Open in Claude Code" (CLAUDE-CODE.md sections 7 and 11).
//
// No link, script or handoff code: it shows copyable command blocks built from
// GET /me/refs/resolve. Selecting an object is moving the user's checkout to that
// state. The rule it teaches: files go through git, actions go through MCP.
//
//   1 Set up this computer (once)   token (the "Claude Code" preset, shown once) + the credential and MCP lines
//   2 Open this <object>            clone if not cloned yet, move the checkout, open it in Claude Code
//                                   (idempotent: paste it again in the same folder and it reuses the clone)
//
// The one form format (ui/form-dialog): pop-up, labelled fields, Cancel + accent primary.
// Only tokens (ink / gold / brick) are used, so light and dark follow the theme.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormDialog, FormFooter, Field, fieldCls } from "@/components/ui/form-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { me, ME_BASE } from "@/api/me";
import { listPATs, mintPAT, revokePAT, type PATInfo } from "@/api/identity";
import { copyText } from "@/lib/save-text";
import {
	buildChatBlocks, chatThread, connectedTokens, continueWords, createContinueRunner, groundedApp, expiryState, expiryWords, openTitle, refWords, tokenNeedingRotation,
	type ContinueState, type RefResolve,
} from "@/lib/claude-code";
import { cn } from "@/lib/utils";

// One runner for the page: a strict-mode double mount or a quick reopen shares the call in flight.
const runContinue = createContinueRunner(ME_BASE, (url, init) => fetch(url, init));

function CodeBlock({ text, label }: { text: string; label: string }) {
	const [done, setDone] = useState(false);
	const copy = async () => {
		if (await copyText(text)) { setDone(true); window.setTimeout(() => setDone(false), 1600); }
		else toast.error("Couldn't copy. Select the text and copy it by hand.");
	};
	return (
		// The copy button has its own column: a long line scrolls inside the code's box and never runs under it
		// (a right padding only pads the END of a scrolled line, so the clone line ran under the icon).
		<div className="flex items-start rounded-lg border border-ink-200 bg-ink-50">
			<pre aria-label={label} data-cc-block={label} data-testid="cc-command-block" tabIndex={0}
				className="min-w-0 flex-1 overflow-x-auto py-2.5 pl-3 pr-2 font-mono text-caption leading-relaxed text-ink-900">{text}</pre>
			<button type="button" onClick={copy} aria-label={`Copy: ${label}`} title="Copy" data-cc-copy
				className="m-1.5 inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-ink-50 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
				{done ? <Check className="h-3.5 w-3.5 text-gold-700" /> : <Copy className="h-3.5 w-3.5" />}
			</button>
		</div>
	);
}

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

export default function ClaudeCodeDialog({ claudeRef, onClose }: { claudeRef: string; onClose: () => void }) {
	const [res, setRes] = useState<RefResolve | null>(null);
	const [err, setErr] = useState<string | null>(null);
	const [tokens, setTokens] = useState<PATInfo[] | null>(null);
	const [name, setName] = useState("");
	const [pat, setPat] = useState<string | null>(null); // cleartext, this dialog only
	const [busy, setBusy] = useState<string | null>(null);
	const [tokErr, setTokErr] = useState<string | null>(null);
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
	// Collapsed once the user already has a token (and none just minted).
	const open = machineOpen ?? (tokens !== null && connected.length === 0);

	const create = async (replace?: PATInfo) => {
		setBusy(replace ? `rotate-${replace.id}` : "create"); setTokErr(null);
		try {
			const t = await mintPAT({ name: name.trim() || (replace ? `${replace.name} (rotated)` : ""), preset: "claude_code" });
			setPat(t.token); setName(""); setMachineOpen(true);
			if (replace) { try { await revokePAT(replace.id); } catch { toast.message("The new token is ready. Revoke the old one below."); } }
			await loadTokens();
		} catch (e) { setTokErr((e as Error)?.message || "Couldn't create the token."); }
		finally { setBusy(null); }
	};
	const revoke = async (t: PATInfo) => {
		setBusy(`revoke-${t.id}`); setTokErr(null);
		try { await revokePAT(t.id); await loadTokens(); toast.success(`Revoked ${t.name}`); }
		catch (e) { setTokErr((e as Error)?.message || "Couldn't revoke it."); }
		finally { setBusy(null); }
	};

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
	const blocks = res && cont.kind !== "saving" ? buildChatBlocks(res, saved, pat) : null;
	// After a failed save the commands are only offered on request, and marked as possibly stale.
	const showBlocks = !!blocks && (cont.kind !== "error" || showStale);
	const copyAll = async () => {
		if (!blocks) return;
		const text = [open ? blocks.machine : null, blocks.open].filter(Boolean).join("\n\n");
		if (await copyText(text)) toast.success("Copied"); else toast.error("Couldn't copy. Select the text and copy it by hand.");
	};

	return (
		<FormDialog size="lg" title="Open in Claude Code" label="Open in Claude Code" onClose={onClose}
			description={<>Move your own terminal to {refWords(claudeRef)}. Files go through git; actions (runs, feedback, results) go through the Lumid tools.</>}
			footer={<FormFooter cancelLabel="Close" onCancel={onClose} action="Copy commands" actionIcon={<Copy className="h-3.5 w-3.5" />}
				actionDisabled={!blocks || !showBlocks} onAction={copyAll}
				note="Back in Studio: git push updates the app here; git tag vX.Y.Z && git push --tags publishes it." />}>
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
				<Step n={1} title="Set up this computer (once)"
					hint={open ? undefined : <>You already have a Claude Code token. <button type="button" className="font-medium text-gold-700 underline-offset-2 hover:underline" onClick={() => setMachineOpen(true)}>Show these commands again</button></>}>
					{open && <>
						{due && (
							<div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-caption text-ember-700" data-cc-expiry-warning>
								<span className="min-w-0 flex-1">Your token “{due.name}” {expiryWords(expiryState(due.expires_at, nowSec))}. Make a new one before it stops working.</span>
								<Button type="button" size="sm" variant="secondary" disabled={!!busy} onClick={() => create(due)}>
									<RefreshCw className="h-3.5 w-3.5" />Rotate
								</Button>
							</div>
						)}
						<Field label="Token name" optional htmlFor="cc-token-name" hint="Mints a 90-day token that can use the Lumid tools and git on xp.io, nothing else. It is shown once.">
							<div className="flex flex-wrap items-center gap-2">
								<input id="cc-token-name" className={cn(fieldCls, "min-w-0 flex-1")} value={name} maxLength={60}
									onChange={(e) => setName(e.target.value)} placeholder="Claude Code, laptop" />
								<Button type="button" size="sm" variant="accent" disabled={!!busy} onClick={() => create()} data-guide="tokens.create">
									<KeyRound className="h-3.5 w-3.5" />{busy === "create" ? "Creating…" : "Create token"}
								</Button>
							</div>
						</Field>
						{tokErr && <p role="alert" className="text-caption text-brick-700">{tokErr}</p>}
						{pat && <p className="text-caption text-gold-800" data-cc-token-once>Your token is in the first line below. It is shown only now; closing this window forgets it.</p>}
						<CodeBlock label="set up this computer" text={blocks.machine} />
						<p className="text-caption text-ink-600">If git has no credential helper yet, the second line sets <code className="font-mono">store</code> for xp.io, which keeps the token in <code className="font-mono">~/.git-credentials</code>.</p>
						{connected.length > 0 && (
							<div className="space-y-1.5" data-cc-connected>
								<div className="eyebrow text-ink-600">Connected tokens</div>
								<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200 bg-card">
									{connected.map((t) => {
										const ex = expiryState(t.expires_at, nowSec);
										return (
											<li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
												<div className="min-w-0 flex-1">
													<div className="truncate text-meta font-medium text-ink-900">{t.name}</div>
													<div className={cn("text-micro", ex.kind === "soon" || ex.kind === "expired" ? "text-ember-700" : "text-ink-600")}>{expiryWords(ex)}</div>
												</div>
												<Button type="button" size="sm" variant="ghost" disabled={!!busy} onClick={() => revoke(t)} aria-label={`Revoke ${t.name}`}>
													<Trash2 className="h-3.5 w-3.5" />Revoke
												</Button>
											</li>
										);
									})}
								</ul>
							</div>
						)}
					</>}
				</Step>

				<Step n={2} title={openTitle(claudeRef)} hint="Paste it in the folder that holds your clones. It clones the app the first time, moves your copy to this state, then opens it in Claude Code.">
					<CodeBlock label="open this" text={blocks.open} />
					<ul className="list-disc space-y-0.5 pl-5 text-caption text-ink-600">
						{blocks.notes.map((n) => <li key={n}>{n}</li>)}
					</ul>
				</Step>
			</>}
		</FormDialog>
	);
}
