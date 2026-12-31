// useAppWords — the words this app shows (lib/app-labels), on any surface. The research page's own read of the config
// fills them; elsewhere (the Claude Code dialog, a run page) the config is read once per app. Until it answers, and
// when it can't be read, the normal words show.

import { useEffect, useSyncExternalStore } from "react";
import { me } from "@/api/me";
import { knownWords, NORMAL_WORDS, onLabels, rememberLabels, type AppWords } from "@/lib/app-labels";

const asked = new Set<string>();

function ask(app: string) {
	if (asked.has(app)) return;
	asked.add(app);
	me.appConfig(app).then(async ({ yaml }) => {
		if (knownWords(app)) return;
		// Most apps set none: don't parse a large config to learn that.
		rememberLabels(app, /\blabels\b/.test(yaml ?? "") ? (await import("@/lib/app-spec")).readAppSpec(yaml).labels : undefined);
	}).catch(() => { asked.delete(app); });
}

export function useAppWords(app: string | null | undefined): AppWords {
	const words = useSyncExternalStore(onLabels, () => (app ? knownWords(app) : undefined) ?? NORMAL_WORDS);
	useEffect(() => { if (app && !knownWords(app)) ask(app); }, [app]);
	return words;
}
