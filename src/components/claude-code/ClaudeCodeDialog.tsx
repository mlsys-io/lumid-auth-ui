// ClaudeCodeDialog — "Open in Claude Code" (CLAUDE-CODE.md sections 7 and 11).
//
// No link, script or handoff code: it shows copyable command blocks built from
// GET /me/refs/resolve. Selecting an object is moving the user's checkout to that
// state. The rule it teaches: files go through git, actions go through MCP.
//
//   Once per machine   token (the "Claude Code" preset, shown once) + the credential and MCP lines
//   Once per app       git clone
//   This object        the lines that change per click
//
// The one form format (ui/form-dialog): pop-up, labelled fields, Cancel + accent primary.
// Only tokens (ink / gold / brick) are used, so light and dark follow the theme.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormDialog, FormFooter, Field, fieldCls } from "@/components/ui/form-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { me } from "@/api/me";
import { listPATs, mintPAT, revokePAT, type PATInfo } from "@/api/identity";
import { copyText } from "@/lib/save-text";
import {
	buildBlocks, connectedTokens, expiryState, expiryWords, refWords, tokenNeedingRotation,
	type RefResolve,
} from "@/lib/claude-code";
import { cn } from "@/lib/utils";

function CodeBlock({ text, label }: { text: string; label: string }) {
	const [done, setDone] = useState(false);
	const copy = async () => {
		if (await copyText(text)) { setDone(true); window.setTimeout(() => setDone(false), 1600); }
		else toast.error("Couldn't copy. Select the text and copy it by hand.");
	};
	return (
		<div className="relative rounded-lg border border-ink-200 bg-ink-50">
			<pre aria-label={label} data-cc-block={label} data-testid="cc-command-block" tabIndex={0}
				className="overflow-x-auto px-3 py-2.5 pr-10 font-mono text-caption leading-relaxed text-ink-900">{text}</pre>
			<button type="button" onClick={copy} aria-label={`Copy: ${label}`} title="Copy"
				className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md bg-ink-50 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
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

	const blocks = res ? buildBlocks(res, pat) : null;
	const copyAll = async () => {
		if (!blocks) return;
		const text = [open ? blocks.machine : null, blocks.app, blocks.object].filter(Boolean).join("\n\n");
		if (await copyText(text)) toast.success("Copied"); else toast.error("Couldn't copy. Select the text and copy it by hand.");
	};

	return (
		<FormDialog size="lg" title="Open in Claude Code" label="Open in Claude Code" onClose={onClose}
			description={<>Move your own terminal to {refWords(claudeRef)}. Files go through git; actions (runs, feedback, results) go through the Lumid tools.</>}
			footer={<FormFooter cancelLabel="Close" onCancel={onClose} action="Copy commands" actionIcon={<Copy className="h-3.5 w-3.5" />}
				actionDisabled={!blocks} onAction={copyAll}
				note="Back in Studio: git push updates the app here; git tag vX.Y.Z && git push --tags publishes it." />}>
			{err && <p role="alert" className="rounded-lg border border-brick-200 bg-brick-50 px-3 py-2 text-caption text-brick-700">{err}</p>}
			{!err && !blocks && <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-24 rounded-lg" /><Skeleton className="h-16 rounded-lg" /></div>}

			{blocks && <>
				<Step n={1} title="Once per machine"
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
								<Button type="button" size="sm" variant="accent" disabled={!!busy} onClick={() => create()}>
									<KeyRound className="h-3.5 w-3.5" />{busy === "create" ? "Creating…" : "Create token"}
								</Button>
							</div>
						</Field>
						{tokErr && <p role="alert" className="text-caption text-brick-700">{tokErr}</p>}
						{pat && <p className="text-caption text-gold-800" data-cc-token-once>Your token is in the first line below. It is shown only now; closing this window forgets it.</p>}
						<CodeBlock label="once per machine" text={blocks.machine} />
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

				<Step n={2} title="Once per app" hint="Skip this if you already cloned it.">
					<CodeBlock label="once per app" text={blocks.app} />
				</Step>

				<Step n={3} title="This object" hint="Moves your checkout to it, then opens it in Claude Code.">
					<CodeBlock label="this object" text={blocks.object} />
					<ul className="list-disc space-y-0.5 pl-5 text-caption text-ink-600">
						{blocks.notes.map((n) => <li key={n}>{n}</li>)}
					</ul>
				</Step>
			</>}
		</FormDialog>
	);
}
