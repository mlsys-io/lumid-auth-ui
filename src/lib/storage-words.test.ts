// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { asStorage, appKeepsRows, cleanupLine, cleanupSummary, retentionLine, appsSummary, kindsLine, measuredWords, personalLine, quotaLine, readsRows, type MeStorage } from "./storage-words";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}

const GB = 1024 ** 3, MB = 1024 ** 2;
const NOW = Date.parse("2026-12-10T10:00:00Z");
const view: MeStorage = {
	measured: true, as_of: "2026-12-10T08:00:00Z", partial: false,
	apps: [
		{ app: "kol", bytes: 2 * GB, files: 10, kinds: { runs: { bytes: 1.5 * GB, files: 8 }, data: { bytes: 0.5 * GB, files: 2 } } },
		{ app: "lab", bytes: 500 * MB, files: 4, kinds: { runs: { bytes: 100 * MB, files: 1 }, trash: { bytes: 300 * MB, files: 1 }, state: { bytes: 60 * MB, files: 1 }, app: { bytes: 40 * MB, files: 1 } } },
	],
	memory: { bytes: 50 * MB, files: 3 }, other: { bytes: 0, files: 0 }, total: { bytes: 2.55 * GB, files: 17 },
	quota: { used_bytes: 2.55 * GB, limit_bytes: 20 * GB, fraction: 0.13, level: "ok" },
};

check("measured words", () => {
	eq(measuredWords(undefined, NOW), "not measured yet");
	eq(measuredWords("2026-12-10T09:59:30Z", NOW), "measured just now");
	eq(measuredWords("2026-12-10T09:30:00Z", NOW), "measured 30 min ago");
	eq(measuredWords("2026-12-10T08:00:00Z", NOW), "measured 2 h ago");
	eq(measuredWords("2026-12-07T10:00:00Z", NOW), "measured 3 d ago");
});
check("quota line warns in words, never refuses", () => {
	eq(quotaLine(view.quota), { text: "2.5 GB of 20.0 GB", level: "ok" });
	eq(quotaLine({ ...view.quota, used_bytes: 17 * GB, level: "near" })?.text, "17.0 GB of 20.0 GB — nearly at your storage quota");
	eq(quotaLine({ ...view.quota, used_bytes: 21 * GB, level: "over" })?.level, "over");
	eq(/Nothing is removed/.test(quotaLine({ ...view.quota, level: "over" })?.text ?? ""), true);
	eq(quotaLine(undefined), null);
	eq(quotaLine({ ...view.quota, limit_bytes: 0 }), null);
});
check("apps summary", () => {
	eq(appsSummary(view, NOW), "2.5 GB across 2 apps · measured 2 h ago");
	eq(appsSummary({ ...view, partial: true, apps: [view.apps[0]] }, NOW), "at least 2.5 GB across 1 app · measured 2 h ago");
	eq(/not been measured/.test(appsSummary({ ...view, measured: false }, NOW) ?? ""), true);
	eq(appsSummary(null), null);
});
check("kinds line: largest first, empty left out, the rest counted", () => {
	eq(kindsLine(view.apps[0]), "Runs 1.5 GB · Data 512 MB");
	eq(kindsLine(view.apps[1]), "Trash 300 MB · Runs 100 MB · State 60.0 MB · 1 more");
	eq(kindsLine(undefined), "");
});
check("personal line", () => {
	eq(personalLine(view), "Also yours, not one app's: memory banks 50.0 MB");
	eq(personalLine({ ...view, memory: { bytes: 0, files: 0 } }), null);
	eq(personalLine({ ...view, measured: false }), null);
});
check("this app's data: every kind, fixed order", () => {
	const rows = appKeepsRows(view.apps[1]);
	eq(rows.map((r) => r.kind), ["runs", "data", "state", "app", "trash"]);
	eq(rows[1].size, "nothing");
	eq(rows[4].size, "300 MB · 1 file");
	eq(appKeepsRows(undefined).every((r) => r.empty), true);
});
check("what it reads: tables, dataset repos, folders", () => {
	const rows = readsRows({ data: [
		{ id: "tweets", source: "table:news.kol_tweets" },
		{ id: "tape", source: "repo:mlsys-io/tape", version: "v1" },
		{ id: "seed", source: "path:data/seed" },
		"plain_id",
	] });
	eq(rows.map((r) => [r.kind, r.name]), [["table", "news.kol_tweets"], ["dataset", "mlsys-io/tape @ v1"], ["folder", "data/seed"], ["dataset", "plain_id"]]);
	eq(rows[1].href, "https://xp.io/mlsys-io/tape");
	eq(readsRows({ datasets: [{ id: "x", repo: "o/x" }, { id: "t", table: "a.b" }] }).map((r) => r.kind), ["dataset", "table"]);
	eq(readsRows(null), []);
});

check("an older identity's answer is not read as per-app sizes", () => {
	eq(asStorage({ used_bytes: 0, used_mb: 0, cap_mb: 2048, apps: 3 }), null);
	eq(asStorage(null), null);
	eq(asStorage(view)?.apps.length, 2);
	eq(asStorage({ ...view, memory: undefined })?.memory, { bytes: 0, files: 0 });
});

check("retention and the dry run, in words", () => {
	const r = { keep_runs_days: 90, keep_trash_days: null, runs_source: "default", trash_source: "app", runs_n: 2, runs_bytes: 200 * MB, trash_n: 1, trash_bytes: 60 * MB, kept_runs: 1 };
	eq(retentionLine(r), "Keeps runs for 90 days (Lumid's default) · trash forever (set by the app)");
	eq(retentionLine({ ...r, keep_runs_days: 84, runs_source: "install" })?.startsWith("Keeps runs for 12 weeks (set for your install)"), true);
	eq(cleanupLine(r), "A cleanup would remove 2 runs (200 MB) and 1 trash entry (60.0 MB). Cleanup is off: nothing has been removed. Kept runs (1) and each workflow's newest run always stay.");
	eq(cleanupLine({ ...r, runs_n: 0, trash_n: 0, kept_runs: 0 }), "Nothing is old enough to clean up. Kept runs and each workflow's newest run always stay.");
	eq(retentionLine(undefined), null);
	eq(cleanupSummary({ runs_n: 212, runs_bytes: GB, trash_n: 3, trash_bytes: 0.3 * GB, removal: "off" }), "If cleanup were on, it would free 1.3 GB (212 old runs · 3 trash entries). It is off; nothing has been removed.");
	eq(cleanupSummary({ runs_n: 0, runs_bytes: 0, trash_n: 0, trash_bytes: 0, removal: "off" }), null);
	eq(cleanupSummary(undefined), null);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
