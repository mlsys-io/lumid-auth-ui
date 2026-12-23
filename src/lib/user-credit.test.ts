// Prepaid credit on /code. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { creditByEmail, creditRows, creditTone, fmtUsd, parseAmount, type UserCredit } from "./user-credit";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
const c = (email: string, available_usd: number): UserCredit => ({ account_id: `acct_${email}`, email, status: "active", available_usd, held_usd: 0 });

check("credit: least first, search by email, lookup ignores case", () => {
	const rows = [c("b@x.io", 50), c("A@x.io", 0), c("c@y.io", 50)];
	eq(creditRows(rows, "").map((r) => r.email), ["A@x.io", "b@x.io", "c@y.io"]);
	eq(creditRows(rows, " X.io ").map((r) => r.email), ["A@x.io", "b@x.io"]);
	eq(creditByEmail(rows).get("a@x.io")?.available_usd, 0);
	eq(creditByEmail(null).size, 0);
});
check("credit: money and tone", () => {
	eq([fmtUsd(0), fmtUsd(-0.001), fmtUsd(1234.5), fmtUsd(-2)], ["$0.00", "$0.00", "$1,234.50", "-$2.00"]);
	eq([creditTone(0.05), creditTone(4.99), creditTone(5)], ["out", "low", "ok"]);
});
check("credit: the typed amount", () => {
	eq([parseAmount("25"), parseAmount(" $12.50 "), parseAmount("1,000")], [{ usd: 25 }, { usd: 12.5 }, { usd: 1000 }]);
	for (const bad of ["", "0", "-5", "1e3", "12.345", "abc", "1000.01", "1,00"]) eq("error" in parseAmount(bad), true, bad);
});

export function run(): number {
	let failed = 0;
	for (const k of checks) {
		try { k.run(); } catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${k.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
