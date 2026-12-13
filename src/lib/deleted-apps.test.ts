// deleted-apps.test.ts — after a delete, /studio/apps never opens the app just deleted.
import { forgetApp, pickApp, wasDeleted } from "./deleted-apps";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

check("the app asked for, else the last opened while installed, else the first", () => {
	eq(pickApp("kol", "lab", ["lab", "kol"]), "kol");
	eq(pickApp(undefined, "lab", ["kol", "lab"]), "lab");
	eq(pickApp(undefined, "gone", ["kol", "lab"]), "kol", "a stored app no longer installed");
	eq(pickApp(undefined, "lab", []), "lab", "the list not known yet: the stored one stands");
	eq(pickApp(undefined, "", []), "");
});

check("an app deleted in this tab is never opened again", () => {
	forgetApp("test-del-x");
	eq(wasDeleted("test-del-x"), true);
	eq(pickApp(undefined, "test-del-x", ["test-del-x", "kol"]), "kol", "still listed while its uninstall runs");
	eq(pickApp(undefined, "test-del-x", []), "", "list unknown: nothing, not the deleted app");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) { try { c.run(); } catch (e) { failed++; console.error(`✗ deleted-apps: ${c.name}\n  ${(e as Error).message}`); } }
	return failed;
}
