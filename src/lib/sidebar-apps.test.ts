// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { moreAppsWords, openAppOf, splitSidebarApps } from "./sidebar-apps";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
const apps = (...ids: string[]) => ids.map((app) => ({ app }));
const ids = (xs: { app: string }[]) => xs.map((x) => x.app);

check("sidebar apps: four or fewer have no menu", () => {
	eq(splitSidebarApps(apps("a", "b", "c", "d"), null), { shown: apps("a", "b", "c", "d"), more: [] });
	eq(splitSidebarApps(apps("a"), "a").more, []);
});
check("sidebar apps: the rest go in the menu, in order", () => {
	const s = splitSidebarApps(apps("a", "b", "c", "d", "e", "f"), "b");
	eq(ids(s.shown), ["a", "b", "c", "d"]);
	eq(ids(s.more), ["e", "f"]);
	eq(ids(splitSidebarApps(apps("a", "b", "c", "d", "e"), null).more), ["e"]);
});
check("sidebar apps: the open app always has a row", () => {
	const s = splitSidebarApps(apps("a", "b", "c", "d", "e", "f", "g"), "f");
	eq(ids(s.shown), ["a", "b", "c", "f"]);
	eq(ids(s.more), ["d", "e", "g"]);
});
check("sidebar apps: words and the open app", () => {
	eq(moreAppsWords(1), "1 more app");
	eq(moreAppsWords(3), "3 more apps");
	eq(openAppOf("/studio/apps/my-serving-lab"), "my-serving-lab");
	eq(openAppOf("/studio/apps/my-serving-lab/workflows/gpu_check"), "my-serving-lab");
	eq(openAppOf("/studio/apps/new"), null);
	eq(openAppOf("/studio/marketplace"), null);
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
