// SwitchTerminal — the top of the Claude Code dialog when there is a faster way than the commands under it
// (CLAUDE-CODE.md section 12): an open terminal that can move to this by itself, or a session to continue where it ran.
//
// The click sends a ref and nothing else; the terminal resolves it with its own token and says how it went. The answer
// comes on the runs stream. The commands below stay as they are, whatever happens here.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, RefreshCw, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fieldCls } from "@/components/ui/form-dialog";
import CodeBlock from "@/components/claude-code/CodeBlock";
import { me, MeApiError, streamTerminals } from "@/api/me";
import { refreshTerminals, useTerminals } from "@/hooks/useTerminals";
import { attachCommand, resumeCommand, type RefResolve } from "@/lib/claude-code";
import {
	askFailed, lastOf, openElsewhere, opensChats, parseRequestFrame, optionWords, pickTerminal, plainText, switchAnswered, switching, switchNeedsCommand, switchSeen, switchTick, switchWords, terminalName,
	type CloudSession, type LastTerminal, type RequestFrame, type SwitchState, type Terminal,
} from "@/lib/terminals";
import { cn } from "@/lib/utils";

const LAST = "studio:last-terminal";
function readLast(): LastTerminal | null {
	try { const v = JSON.parse(localStorage.getItem(LAST) || "null"); return v && typeof v.id === "string" ? v : null; } catch { return null; }
}
function keepLast(t: Terminal) { try { localStorage.setItem(LAST, JSON.stringify(lastOf(t))); } catch { /* private mode */ } }

/** `cloud`: this session is in the cloud, so the terminal brings it back, on the computer it came from and nowhere else.
 *  No shell command then: it would open the old copy and split the conversation in two.
 *  `canSend`: nothing is in the cloud, so the open session may go there.
 *  `wake`: it is archived, and this is its Wake up button.
 *  `chat`: a chat comes to the terminal. What to type is in the dialog already, and no shell command can open it.
 *  `typed`: the dialog shows a command to type in Claude Code, so no shell command is offered before something fails. */
export default function SwitchTerminal({ claudeRef, res, openCommand, typed, wake, cloud, canSend, chat }: { claudeRef: string; res: Partial<RefResolve>; wake?: boolean; openCommand: string; typed?: boolean; cloud?: CloudSession; canSend?: boolean; chat?: boolean }) {
	const every = useTerminals();
	const list = useMemo(() => (chat ? every.filter(opensChats) : every), [chat, every]);
	const [picked, setPicked] = useState<string | null>(null);
	const [last] = useState(readLast);
	const [sw, setSw] = useState<SwitchState>({ kind: "none" });
	// An answer can land before the request's own reply has said its id: kept, then matched.
	const early = useRef<RequestFrame[]>([]);
	const alive = useRef(true);
	useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

	useEffect(() => { refreshTerminals(); }, []);
	useEffect(() => { setSw({ kind: "none" }); setPicked(null); early.current = []; }, [claudeRef]);
	useEffect(() => streamTerminals({ terminalRequest: (raw) => {
		const f = parseRequestFrame(raw);
		if (!f) return;
		early.current = [...early.current.slice(-9), f];
		setSw((s) => switchAnswered(s, f));
	} }), []);
	// A lost answer still shows on the terminal itself, as what it is on now.
	useEffect(() => { setSw((s) => switchSeen(s, list)); }, [list]);
	const pending = switching(sw);
	useEffect(() => {
		if (!pending) return;
		const t = window.setInterval(() => setSw((s) => switchTick(s, Date.now())), 1000);
		return () => window.clearInterval(t);
	}, [pending]);

	const sessionId = res.session_id ?? null;
	const here = cloud ? null : list.find((t) => t.ref === claudeRef || (!!sessionId && t.session_id === sessionId)) ?? null;
	// A terminal that still shows the old copy cannot take the session back over it.
	const others = cloud ? list.filter((t) => (!cloud.machine || t.machine === cloud.machine) && t.session_id !== cloud.session_id) : list.filter((t) => t.id !== here?.id);
	const chosen = others.find((t) => t.id === picked) ?? pickTerminal(others, last, res);
	const resume = cloud ? null : resumeCommand({ session_id: res.session_id, project_dir: res.project_dir });
	const attach = !chat && here && here.session_id === sessionId ? attachCommand(sessionId) : null;
	const byHand = attach ?? resume ?? openCommand;

	const go = async (t: Terminal) => {
		early.current = [];
		keepLast(t);
		// It stays the one shown while its own folder, or the list, changes.
		setPicked(t.id);
		setSw({ kind: "sending", terminal: t, ref: claudeRef, at: Date.now() });
		try {
			const request = await me.terminalOpen(t.id, claudeRef);
			if (!alive.current) return;
			setSw((s) => {
				if (s.kind !== "sending") return s;
				const waiting: SwitchState = { ...s, kind: "waiting", request };
				const answer = early.current.find((f) => f.request_id === request);
				return answer ? switchAnswered(waiting, answer) : waiting;
			});
		} catch (e) {
			if (!alive.current) return;
			setSw({ kind: "failed", terminal: t, reason: askFailed(e instanceof MeApiError ? e.status : null, (e as Error)?.message) });
			refreshTerminals();
		}
	};

	if ((cloud ? !others.length : !list.length) && (typed || !resume) && sw.kind === "none") return null;
	return (
		<section aria-label="Continue where you are" className="space-y-3" data-testid="cc-switch" data-state={sw.kind}>
			{here && sw.kind !== "done" && (
				<p className="flex items-start gap-2 text-caption text-ink-700" data-cc-here>
					<SquareTerminal aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
					<span className="min-w-0 break-words">Already open: {optionWords(here, list)}.{canSend && <> To let it go on in the cloud while your computer is off, type <code className="font-mono" data-cc-send>/lumid:sessions send</code> there.</>}</span>
				</p>
			)}
			{others.length > 0 && (
				<div className="flex flex-wrap items-center gap-2">
					{others.length > 1 && (
						<select aria-label="Which terminal" value={chosen?.id ?? ""} disabled={pending} onChange={(e) => { setPicked(e.target.value); setSw({ kind: "none" }); }}
							className={cn(fieldCls, "min-w-0 flex-1 basis-48")}>
							{!chosen && <option value="" disabled>Choose a terminal</option>}
							{others.map((t) => <option key={t.id} value={t.id}>{optionWords(t, others)}</option>)}
						</select>
					)}
					<Button type="button" size="sm" variant="accent" disabled={pending || !chosen} onClick={() => { if (chosen) void go(chosen); }} data-cc-switch-to={chosen?.id ?? ""}
						className="min-w-0 max-w-full" title={chosen ? (cloud ? `Bring it back to ${optionWords(chosen, others)}` : wake ? `Wake it up in ${optionWords(chosen, others)}` : chat ? `Open it in ${optionWords(chosen, others)}` : `Switch ${optionWords(chosen, others)} to this`) : "Choose a terminal first"}>
						<SquareTerminal className="h-3.5 w-3.5 flex-shrink-0" /><span className="min-w-0 truncate">{cloud ? `Bring it back to ${chosen ? terminalName(chosen) : "a terminal"}` : wake ? `Wake up in ${chosen ? terminalName(chosen) : "a terminal"}` : chat ? `Open in ${chosen ? terminalName(chosen) : "a terminal"}` : `Switch ${chosen ? terminalName(chosen) : "a terminal"} to this`}</span>
					</Button>
				</div>
			)}
			{sw.kind !== "none" && (
				<div role={sw.kind === "refused" || sw.kind === "failed" ? "alert" : "status"} data-cc-switch-state={sw.kind}
					className={cn("space-y-2 rounded-lg border px-3 py-2 text-caption", sw.kind === "refused" || sw.kind === "failed" ? "border-brick-200 bg-brick-50 text-brick-700" : "border-ink-200 bg-ink-50 text-ink-700")}>
					<p className="flex items-start gap-2">
						{(sw.kind === "sending" || sw.kind === "waiting") && <RefreshCw aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 animate-spin" />}
						{sw.kind === "done" && <Check aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-gold-700" />}
						<span className="min-w-0 flex-1 break-words">{switchWords(sw, !!cloud || chat)}</span>
					</p>
					{!cloud && !chat && switchNeedsCommand(sw) && <CodeBlock label="run it yourself" text={byHand} />}
				</div>
			)}
			{(attach || (resume && !typed)) && !switchNeedsCommand(sw) && !openElsewhere(sw) && sw.kind !== "done" && (
				<div className="space-y-1.5" data-cc-resume>
					<p className="break-words text-caption text-ink-700">{attach
						? "If that session runs in the background, open it with:"
						: `To continue the last session${res.machine ? ` on ${plainText(res.machine, 60)}` : " on the computer it ran on"}:`}</p>
					<CodeBlock label="continue the session" text={(attach ?? resume)!} />
					<p className="text-caption text-ink-600">On another computer, use the commands below. They bring the files and the saved notes, not the full conversation.</p>
				</div>
			)}
		</section>
	);
}
