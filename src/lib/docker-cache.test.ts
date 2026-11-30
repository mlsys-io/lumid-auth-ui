// NUS Docker cache words. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { cacheLine, cacheRules, createHint, clearBlock, type DockerCacheInfo } from "./docker-cache";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
const GB = 1024 ** 3;
const info = (o: Partial<DockerCacheInfo>): DockerCacheInfo => ({ enabled: true, cap_gb: 300, idle_days: 30,
	machines: ["as-5126gs-tnrt2", "luyao-h0"], caches: [], ...o });

check("size per machine, readable names, full and nearly full", () => {
	eq(cacheLine({ machine: "luyao-h0", used_bytes: 81 * GB, limit_bytes: 300 * GB }), "h0: 81.0 GB of 300 GB");
	eq(cacheLine({ machine: "as-5126gs-tnrt2", used_bytes: 280 * GB, limit_bytes: 300 * GB }), "s0: 280 GB of 300 GB — nearly full");
	eq(cacheLine({ machine: "as-5126gs-tnrt2", used_bytes: 300 * GB, limit_bytes: 300 * GB }).includes("full: pulls and builds fail"), true);
});
check("rules from the site's numbers", () => {
	eq(cacheRules(info({})).includes("on s0 and h0 — up to 300 GB per machine"), true);
	eq(cacheRules(info({ idle_days: 14 })).includes("nobody used for 14 days"), true);
	eq(cacheRules(null).includes("300 GB"), true);
});
check("create hint: off, in use, warm, empty", () => {
	eq(createHint({ enabled: false, caches: [] }), null);
	eq(createHint(info({ in_use_by: "build" })), "Your Docker cache is in use by 'build', so this box would start with an empty image store.");
	eq(createHint(info({ caches: [{ machine: "luyao-h0", used_bytes: GB, limit_bytes: 300 * GB }] })), "Starts with your Docker cache (h0 has one).");
	eq(createHint(info({})), "Starts empty and keeps what you pull and build for the next Docker box.");
});
check("clear: blocked while in use or already clearing", () => {
	eq(clearBlock(info({ in_use_by: "b" }), "luyao-h0"), "in use by 'b' — delete that box first");
	eq(clearBlock(info({ clearing: ["luyao-h0"] }), "luyao-h0"), "being cleared");
	eq(clearBlock(info({ clearing: ["luyao-h0"] }), "as-5126gs-tnrt2"), null);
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
