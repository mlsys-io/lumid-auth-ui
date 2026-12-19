// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { parseRoster } from "../api/sbxRoster";
import { ROSTER_FIXTURE, ROSTER_FIXTURE_RAW } from "./sbx-roster.fixtures";
import { cardChips, cardsText, groupBySite, serverView, stateWord, totalLine, unavailableNote } from "./sbx-roster-view";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const node = (host: string) => {
	const n = ROSTER_FIXTURE.find((x) => x.hostname === host);
	if (!n) throw new Error(`no fixture node ${host}`);
	return n;
};

check("parse: wire names map once, junk is refused", () => {
	eq(ROSTER_FIXTURE.length, 7);
	eq(node("mini4").gpu?.cards[1], { index: 1, memoryMib: 24576, inUse: false, shared: false, healthy: true });
	eq(parseRoster({ v: 2, nodes: [] }), null, "wrong version");
	eq(parseRoster(null), null, "null");
	eq(parseRoster({ v: 1, nodes: [{ hostname: "" }, { hostname: "a", site: "Home" }] })?.nodes.map((n) => [n.hostname, n.site, n.gpu]), [["a", "home", null]], "empty hostname dropped, site lower-cased");
	eq(parseRoster(ROSTER_FIXTURE_RAW)?.nodes.length, 7);
});

check("sites: Home, Office, NUS, Cloud in that order, hostnames sorted", () => {
	const g = groupBySite(ROSTER_FIXTURE);
	eq(g.map((x) => x.label), ["Home", "Office", "NUS", "Cloud"]);
	eq(g[0].servers.map((s) => s.hostname), ["mini2", "mini4"]);
	const odd = groupBySite([{ ...node("c1"), site: "zeta" }, { ...node("c1"), site: "cloud", hostname: "b" }, { ...node("c1"), site: "alpha", hostname: "a" }]);
	eq(odd.map((x) => x.site), ["cloud", "alpha", "zeta"], "unknown sites follow, by name");
});

check("site summary: slots and cards free count only servers taking work", () => {
	const g = groupBySite(ROSTER_FIXTURE);
	eq(g[0].summary, "2 servers · 4 of 9 slots free · 1 of 2 GPU cards free");
	eq(g[1].summary, "2 servers · 6 of 19 slots free · 2 of 4 GPU cards free", "cordoned luyao2 offers none");
	eq(g[2].summary, "2 servers · 5 of 10 slots free · 0 of 1 GPU card free", "lost s0 offers none, unhealthy card not counted");
	eq(g[3].summary, "1 server · 0 of 6 slots free");
});

check("total line", () => {
	eq(totalLine(ROSTER_FIXTURE), "7 servers at 4 sites · 15 of 44 slots free · 3 of 7 GPU cards free · 19 sandboxes running");
	eq(totalLine([node("c1")]), "1 server at 1 site · 5 of 7 slots free · 2 sandboxes running");
	eq(totalLine([]), "No sandbox servers reported.");
});

check("server row: slots, bars, live sandboxes", () => {
	const v = serverView(node("mini2"));
	eq([v.kind, v.runtime, v.slotsText, v.vcpuPct, v.vcpuText, v.memPct, v.memText, v.liveText],
		["CPU", "Firecracker", "4 of 5 in use · 1 free", 75, "9 of 12 cores reserved", 63, "20 of 32 GB reserved", "4 sandboxes running"]);
	eq(serverView(node("luyao2")).liveText, "no sandboxes");
	eq(serverView(node("luyao2")).slotsText, "0 of 8 in use", "a cordoned server does not advertise free slots");
	eq(serverView(node("s0")).runtime, "", "unknown runtime is left out");
	eq(serverView({ ...node("c1"), vcpuTotal: 0 }).vcpuPct, 0, "no divide by zero");
});

check("states in plain words", () => {
	eq(stateWord("active"), { word: "taking work", tone: "ok" });
	eq(stateWord("cordoned"), { word: "not taking new work", tone: "warn" });
	eq(stateWord("lost"), { word: "not answering", tone: "bad" });
});

check("GPU cards: chips and counts", () => {
	eq(cardChips(node("luyao4")).map((c) => c.kind), ["slice", "slice", "slice", "whole"]);
	eq(cardChips(node("mini4")).map((c) => c.kind), ["whole", "free"]);
	eq(cardChips(node("s0")).map((c) => c.kind), ["free", "down"]);
	eq(cardsText(node("mini4")), "1 of 2 cards free");
	eq(cardsText(node("luyao4")), "0 of 1 card free · 2 of 3 slices free");
	eq(cardsText(node("s0")), "0 of 1 card free · 1 not healthy", "a lost server has nothing free");
	eq(cardsText(node("c1")), "", "CPU server has no cards");
});

check("unavailable note says what it is", () => {
	eq(unavailableNote("not-ready").startsWith("sbx roster unavailable"), true);
	eq(unavailableNote("forbidden").includes("admins"), true);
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
