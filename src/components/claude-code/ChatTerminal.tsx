// ChatTerminal — "Open in my terminal" on a chat, and the line that says which session the chat is (CLAUDE-CODE.md section 12.12).
//
// The Lumid plugin does the work: it gets the conversation and the code with the person's own logins, after asking in the
// terminal. Studio only asks an open terminal to do so, or says what to type in Claude Code.

import { useEffect, useMemo, useState } from "react";
import { SquareTerminal } from "lucide-react";
import { FormDialog } from "@/components/ui/form-dialog";
import { me } from "@/api/me";
import CodeBlock from "@/components/claude-code/CodeBlock";
import SwitchTerminal from "@/components/claude-code/SwitchTerminal";
import { useCloudSession, useTerminals } from "@/hooks/useTerminals";
import { PLUGIN_INSTALL, PLUGIN_LOGIN, refApp, refForChat, sessionCommand } from "@/lib/claude-code";
import { chatPlace, chatTerminal, cloudOn, experimentOf, opensChats, parseChatSession, plainText, type ChatSession } from "@/lib/terminals";
import { cn } from "@/lib/utils";

interface Which { chatId: string; sessionId: string | null }

/** Which session the chat is, and where it stands. */
function useChatStands({ chatId, sessionId }: Which) {
	const list = useTerminals(), cloud = useCloudSession();
	const [kept, setKept] = useState<ChatSession | null>(null);
	const terminal = chatTerminal(list, chatId, sessionId, kept);
	const at = terminal?.ref ?? "";
	// Read again when a terminal took it, left it, or made it a session.
	useEffect(() => {
		let live = true;
		void fetch("/api/v1/me/chats", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).then((j) => {
			const row = (j?.data?.chats as Array<{ id?: unknown; session?: unknown }> | undefined)?.find((c) => c.id === chatId);
			if (live) setKept(parseChatSession(row?.session));
		}).catch(() => {});
		return () => { live = false; };
	}, [chatId, at]);

	const ref = at.startsWith("experiment:") ? at : kept?.ref ?? "";
	const app = refApp(ref), id = app ? experimentOf(ref, app) : null;
	const [exp, setExp] = useState<{ ref: string; title: string; status: string } | null>(null);
	useEffect(() => {
		if (!app || !id) return;
		let live = true;
		void me.experiments(app).then(({ experiments }) => {
			const e = experiments.find((x) => x.id === id);
			if (live && e) setExp({ ref, title: plainText(e.title, 80), status: e.status });
		}).catch(() => {});
		return () => { live = false; };
	}, [app, id, ref]);
	const known = exp?.ref === ref ? exp : null;
	const place = chatPlace(terminal, app && id ? cloudOn(cloud, app, id) : undefined, kept, known);
	return { session: id ? known?.title || id : "", place, isOpen: !!terminal };
}

function Stands({ session, place, isOpen }: ReturnType<typeof useChatStands>) {
	return <>
		{session ? <><span className="font-medium text-ink-900">Session: {session}</span>{place && `, ${place}`}.</> : <>Not a session yet{place && `, ${place}`}.</>}
		{isOpen && " What you write here does not reach the terminal."}
	</>;
}

/** The line above the conversation. Nothing while the chat was never opened elsewhere. */
export function ChatStands(which: Which) {
	const s = useChatStands(which);
	if (!s.session && !s.place) return null;
	return (
		<p role="status" data-chat-stands className="mx-auto flex w-full max-w-3xl flex-shrink-0 items-start gap-2 px-4 py-1.5 text-caption text-ink-700">
			<SquareTerminal aria-hidden className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ink-600" />
			<span className="min-w-0 break-words"><Stands {...s} /></span>
		</p>
	);
}

function ChatDialog({ which, onClose }: { which: Which; onClose: () => void }) {
	const claudeRef = refForChat(which.chatId);
	const stands = useChatStands(which);
	const list = useTerminals();
	const able = useMemo(() => list.filter(opensChats), [list]);
	return (
		<FormDialog title="Open in my terminal" label="Open in my terminal" onClose={onClose}
			description="The whole conversation opens in Claude Code on your computer, with its code when it has an app. Claude Code asks you there first. This chat stays as it is.">
			<p className="text-caption text-ink-700" data-chat-dialog-stands><Stands {...stands} /></p>
			<SwitchTerminal chat typed claudeRef={claudeRef} res={{ session_id: which.sessionId }} openCommand="" />
			<div className="space-y-2" data-cc-typed>
				<p className="text-caption text-ink-700">
					{able.length > 0 ? "Or type this in Claude Code:"
						: list.length > 0 ? "The Lumid plugin in your open Claude Code is too old for this. Type /plugin there, choose Marketplaces, lumid, Update marketplace, then type /reload-plugins. After that, type:"
						: "No Claude Code is open. Start Claude Code on your computer, then type this in it:"}
				</p>
				<CodeBlock label="open in Claude Code" text={sessionCommand(claudeRef)!} />
			</div>
			{list.length === 0 && (
				<div className="space-y-2" data-cc-first-time>
					<p className="text-caption text-ink-700">The first time on a computer, type these two before it:</p>
					<CodeBlock label="install the plugin" text={PLUGIN_INSTALL} />
					<CodeBlock label="sign in" text={PLUGIN_LOGIN} />
				</div>
			)}
		</FormDialog>
	);
}

export default function ChatTerminal({ labeled, ...which }: Which & { labeled?: boolean }) {
	const [open, setOpen] = useState(false);
	if (!sessionCommand(refForChat(which.chatId))) return null;
	return (
		<>
			<button type="button" data-testid="chat-terminal-button" aria-label="Open in my terminal" title="Open in my terminal" onClick={() => setOpen(true)}
				className={cn("inline-flex h-7 flex-shrink-0 items-center justify-center gap-1.5 rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", labeled ? "w-7 md:w-auto md:px-2" : "w-7")}>
				<SquareTerminal className="h-4 w-4" aria-hidden />
				{labeled && <span className="hidden text-caption font-medium md:inline">Open in my terminal</span>}
			</button>
			{open && <ChatDialog which={which} onClose={() => setOpen(false)} />}
		</>
	);
}
