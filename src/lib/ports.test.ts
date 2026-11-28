// "Public ports" words on the Sandboxes page. Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { inUseLine, poolLine, portsButtonLabel, portsNextStep } from "./ports";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
check("each site's pool in words", () => {
	eq(poolLine("home", { enabled: true, pool_size: 16, free: 10 }), "home: 10 of 16 free");
	eq(poolLine("office", { enabled: true, pool_size: 16, free: 0 }), "office: full (16 in use)");
	eq(poolLine("nus", { enabled: false }), "nus: not available");
});
check("toolbar button label", () => {
	eq(portsButtonLabel("home", { enabled: true, pool_size: 16, free: 3 }), "Public ports · 3 free");
	eq(portsButtonLabel("home", { enabled: true, pool_size: 16, free: 0 }), "Public ports · full");
	eq(portsButtonLabel("nus", { enabled: false }), "Public ports");
});
check("one next step", () => {
	eq(portsNextStep(0).includes("Start one"), true);
	eq(portsNextStep(2).startsWith("Pick a running sandbox"), true);
});

check("a taken port in words: yours, admin view, someone else's", () => {
	eq(inUseLine({ node_port: 31501, connect: "lum.id:31501", mine: true, sandbox: "dev", container_port: 8888, label: "jupyter" }),
		"lum.id:31501 → your dev:8888 (jupyter)");
	eq(inUseLine({ node_port: 31502, connect: "lum.id:31502", mine: false, user: "bob", sandbox: "web", container_port: 8000 }),
		"lum.id:31502 → bob/web:8000");
	eq(inUseLine({ node_port: 31503, connect: "lum.id:31503", mine: false }), "lum.id:31503 — taken by another sandbox");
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
