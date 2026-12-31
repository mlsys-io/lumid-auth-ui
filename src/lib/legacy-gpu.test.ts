// GB10 / AMD 395 rental through sbx: routing, price words, create body, errors. Run by scripts/test-workflow.mjs via
// src/workflow/workflow.test.ts.
import {
	createBodyFor, errorWords, isLegacyGpuTarget, isSbxBox, legacyGpuRate, legacyPriceWords, sbxIdFor, sshCommandOf,
} from "./legacy-gpu";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}

check("only GB10 at office and anything at amd route to sbx", () => {
	eq(isLegacyGpuTarget("office", "NVIDIA GB10"), true);
	eq(isLegacyGpuTarget("office", "gb10"), true);
	eq(isLegacyGpuTarget("amd", "AMD Radeon 8060S"), true);
	eq(isLegacyGpuTarget("amd", ""), true);
	eq(isLegacyGpuTarget("office", "NVIDIA RTX 6000 Ada"), false);
	eq(isLegacyGpuTarget("office", ""), false);
	eq(isLegacyGpuTarget("home", "NVIDIA GB10"), false);
	eq(isLegacyGpuTarget("nus", null), false);
});

check("rates: GB10 $0.60, AMD 395 $0.50 per hour", () => {
	eq(legacyGpuRate("office", "NVIDIA GB10")?.perHour, 0.6);
	eq(legacyGpuRate("amd", undefined)?.perHour, 0.5);
	eq(legacyGpuRate("home", "NVIDIA GB10"), null);
});

check("price words say the rate, the cap and the terms", () => {
	const w = legacyPriceWords(legacyGpuRate("office", "GB10")!, 8);
	eq(w.includes("$0.60 per hour for the whole machine, billed per second"), true);
	eq(w.includes("8 h at most $4.80"), true);
	eq(w.includes("no refunds"), true);
	eq(w.includes("balance is checked first"), true);
	eq(legacyPriceWords(legacyGpuRate("amd", "")!, 99).includes("24 h at most $12.00"), true);
});

check("create body: one whole GPU, seconds, name in metadata, 24 h max", () => {
	eq(createBodyFor({ site: "office", product: "NVIDIA GB10", name: " dev ", ttlHours: 8 }),
		{ gpu: { count: 1, product: "GB10" }, timeout: 28800, metadata: { name: "dev" } });
	eq(createBodyFor({ site: "amd", product: "", name: "x", ttlHours: 48, idempotencyKey: "k1" }),
		{ gpu: { count: 1, product: "AMD Radeon 8060S" }, timeout: 86400, metadata: { name: "x" }, idempotency_key: "k1" });
	eq(createBodyFor({ site: "office", product: "RTX 5090", name: "x", ttlHours: 2 }), null);
});

check("ssh command comes from the answer; sbx- boxes match by id, ssh name or box name, never guessed", () => {
	eq(sshCommandOf({ id: "a", ssh: { command: " ssh -p 1 u@h " } }), "ssh -p 1 u@h");
	eq(sshCommandOf({ id: "a" }), null);
	eq(isSbxBox("sbx-0123456789abcdef"), true);
	eq(isSbxBox("sbx-ab12"), false, "a person's own sbx-ish name is not an sbx box");
	eq(isSbxBox("dev"), false);
	const list = [{ id: "sbx_1", ssh: { name: "sbx-aa" } }, { id: "sbx_2", metadata: { name: "sbx-bb" } }];
	eq(sbxIdFor("sbx-aa", list), "sbx_1");
	eq(sbxIdFor("sbx-bb", list), "sbx_2");
	eq(sbxIdFor("sbx_2", list), "sbx_2");
	eq(sbxIdFor("sbx-zz", list), null);
});

check("refusals are plain words, never a raw code", () => {
	eq(errorWords(403, { code: "not_allowed" }), "This account is not allowed to rent this machine.");
	eq(errorWords(402, { code: "insufficient_balance" }).startsWith("Your balance is too low"), true);
	eq(errorWords(400, { code: "over_budget", message: "over_budget" }).startsWith("Your balance is too low"), true);
	eq(errorWords(409, { code: "no_capacity" }).startsWith("No machine of this kind is free"), true);
	eq(errorWords(503, {}).startsWith("No machine of this kind is free"), true);
	eq(errorWords(500, { code: "internal_error", message: "internal_error" }), "Could not create the sandbox (HTTP 500).");
	eq(errorWords(400, { message: "Timeout must be at most 24 hours." }), "Timeout must be at most 24 hours.");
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
