// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { beforeInstall, earlierRunsWords, installedMs, rowSinceInstall, runMs, seriesSinceInstall, splitByInstall } from "./this-install";
import type { MeWorkflowRow } from "@/api/me";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(v: unknown, what: string) { if (!v) throw new Error(what); }

// The re-take of 2026-12-21: installed again at 10:30:00 UTC; yesterday's copy ran at 12:00 the day before.
const INSTALLED = "2026-12-21T10:30:00Z";
const AT = Date.parse(INSTALLED);

check("this install: installed_at and run times read", () => {
	eq(installedMs(INSTALLED), AT);
	eq(installedMs(AT / 1000), AT, "seconds");
	eq(installedMs(AT), AT, "ms");
	eq(installedMs(""), null);
	eq(installedMs(undefined), null);
	eq(installedMs("not a time"), null);
	eq(runMs("20261221T103000Z"), AT);
	eq(runMs("20261221T103000Z-2"), AT, "a cycle id with a suffix");
	eq(runMs("2026-12-21T10:30:00Z"), AT);
	eq(runMs("inflight-abc"), null, "an in-flight row's id");
	eq(runMs(null), null);
});

check("this install: a run before the install belongs to the earlier one; unknown is never before", () => {
	ok(beforeInstall("20261220T120000Z", AT), "yesterday's run");
	ok(!beforeInstall("20261221T103000Z", AT), "a run in the same second is this install's");
	ok(!beforeInstall("20261221T110000Z", AT), "a later run");
	ok(!beforeInstall("20261220T120000Z", null), "no installed_at: nothing is earlier");
	ok(!beforeInstall("inflight-x", AT), "an unreadable time is never earlier");
});

check("this install: runs split; a running, in-flight or queued run is always current", () => {
	const runs = [
		{ ts: "20261221T110000Z" },
		{ ts: "20261220T120000Z" },
		{ ts: "20261220T090000Z", running: true },
		{ ts: "20261219T090000Z", queued: true },
	];
	const s = splitByInstall(runs, AT);
	eq(s.current.map((r) => r.ts), ["20261221T110000Z", "20261220T090000Z", "20261219T090000Z"]);
	eq(s.earlier.map((r) => r.ts), ["20261220T120000Z"]);
	eq(splitByInstall(runs, null), { current: runs, earlier: [] }, "no installed_at: as before");
});

check("this install: a workflow row loses the earlier install's last run and dots", () => {
	const before = Date.parse("2026-12-20T12:00:00Z") / 1000;
	const row = {
		name: "my_case", trigger: "manual", enabled: true, tenant: true,
		last_run_ts: before, last_run_ok: true, run_spark: "oo",
		runs_recent: [{ ts: "20261220T110000Z" }, { ts: "20261220T120000Z" }],
	} as unknown as MeWorkflowRow;
	const r = rowSinceInstall(row, AT);
	eq([r.last_run_ts, r.last_run_ok, r.run_spark, r.runs_recent], [undefined, undefined, undefined, undefined], "nothing of yesterday's copy");
	const mixed = { ...row, last_run_ts: Date.parse("2026-12-21T11:00:00Z") / 1000, run_spark: "oxo",
		runs_recent: [{ ts: "20261220T110000Z" }, { ts: "20261220T120000Z" }, { ts: "20261221T110000Z" }] } as unknown as MeWorkflowRow;
	const m = rowSinceInstall(mixed, AT);
	eq(m.run_spark, "o", "only this install's dot");
	eq(m.runs_recent?.map((x) => x.ts), ["20261221T110000Z"]);
	eq(m.last_run_ts, mixed.last_run_ts, "its own last run stays");
	ok(rowSinceInstall(mixed, null) === mixed, "no installed_at: the same row");
	ok(rowSinceInstall({ ...row, running: true } as MeWorkflowRow, AT).last_run_ts === before, "a running row is left alone");
});

check("this install: an experiment's curve keeps only this install's points", () => {
	const series = [{ variant_id: "a", points: [{ ts: "20261220T120000Z" }, { ts: "20261221T110000Z" }] }, { variant_id: "b", points: [{ ts: "20261220T120000Z" }] }];
	const s = seriesSinceInstall(series, AT);
	eq(s.map((x) => x.points.length), [1, 0]);
	eq(seriesSinceInstall(series, null).map((x) => x.points.length), [2, 1]);
	eq(seriesSinceInstall(null, AT), []);
	eq(earlierRunsWords(1), "1 run from before you installed it again");
	eq(earlierRunsWords(6), "6 runs from before you installed it again");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ this-install: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
