// /studio/account/connect/claude-code?code=BCDF-GHJK — approve a terminal that typed /lumid:login (CLAUDE-CODE.md 12.6).
//
// The person sees the code their terminal shows and the computer's name, and says yes or no. The terminal then collects
// its own token; none is shown here. Signing in first is the shell's AuthGuard, which comes back to this address.

import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { Field, fieldCls } from "@/components/ui/form-dialog";
import { answerTerminalSignIn, getTerminalSignIn, type TerminalSignIn } from "@/api/identity";
import { isSessionExpired } from "@/api/client";
import { useAuth } from "@/hooks/useAuth";
import { cleanSignInCode, plainMachine } from "@/lib/terminal-sign-in";

type State =
	| { kind: "loading" }
	| { kind: "ask"; ask: TerminalSignIn }
	| { kind: "approved" } | { kind: "denied" }
	| { kind: "ended" }
	| { kind: "error"; message: string };

const GONE = 404;
const failed = (e: unknown): State => {
	const status = (e as { response?: { status?: number } })?.response?.status;
	if (status === GONE) return { kind: "ended" };
	return { kind: "error", message: (e as Error)?.message || "Couldn't reach Lumid." };
};

export default function ConnectClaudeCodePage() {
	const [params, setParams] = useSearchParams();
	const code = cleanSignInCode(params.get("code"));
	const { user } = useAuth();
	const [st, setSt] = useState<State>({ kind: "loading" });
	const [busy, setBusy] = useState<"yes" | "no" | null>(null);
	const [typed, setTyped] = useState("");
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		if (!code) return;
		let live = true;
		setSt({ kind: "loading" });
		getTerminalSignIn(code)
			.then((ask) => { if (live) setSt(ask.state === "pending" ? { kind: "ask", ask } : { kind: "ended" }); })
			.catch((e) => { if (live && !isSessionExpired(e)) setSt(failed(e)); });
		return () => { live = false; };
	}, [code, attempt]);

	const answer = async (approve: boolean) => {
		if (!code) return;
		setBusy(approve ? "yes" : "no");
		try { await answerTerminalSignIn(code, approve); setSt({ kind: approve ? "approved" : "denied" }); }
		catch (e) { if (!isSessionExpired(e)) setSt(failed(e)); }
		finally { setBusy(null); }
	};
	const typedCode = cleanSignInCode(typed);
	const enter = (e: FormEvent) => { e.preventDefault(); if (typedCode) setParams({ code: typedCode }, { replace: true }); };

	return (
		<div className="max-w-[560px] space-y-4">
			<PageHeader className="pt-2 pb-2" title="Sign in Claude Code" subtitle="A terminal asked to use your Lumid account." />
			<section className="space-y-4 rounded-xl border border-ink-200 bg-card p-5" data-testid="cc-sign-in" data-state={code ? st.kind : "code"}>
				{!code && (
					<form onSubmit={enter} className="space-y-3">
						<Field label="Code from your terminal" htmlFor="cc-code" hint={<>Type <code className="font-mono">/lumid:login</code> in Claude Code to get one.</>}>
							<input id="cc-code" autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="BCDF-GHJK" maxLength={20}
								className={`${fieldCls} font-mono uppercase tracking-widest`} />
						</Field>
						<Button type="submit" variant="accent" disabled={!typedCode}>Continue</Button>
					</form>
				)}

				{code && st.kind === "loading" && <div role="status" aria-label="Loading" className="space-y-3"><Skeleton className="h-12 rounded-lg" /><Skeleton className="h-16 rounded-lg" /></div>}

				{code && st.kind === "ask" && <>
					<div className="space-y-1">
						<p className="text-caption text-ink-600">Your terminal must show this code:</p>
						<p className="font-mono text-h2 font-semibold tracking-widest text-ink-900" data-cc-code>{code}</p>
					</div>
					<dl className="space-y-2 border-y border-ink-100 py-3 text-meta">
						<div className="flex gap-3"><dt className="w-28 flex-shrink-0 text-ink-600">Computer</dt><dd className="min-w-0 break-words font-medium text-ink-900">{plainMachine(st.ask.machine)}</dd></div>
						{user?.email && <div className="flex gap-3"><dt className="w-28 flex-shrink-0 text-ink-600">Your account</dt><dd className="min-w-0 break-words text-ink-900">{user.email}</dd></div>}
						<div className="flex gap-3"><dt className="w-28 flex-shrink-0 text-ink-600">It may</dt><dd className="min-w-0 text-ink-900">use the Lumid tools as you, and read and push your apps on xp.io, for 90 days</dd></div>
					</dl>
					<p className="rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-caption text-ember-800">
						Approve only if you just typed <code className="font-mono">/lumid:login</code> yourself. If someone sent you this link, press Refuse.
					</p>
					<div className="flex flex-wrap gap-2">
						<Button type="button" variant="accent" disabled={!!busy} onClick={() => answer(true)}>{busy === "yes" ? "Approving…" : "Approve"}</Button>
						<Button type="button" variant="outline" disabled={!!busy} onClick={() => answer(false)}>{busy === "no" ? "Refusing…" : "Refuse"}</Button>
					</div>
				</>}

				{code && st.kind === "approved" && (
					<div role="status" className="space-y-2 text-meta text-ink-800">
						<p className="flex items-center gap-2 font-medium text-ink-900"><Check aria-hidden className="h-4 w-4 text-gold-700" />Approved</p>
						<p>Go back to your terminal. It signs in by itself within a few seconds.</p>
						<p className="text-caption text-ink-600">You can revoke it any time under <Link className="font-medium text-gold-700 underline-offset-2 hover:underline" to="/studio/account/tokens">Personal access tokens</Link>.</p>
					</div>
				)}
				{code && st.kind === "denied" && <p role="status" className="text-meta text-ink-800">Refused. That terminal got nothing.</p>}
				{code && st.kind === "ended" && (
					<div role="alert" className="space-y-1 text-meta text-ink-800">
						<p className="flex items-center gap-2 font-medium text-ink-900"><SquareTerminal aria-hidden className="h-4 w-4 text-ink-600" />This code has ended or was already used</p>
						<p>Type <code className="font-mono">/lumid:login</code> in Claude Code to get a new one.</p>
					</div>
				)}
				{code && st.kind === "error" && (
					<div role="alert" className="space-y-3 text-meta text-brick-700">
						<p>{st.message}</p>
						<Button type="button" variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
					</div>
				)}
			</section>
		</div>
	);
}
