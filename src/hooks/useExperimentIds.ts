// useExperimentIds — which of an app's `cc/` branches are its own tracked work (lib/claude-code countedDrafts). Read only
// for an app that names its experiments and has such a branch, and again when a branch appears that it doesn't know.

import { useEffect, useState } from "react";
import { me } from "@/api/me";
import { useAppWords } from "@/hooks/useAppWords";
import { draftBranches, type AppGitState } from "@/lib/claude-code";

export function useExperimentIds(app: string, state: AppGitState): ReadonlySet<string> | "reading" | null {
	const on = useAppWords(app).has("experiment");
	const [known, setKnown] = useState<{ app: string; ids: ReadonlySet<string> | null } | null>(null);
	const branches = on ? draftBranches(state).filter((b) => b.startsWith("cc/")).join("\n") : "";
	useEffect(() => {
		if (!branches) return;
		let live = true;
		me.experiments(app)
			.then((r) => { if (live) setKnown({ app, ids: new Set((r.experiments ?? []).map((e) => e.id)) }); })
			// Not readable: the ids already known stand; with none, every branch counts, as in any other app.
			.catch(() => { if (live) setKnown((k) => (k?.app === app ? k : { app, ids: null })); });
		return () => { live = false; };
	}, [app, branches]);
	if (!branches) return null;
	return known?.app === app ? known.ids : "reading";
}
