import { useEffect, useState } from "react";
import { me } from "@/api/me";
import type { QueueRow } from "@/lib/compute";
import { runningVersions } from "@/lib/evidence";
import { versionLines } from "@/lib/service-line";

/** While an experiment has versions in flight: where each one's measurements
 *  stand in a service's line ("#2 in line for Sandbox measurement"), read
 *  every 10 s (tab visible) from /me/services/mine and the app's queue.
 *  `inFlight` comes from the panel's own read of the queue; each poll hands
 *  the versions still running back through `onRunning`, so the panel's marks
 *  stay current and the poll stops itself when the runs end. */
export function useVersionLines(app: string, experimentId: string, inFlight: boolean, onRunning: (v: Set<string>) => void): ReadonlyMap<string, string> {
	const [lines, setLines] = useState<ReadonlyMap<string, string>>(() => new Map());
	useEffect(() => {
		if (!inFlight) { setLines(new Map()); return; }
		let on = true;
		const read = async () => {
			if (document.visibilityState !== "visible") return;
			const [m, q] = await Promise.allSettled([me.servicesMine({ app }), me.appQueue(app)]);
			if (!on) return;
			const rows = q.status === "fulfilled" ? ((q.value.rows || []) as QueueRow[]) : null;
			if (rows) {
				const now = runningVersions(rows, experimentId);
				onRunning(now);
				if (now.size === 0) return;
			}
			if (m.status === "fulfilled" && rows) setLines(versionLines(m.value.items ?? [], rows, app, experimentId));
		};
		void read();
		const t = window.setInterval(() => void read(), 10_000);
		return () => { on = false; window.clearInterval(t); };
	// eslint-disable-next-line react-hooks/exhaustive-deps -- onRunning is a state setter
	}, [app, experimentId, inFlight]);
	return lines;
}
