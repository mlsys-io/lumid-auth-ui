// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import {
	installFields, installHint, installOverrides, offerCardWords, offerIdTitle, offersLine, publishServicesWords,
	updateAvailableWords, useQuotaWords, useTitle, usesLine, type MarketUse,
} from "./marketplace-services";
import type { ServiceSummary } from "./service-line";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const BACKTEST: ServiceSummary = {
	id: "quant-research.backtest", tier: "app", title: "Backtest", owner_app: "quant-research", capacity: 2, busy: 0, waiting: 0,
	limits: { per_user_running: 1, per_user_daily: 50, per_user_line: 10 },
	you: { running: 0, waiting: 0, running_quota: 1, today: 3, daily_quota: 50 },
};
const USE: MarketUse = {
	alias: "backtest", use: "quant-research.backtest", service_id: "quant-research.backtest", title: "Backtest", offered_by_app: "quant-research",
	setup: { window: "30d" }, default_setup: { fill_model: "AtLimitOrMid", window: "the market's own recorded tape" },
	inputs: { fill_model: "How a limit order fills" },
};

check("what an app offers, in one line", () => {
	eq(offerCardWords(BACKTEST), "Backtest · 2 at a time · 50 a day per person");
	eq(offerCardWords({ ...BACKTEST, limits: { per_user_running: 2, per_user_daily: 0, per_user_line: 10 } }), "Backtest · 2 at a time · 2 per person at once");
	eq(offerCardWords({ ...BACKTEST, capacity: undefined, limits: undefined }), "Backtest");
	eq(offersLine([BACKTEST]), "Offers: Backtest · 2 at a time · 50 a day per person");
	eq(offersLine([BACKTEST, { ...BACKTEST, title: "Forward test", capacity: 1 }]), "Offers: Backtest · 2 at a time · 50 a day per person; Forward test · 1 at a time · 50 a day per person");
	eq(offersLine([]), null);
	eq(offersLine(undefined), null);
});

check("what an app uses, named as identity knows it", () => {
	eq(useTitle(USE), "Backtest, from Quant Research");
	eq(useTitle({ alias: "sim", use: "simulate" }), "simulate", "unknown → as written");
	eq(useTitle({ alias: "f", use: "fleet", title: "Fleet" }), "Fleet");
	eq(usesLine([USE]), "Uses: Backtest, from Quant Research");
	eq(usesLine([]), null);
});

check("install fields: the app's setting filled, the defaults as hints", () => {
	eq(installFields(USE).map((f) => [f.name, f.text]), [["window", "30d"], ["fill_model", ""]]);
	eq(installHint(USE, "fill_model"), "How a limit order fills · The service's default: AtLimitOrMid");
	eq(installHint(USE, "window"), "The service's default: the market's own recorded tape");
	eq(installHint({ alias: "x", use: "x" }, "y"), undefined);
});

check("install sends only what the person changed", () => {
	const initial = { backtest: installFields(USE) };
	eq(installOverrides(initial, initial), {}, "nothing changed");
	const changed = { backtest: installFields(USE).map((f) => (f.name === "fill_model" ? { ...f, text: "AtMid" } : f)) };
	eq(installOverrides(initial, changed), { services: { backtest: { setup: { fill_model: "AtMid" } } } });
	const cleared = { backtest: installFields(USE).map((f) => (f.name === "window" ? { ...f, text: "" } : f)) };
	eq(installOverrides(initial, cleared), {}, "a cleared app setting is not sent");
	const typed = { backtest: installFields(USE).map((f) => (f.name === "window" ? { ...f, text: "7" } : f)) };
	eq(installOverrides(initial, typed), { services: { backtest: { setup: { window: 7 } } } }, "numbers stay numbers");
	const bad = { backtest: installFields(USE).map((f) => (f.name === "fill_model" ? { ...f, text: "{oops" } : f)) };
	eq(installOverrides(initial, bad).problem, "backtest: Fill model: that isn't valid JSON");
});

check("your quota on a used service", () => {
	eq(useQuotaWords(USE, [BACKTEST]), "You: nothing running (up to 1 at a time) · 3 of 50 today");
	eq(useQuotaWords({ alias: "s", use: "simulate" }, [BACKTEST]), null);
	eq(useQuotaWords(USE, null), null);
});

check("update available, only with something newer", () => {
	eq(updateAvailableWords({ from: "0.10.6", to: "0.10.8" }), "Update available · v0.10.6 → v0.10.8");
	eq(updateAvailableWords({ from: "v0.10.6", to: "v0.10.8" }), "Update available · v0.10.6 → v0.10.8");
	eq(updateAvailableWords({ to: "1.2.0" }), "Update available · v1.2.0");
	eq(updateAvailableWords(undefined), null);
	eq(updateAvailableWords({ from: "1" }), null);
});

check("what a publish registered and left out", () => {
	eq(offerIdTitle("quant-research.backtest"), "Backtest");
	eq(offerIdTitle("abc123/trace-lab.prompt_stats"), "Prompt stats");
	eq(offerIdTitle("my-serving-lab.gpu_bench"), "GPU bench");
	eq(publishServicesWords({ data: { offers: { registered: ["quant-research.backtest"], kept: [], notes: [] } } }), ["Offers registered: Backtest"]);
	eq(publishServicesWords({ data: { offers: { registered: [], kept: ["mlsys-research.simulate"] } } }),
		["Kept the live limits of Simulate (changed by the owner or the operator since)"]);
	eq(publishServicesWords({ data: { left_out: [{ path: "data/big.parquet", why: "over 5 MB" }, { path: ".env" }], notes: ["2 files left out"] } }),
		["Not published: data/big.parquet (over 5 MB), .env", "2 files left out"]);
	eq(publishServicesWords({ left_out: [{ path: "x.bin", why: "binary" }] }), ["Not published: x.bin (binary)"], "at the top level too");
	eq(publishServicesWords({ data: { offers: { registered: [], kept: [], notes: [] }, left_out: [], notes: [] } }), [], "both empty → nothing");
	eq(publishServicesWords(null), []);
	eq(publishServicesWords("ok"), []);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ marketplace-services: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
