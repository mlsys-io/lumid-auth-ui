// Vast credit words on /code. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { vastCreditLine, type VastBalance } from "./vast-credit";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
const b = (o: Partial<VastBalance>): VastBalance => ({
	available: true, credit_usd: 22.37, burn_usd_per_hour: 0, running: 0, runway_hours: null, total_spend_usd: 2577, ...o,
});
check("burning: rate, instances, runway", () => {
	eq(vastCreditLine(b({ burn_usd_per_hour: 0.19, running: 1, runway_hours: 117.7 })), { text: "$0.19/h on 1 instance — lasts ~5 days", tone: "ok" });
	eq(vastCreditLine(b({ burn_usd_per_hour: 1.5, running: 3, runway_hours: 14.9 })), { text: "$1.50/h on 3 instances — lasts ~15 h", tone: "attention" });
	eq(vastCreditLine(b({ burn_usd_per_hour: 6, running: 8, runway_hours: 3.7 })).tone, "failing");
});
check("idle, low, empty, unavailable", () => {
	eq(vastCreditLine(b({})), { text: "nothing running", tone: "ok" });
	eq(vastCreditLine(b({ credit_usd: 4 })).tone, "attention");
	eq(vastCreditLine(b({ credit_usd: 0 })), { text: "out of credit — Vast stops every instance", tone: "failing" });
	eq(vastCreditLine(b({ available: false, error: "vast key not configured" })).text, "not available — vast key not configured");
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
