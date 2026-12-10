// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import {
	catalogRowFor, chooserBusyWords, executorWords, groupByOffer, offerRow, offerStatusWords, servicesOffered, servicesUsed,
	setupFields, setupFromFields, setupWords, supplyWords, useWords, type CatalogRow,
} from "./app-services";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(cond: boolean, what: string) { if (!cond) throw new Error(what); }

const ROWS: CatalogRow[] = [
	{ id: "quant-research.backtest", tier: "app", title: "Backtest", owner_app: "quant-research", executor: "lqt-backtest",
		capacity: 2, busy: 2, waiting: 3, eta_s: 360, typical_s: 120, limits: { per_user_running: 1, per_user_daily: 20, per_user_line: 10 }, can_manage: true },
	{ id: "mlsys-research.simulator", tier: "app", title: "Simulator", owner_app: "mlsys-research", executor: "mlsys-simulator",
		capacity: 4, busy: 0, waiting: 0, aliases: ["mlsys-simulator", "mlsys-research.simulate"] },
	{ id: "fleet", tier: "platform", title: "Fleet" },
];

// quant-research-kol's spec, Phase 2 shape.
const KOL = {
	services: {
		backtest: { use: "quant-research.backtest", setup: { strategy: { fill_model: "conservative" }, symbol: "BTCUSD" } },
		sim: "mlsys-research.simulate",
		"Bad Alias": { use: "x.y" },
		nouse: { setup: {} },
	},
};
const QR = {
	modules: [
		{ id: "backtest", title: "Backtest", executor: "lqt-backtest", supply: { capacity: 2, per_user: { running: 1, daily: 20 } } },
		{ id: "trace", image: "ghcr.io/x@sha256:" + "a".repeat(64), run: "python t.py" },
		{ id: "forward", supply: { capacity: 1 } },
		"junk",
	],
};

check("services used: in order, malformed ones left out", () => {
	const u = servicesUsed(KOL);
	eq(u.map((x) => x.alias), ["backtest", "sim"]);
	eq(u[0].setup, { strategy: { fill_model: "conservative" }, symbol: "BTCUSD" });
	eq(u[1].setup, {}, "a bare string use has no setup");
	eq(servicesUsed(null), []);
	eq(servicesUsed({ services: ["x"] }), []);
});

check("services offered: executor or supply only", () => {
	const o = servicesOffered(QR);
	eq(o.map((x) => x.id), ["backtest", "forward"]);
	eq(o[0].executor, "lqt-backtest");
	eq(o[1].title, "Forward", "a title from the id");
});

check("catalog rows by id, owner prefix and alias", () => {
	eq(catalogRowFor("quant-research.backtest", ROWS)?.title, "Backtest");
	eq(catalogRowFor("a3f48236/quant-research.backtest", ROWS)?.title, "Backtest");
	eq(catalogRowFor("mlsys-research.simulate", ROWS)?.title, "Simulator", "alias");
	eq(catalogRowFor("own/mlsys-research.simulate", ROWS)?.title, "Simulator", "owner/alias");
	eq(catalogRowFor("fleet", ROWS), null, "platform rows have no line to join");
	eq(catalogRowFor("x-quant-research.backtest", ROWS), null);
	eq(catalogRowFor("quant-research.backtest", null), null);
	eq(offerRow("quant-research", servicesOffered(QR)[0], ROWS)?.id, "quant-research.backtest");
	eq(offerRow("quant-research", servicesOffered(QR)[1], ROWS), null, "not registered yet");
	eq(offerRow("other-app", { id: "backtest", title: "B" }, [{ ...ROWS[0], id: "other-app.backtest", owner_app: "other-app" }])?.id, "other-app.backtest");
	eq(offerRow("other-app", { id: "backtest", title: "B" }, [{ ...ROWS[0], id: "other-app.backtest" }]), null, "another app's row is not ours");
});

check("a use in words", () => {
	const [bt, sim] = servicesUsed(KOL);
	eq(useWords(bt, catalogRowFor(bt.use, ROWS)), "backtest — Backtest, from Quant Research");
	eq(useWords(sim, catalogRowFor(sim.use, ROWS)), "sim — Simulator, from MLSys Research");
	eq(useWords(bt, null), "backtest — quant-research.backtest");
	eq(setupWords(bt.setup), "Fill model conservative · Symbol BTCUSD");
	eq(setupWords({}), "Uses the service's own setup");
});

check("an offer in words: live when registered, declared before", () => {
	const [bt, fwd] = servicesOffered(QR);
	const live = offerStatusWords(bt, offerRow("quant-research", bt, ROWS));
	eq(live.status, "2 of 2 busy · 3 waiting · a new one waits about 6 min");
	eq(live.limits, "1 at a time per person · 20 a day · up to 10 waiting");
	const before = offerStatusWords(fwd, null);
	ok(/registered when you publish/.test(before.status), before.status);
	eq(before.limits, "Declared: 1 at a time");
	eq(supplyWords(bt.supply), "2 at a time · 1 per person · 20 a day");
	eq(supplyWords(undefined), null);
	eq(executorWords("lqt-backtest"), "Runs on LQT's backtest workers, replaying recorded market history");
	eq(executorWords("pooled-llm"), "Runs on pooled-llm");
	eq(executorWords(undefined), null);
});

check("chooser: grouped by the offering app, busy from the catalog", () => {
	const svc = [{ by: "MLSys Research", n: 1 }, { by: "this app", n: 2 }, { by: "Lab Tools", n: 3 }, { by: "MLSys Research", n: 4 }];
	const g = groupByOffer(svc, "KOL");
	eq(g.map((x) => x.title), ["In KOL", "From Lab Tools", "From MLSys Research"]);
	eq(g[2].list.map((x) => x.n), [1, 4]);
	eq(chooserBusyWords("own/mlsys-research.simulate", ROWS), "Free · 4 at a time");
	eq(chooserBusyWords("quant-research.backtest", ROWS), "2 of 2 busy · 3 waiting · a new one waits about 6 min · a run takes about 2 min");
	eq(chooserBusyWords("nobody.knows", ROWS), null, "a missing source says nothing");
});

check("setup fields round-trip, typed", () => {
	const f = setupFields({ strategy: { fill_model: "conservative" }, symbol: "BTCUSD", seed: 42 }, { queue_timeout_s: 900, symbol: "ETHUSD" });
	eq(f.map((x) => x.name), ["strategy", "symbol", "seed", "queue_timeout_s"]);
	eq(f[3].label, "Queue timeout seconds");
	eq(f[3].text, "", "a default is shown as a hint, not as the value");
	ok(f[0].json && !f[1].json, "objects edit as JSON");
	eq(setupFromFields(f).setup, { strategy: { fill_model: "conservative" }, symbol: "BTCUSD", seed: 42 });
	eq(setupFromFields([{ name: "ok", label: "Ok", text: "true", json: false }, { name: "n", label: "N", text: "-1.5", json: false }]).setup, { ok: true, n: -1.5 });
	ok(/valid JSON/.test(setupFromFields([{ name: "s", label: "Strategy", text: "{bad", json: true }]).problem ?? ""), "bad JSON said");
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ app-services: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
