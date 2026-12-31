// useSessionNotes — the notes a Claude Code session keeps in the app's own repo (lib/session-notes), read from xp.io
// through the signed-in route on this origin. Read when the panel opens, and again when its branch gets a push.

import { useEffect, useState } from "react";
import { me } from "@/api/me";
import { useAppGit } from "@/hooks/useAppGit";
import { parseSessionNotes, type SessionNotes } from "@/lib/session-notes";

/** undefined while reading; null when there are none, or they can't be read. `on`: false reads nothing. */
export function useSessionNotes(app: string, id: string, on: boolean): SessionNotes | null | undefined {
	const { state, cloneUrl, isOwner } = useAppGit(on ? app : null);
	const branch = `cc/${id}`;
	const pushed = state.heads[branch]?.sha ?? "";
	const main = state.heads.main?.sha ?? ""; // where they are once the session is finished
	const [got, setGot] = useState<{ key: string; notes: SessionNotes | null } | null>(null);
	const key = `${app}/${id}`;
	useEffect(() => {
		if (!on || !cloneUrl) return;
		let live = true;
		me.repoFile(cloneUrl, [branch, "main"], `notes/${id}.md`).then((t) => (t === null ? null : parseSessionNotes(t)), () => null)
			.then((notes) => { if (live) setGot({ key, notes }); });
		return () => { live = false; };
	}, [on, cloneUrl, branch, id, key, pushed, main]);
	if (!on || isOwner === false) return null;
	return got?.key === key ? got.notes : undefined;
}
