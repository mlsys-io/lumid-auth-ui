import { useEffect, useRef, useState } from "react";
import { me } from "@/api/me";
import type { QueueRow } from "@/lib/compute";
import { runningVersions } from "@/lib/evidence";
import { versionLines, type VersionRun } from "@/lib/service-line";

/** While an experiment has versions in flight: where each one's measurements
 *  stand in a service's line ("#2 in line for Sandbox measurement"), read
 *  every 10 s (tab visible). A measurement names the run that asked for it, so
 *  this reads every item of yours (not by app: a step may call another app's
 *  service, which labels the item with its own name), the app's queue, and the
 *  in-flight runs of the experiment's workflows (for each run's version).
 *  `inFlight` comes from the panel's own read of the queue; each poll hands
 *  the versions still in flight back through `onRunning`, so the panel's marks
 *  stay current and the poll stops itself when the runs end. */
export function useVersionLines(app: string, experimentId: string, loops: string[], versionIds: string[], inFlight: boolean,
	onRunning: (v: Set<string>) => void, whereOf?: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
	const [lines, setLines] = useState<ReadonlyMap<string, string>>(() => new Map());
	// The GPU each version asks for: "Running on GB10" beats the service's title. Read at each poll.
	const whereRef = useRef<ReadonlyMap<string, string> | undefined>(whereOf);
	whereRef.current = whereOf;
	const loopKey = loops.join(","), idKey = versionIds.join(",");
	useEffect(() => {
		if (!inFlight) { setLines(new Map()); return; }
		let on = true;
		const ids = new Set(versionIds);
		const read = async () => {
			if (document.visibilityState !== "visible") return;
			const [m, q, ...rs] = await Promise.allSettled([me.servicesMine(), me.appQueue(app),
				...loops.map((l) => me.cyclesList(app, l, 20))]);
			if (!on) return;
			const rows = q.status === "fulfilled" ? ((q.value.rows || []) as QueueRow[]) : [];
			const runs: VersionRun[] = [];
			rs.forEach((r, i) => {
				if (r.status !== "fulfilled") return;
				for (const c of r.value.cycles || []) if (c.running) runs.push({ loop: loops[i], ts: c.ts, branch_label: c.branch_label, args: c.args });
			});
			const live = runningVersions(rows, experimentId);
			for (const r of runs) {
				const study = typeof r.args?.study === "string" ? r.args.study : "";
				if (r.branch_label && (study === experimentId || (!study && ids.has(r.branch_label)))) live.add(r.branch_label);
			}
			onRunning(live);
			if (m.status === "fulfilled") setLines(versionLines(m.value.items ?? [], rows, app, experimentId, runs, ids, whereRef.current));
		};
		void read();
		const t = window.setInterval(() => void read(), 10_000);
		return () => { on = false; window.clearInterval(t); };
	// eslint-disable-next-line react-hooks/exhaustive-deps -- onRunning is a state setter; loops and ids go by key
	}, [app, experimentId, loopKey, idKey, inFlight]);
	return lines;
}
