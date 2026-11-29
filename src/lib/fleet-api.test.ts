// Research Fleet API reference. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { FLEET_API, agentGuide, curlFor, fleetBase } from "./fleet-api";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
check("home sandboxes are /sbx/api, other sites /sbx/<site>/api", () => {
	eq(fleetBase("sandboxes", "home"), "https://lum.id/sbx/api");
	eq(fleetBase("sandboxes", "office"), "https://lum.id/sbx/office/api");
	eq(fleetBase("fleet", "nus"), "https://lum.id/fm/nus/api/v1");
});
check("curl lines carry a token VARIABLE, the method and the body", () => {
	const sb = FLEET_API.find((g) => g.id === "sandboxes")!;
	const del = sb.endpoints.find((e) => e.method === "DELETE")!;
	eq(curlFor(sb, del, "office"), 'curl -s -X DELETE -H "Authorization: Bearer $LUMID_TOKEN" "https://lum.id/sbx/office/api/sandboxes/{name}"');
	const create = sb.endpoints.find((e) => e.method === "POST" && e.path === "/sandboxes")!;
	eq(curlFor(sb, create, "home").includes(`-H "Content-Type: application/json" -d '{"name":"dev"`), true);
	const id = FLEET_API.find((g) => g.id === "identity")!;
	eq(curlFor(id, id.endpoints[0], "nus"), 'curl -s -H "Authorization: Bearer $LUMID_TOKEN" "https://lum.id/api/v1/user/username"');
});
check("every write names the token scope it needs (or is identity's own)", () => {
	for (const g of FLEET_API) for (const e of g.endpoints)
		if (e.method !== "GET" && g.id !== "identity" && e.path !== "/keys/sync") eq(!!e.scope, true, `${e.method} ${e.path}`);
});

check("agent brief: per-site base, gateway, storage rules, never a real token", () => {
	const g = agentGuide("office");
	eq(g.includes("https://lum.id/sbx/office/api") && g.includes("ssh -p 31226 gw@lum.id"), true);
	eq(g.includes("/mnt/datasets") && g.includes("shared/") && g.includes("500 GiB"), true);
	eq(/lm_pat_live_[A-Za-z0-9]/.test(g), false);
	eq(agentGuide("nus").includes("/models") && agentGuide("nus").includes("31222"), true);
	eq(agentGuide("home").includes("https://lum.id/sbx/api/sandboxes"), true);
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
