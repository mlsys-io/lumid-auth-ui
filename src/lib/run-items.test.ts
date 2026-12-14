// run-items.test.ts — a run's questions (C3): patterns first, one next step, holdout scores only.
import { asRunItems, isHoldout, itemLine, itemPlace, judgeWords, keypointRows, nextStep, patternCounts, sortedItems, sortedPatterns, itemsSummary, pctWords, itemTone } from "./run-items";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const REPLY = {
	judge: { model: "claude-sonnet-4-6", prompt_sha: "3f9a1c77", panel: 1 },
	items: [
		{ id: "c1/q1", case: "c1", q: 1, type: "framework", score: 0.875, covered: ["a"], partial: [], missed: ["b"], reason: "Good tree.", answer: "…" },
		{ id: "c1/q2", case: "c1", q: 2, type: "quantitative", score: 0, missed: ["profit equation"], reason: "No maths.", answer: "…", pattern: "p1" },
		{ id: "c2/q1", case: "c2", q: 1, type: "quantitative", score: 0, missed: ["profit equation"], reason: "No maths.", answer: "…", pattern: "p1" },
		{ id: "c2/q2", case: "c2", q: 2, type: "qualitative", error: "the judge gave no score" },
	],
	patterns: [{ id: "p2", words: "gave no next step", card: null, items: ["c1/q1"], cases: 1 }, { id: "p1", words: "missed the profit equation", card: "numbers", items: ["c1/q2", "c2/q1"], cases: 2 }],
};

check("reads the reply; no items = no Questions", () => {
	const r = asRunItems(REPLY)!;
	eq(r.items.length, 4); eq(r.patterns.length, 2);
	eq(asRunItems({ items: [] }), null);
	eq(asRunItems(null), null);
	eq(asRunItems({ data: REPLY })!.items.length, 4, "an enveloped reply");
	eq(asRunItems({ items: [{ id: "x", score: 75 }] })!.items[0].score, 0.75, "a percent is read as a share");
});

check("patterns first, the most questions first; questions lowest score first, unscored before them", () => {
	const r = asRunItems(REPLY)!;
	eq(sortedPatterns(r.patterns).map((p) => p.id), ["p1", "p2"]);
	eq(patternCounts(sortedPatterns(r.patterns)[0]), "2 questions · 2 cases");
	eq(sortedItems(r.items).map((i) => i.id), ["c2/q2", "c1/q2", "c2/q1", "c1/q1"]);
});

check("a question's words", () => {
	const r = asRunItems(REPLY)!;
	eq(itemLine(r.items[0]), "88% · missed 1 key point");
	eq(itemLine(r.items[3]), "Couldn't be scored: the judge gave no score");
	eq(itemPlace(r.items[1]), "case c1 · question 2");
	eq(keypointRows(r.items[1]), [{ label: "Missed", items: ["profit equation"] }]);
	eq(itemTone(r.items[0]), "partial"); eq(itemTone(r.items[3]), "error");
	eq(pctWords(0.52), "52%"); eq(pctWords(null), "—");
	eq(itemLine({ id: "x", score: 1, top_line_first: false }), "100% · every key point · no top line first");
});

check("a holdout question shows counts only", () => {
	const h = asRunItems({ items: [{ id: "h1/q1", case: "h1", q: 1, score: 0.5, covered_n: 2, partial_n: 1, missed_n: 1, covered: [], partial: [], missed: [] }] })!.items[0];
	eq(isHoldout(h), true);
	eq(keypointRows(h), [{ label: "Key points", items: ["1 missed · 1 partly · 2 covered"] }]);
	eq(isHoldout(asRunItems(REPLY)!.items[0]), false);
});

check("the judge is always named", () => {
	eq(judgeWords(REPLY.judge), "Judged by claude-sonnet-4-6 · judge 3f9a1c");
	eq(judgeWords("claude-sonnet-4-6 · judge 3f9a"), "Judged by claude-sonnet-4-6 · judge 3f9a");
	eq(judgeWords(null, [{ id: "x", judge: "m · judge 1" }]), "Judged by m · judge 1");
});

check("the summary line", () => {
	eq(itemsSummary(asRunItems(REPLY)!), "4 questions · 2 cases · 29% on average · 1 not scored");
});

check("ONE next step: the service's own words win", () => {
	const r = { ...asRunItems(REPLY)!, next: "12 questions stopped short of listing every relevant sub-item → Propose a fix" };
	eq(nextStep(r, { canPropose: true }), { text: r.next, action: "propose", pattern: "p1" });
	eq(nextStep(r, { canPropose: false }).text, "12 questions stopped short of listing every relevant sub-item → edit a card");
});

check("ONE next step, ours: a repeating miss → Propose a fix; none → widen", () => {
	const r = asRunItems(REPLY)!;
	eq(nextStep(r, { canPropose: true }), { text: "2 questions missed the profit equation → Propose a fix", action: "propose", pattern: "p1" });
	const unscored = asRunItems({ items: [{ id: "a/1", score: 0.5 }, { id: "a/2", error: "x" }] })!;
	eq(nextStep(unscored, { canPropose: true }).action, "rerun");
	const full = asRunItems({ items: [{ id: "a/1", score: 1 }, { id: "a/2", score: 1 }] })!;
	eq(nextStep(full, { canPropose: true }).text, "Every question scored full marks — widen the scope");
	const scattered = asRunItems({ items: [{ id: "a/1", score: 0.5 }, { id: "a/2", score: 0.7 }] })!;
	eq(nextStep(scattered, { canPropose: true }), { text: "No misses repeat — widen the scope", action: "widen" });
	eq(nextStep(scattered, { canPropose: true, canWiden: false }).text, "No misses repeat");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) { try { c.run(); } catch (e) { failed++; console.error(`✗ run-items: ${c.name}\n  ${(e as Error).message}`); } }
	return failed;
}
