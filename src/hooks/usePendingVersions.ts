// usePendingVersions — the app's experiments with the versions Add versions saved a moment ago and the list doesn't
// carry yet (lib/pending-versions). Re-renders on a save and drops what the list has caught up with.

import { useEffect, useMemo, useState } from "react";
import type { MeExperiment } from "@/api/me";
import { pendingStore, prunePending, withPendingVersions, PENDING_VERSIONS_EVENT, PENDING_VERSION_TTL_MS } from "@/lib/pending-versions";

export function usePendingVersions(app: string, exps: MeExperiment[]): MeExperiment[] {
	const [tick, setTick] = useState(0);
	useEffect(() => {
		const on = (e: Event) => { if ((e as CustomEvent<{ app?: string }>).detail?.app === app) setTick((n) => n + 1); };
		window.addEventListener(PENDING_VERSIONS_EVENT, on);
		// Once a minute, so an entry past its time stops showing even if the list never catches up.
		const t = window.setInterval(() => setTick((n) => n + 1), Math.min(60_000, PENDING_VERSION_TTL_MS));
		return () => { window.removeEventListener(PENDING_VERSIONS_EVENT, on); window.clearInterval(t); };
	}, [app]);
	useEffect(() => { prunePending(pendingStore(), app, exps, Date.now()); }, [app, exps]);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	return useMemo(() => exps.map((e) => withPendingVersions(e, pendingStore(), app, Date.now())), [app, exps, tick]);
}
