// AppActivityBand — the top of an app's home: what this app is running now and
// which of its workflows are failing, so a run is always seen next to the app
// that owns it. Renders NOTHING when nothing is running or failing — a healthy
// app's page stays the app's page.

import { groupActivity } from "@/lib/activity";
import { ActivityView, NeedsFixingRow } from "./ActivityView";
import { useRunsFeed } from "./hooks";

const DAYS = 7;

export default function AppActivityBand({ app, failingOnly = false }: { app: string; failingOnly?: boolean }) {
	const { runs, asOf, truncated } = useRunsFeed(DAYS);
	if (!runs) return null;
	const act = groupActivity(runs, { app });
	if ((failingOnly || act.running.length === 0) && act.failing.length === 0) return null;
	if (failingOnly) {
		// The app's home: one line per broken workflow, above the app's own page.
		return (
			<section aria-label="Needs fixing" className="mb-3 space-y-1.5">
				<h2 className="eyebrow text-brick-700">Needs fixing · {act.failing.length}</h2>
				{act.failing.map((wf) => <NeedsFixingRow key={wf.key} wf={wf} showApp={false} span={`in the last ${DAYS} days`} dense />)}
			</section>
		);
	}
	return (
		<div className="mb-5 space-y-2">
			<ActivityView runs={runs} app={app} days={DAYS} compact asOf={asOf} truncated={truncated} skipRunning={failingOnly} />
		</div>
	);
}
