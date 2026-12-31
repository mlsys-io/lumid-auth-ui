// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts (npm run test:workflow).
import { APP_CHANGED_EVENT, APP_CHANGED_SCOPES, APP_REREAD_MS, announceAppChanged, appArrivals, appStatuses } from "./app-refresh";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("app refresh: an install that lands is an arrival, the first read never is", () => {
	const first = [{ name: "onboarding", status: "installing" }, { name: "mbb", status: "ready" }];
	eq(appArrivals(null, first), [], "the page's first read: nothing just arrived");
	const prev = appStatuses(first);
	eq(appArrivals(prev, first), [], "still installing");
	eq(appArrivals(prev, [{ name: "onboarding", status: "ready" }, { name: "mbb", status: "ready" }]), ["onboarding"]);
	eq(appArrivals(prev, [{ name: "onboarding", status: "failed" }, { name: "mbb", status: "ready" }]), [], "a failed install is not an arrival");
	eq(appArrivals(prev, [...first, { name: "kol", status: "" }]), ["kol"], "one that appeared ready between two reads");
	eq(appArrivals(appStatuses([{ name: "a" }]), [{ name: "a" }]), [], "no status, unchanged");
});

check("app refresh: announce says it at once, then re-reads every scope at each delay", () => {
	const got: Array<{ type: string; detail: unknown }> = [];
	const delays: number[] = [];
	const w = {
		dispatchEvent: (e: Event) => { got.push({ type: e.type, detail: (e as CustomEvent).detail }); return true; },
		setTimeout: ((fn: () => void, ms?: number) => { delays.push(ms ?? 0); fn(); return 0; }) as unknown as Window["setTimeout"],
	};
	announceAppChanged("onboarding", "forked", w);
	eq(got[0], { type: APP_CHANGED_EVENT, detail: { app: "onboarding", why: "forked" } });
	eq(delays, [...APP_REREAD_MS]);
	eq(got.length, 1 + APP_REREAD_MS.length);
	for (const e of got.slice(1)) eq(e, { type: "studio:data", detail: { scopes: [...APP_CHANGED_SCOPES], tool: "app-forked", app: "onboarding" } });
	eq(APP_REREAD_MS[0], 0, "the first re-read is at once");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
