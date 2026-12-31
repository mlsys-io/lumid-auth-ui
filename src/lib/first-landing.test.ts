// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts (npm run test:workflow).
import { decideLanding, landingDecided, markLandingDecided } from "./first-landing";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("first landing: no apps and no chats goes to the start page", () => {
	eq(decideLanding(0, 0), "wizard");
});
check("first landing: any app or any chat stays in Studio", () => {
	eq(decideLanding(1, 0), "stay");
	eq(decideLanding(0, 3), "stay");
	eq(decideLanding(2, 5), "stay");
});
check("first landing: a failed read never sends anyone away", () => {
	eq(decideLanding(null, 0), null, "apps unknown");
	eq(decideLanding(0, null), null, "chats unknown");
	eq(decideLanding(null, null), null, "both unknown");
	eq(decideLanding(null, 2), "stay", "a chat is enough to stay");
	eq(decideLanding(4, null), "stay", "an app is enough to stay");
});
check("first landing: decided once per user, and storage that throws counts as decided", () => {
	const m = new Map<string, string>();
	const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
	eq(landingDecided("u1", store), false, "fresh");
	markLandingDecided("u1", store);
	eq(landingDecided("u1", store), true, "after mark");
	eq(landingDecided("u2", store), false, "another user");
	eq(landingDecided(undefined, store), true, "no user");
	const broken = { getItem: () => { throw new Error("blocked"); } };
	eq(landingDecided("u1", broken), true, "blocked storage");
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
