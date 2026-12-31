// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { stageOfStepId, stageOutput, valueLabel } from "./run-stage";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}

// The shape of a live onboarding cycle (summary.stages[]), trimmed.
const DETAIL = {
	summary: {
		stages: [
			{ loop: "observe", ok: true, duration_s: 2.1, outputs: { summary: "Read 12 cases.", question: "Which case is hardest?", work: "/tmp/w" } },
			{ loop: "act", ok: true, duration_s: 40, outputs: {
				answer: "x".repeat(400), answer_artifact: "art_123", final_number: 42, sandbox_runs: 3, llm_usd: 0.0042,
				summary: "Wrote a 400-character answer.",
			} },
			{ loop: "analyze", ok: false, duration_s: 5, outputs: { result: "Scored 0.6", why: "Missed two points", score: 0.6 } },
			{ loop: "empty_art", ok: true, outputs: { answer_artifact: "", note: "short" } },
			{ loop: "by_metrics", metrics: { tok_s: 22.456 } },
		],
	},
};

check("run-stage: a stage's summary, long text, values and artifact", () => {
	const s = stageOutput(DETAIL, "act")!;
	eq(s.summary, "Wrote a 400-character answer.", "summary");
	eq(s.text?.label, "Answer", "long text label");
	eq(s.text?.body.length, 400, "long text body");
	eq(s.artifacts, ["art_123"], "artifacts");
	eq(s.values, [
		{ label: "Final number", value: "42" },
		{ label: "Sandbox runs", value: "3" },
		{ label: "Model cost", value: "$0.0042" },
	], "values");
	eq([s.ok, s.tookS], [true, 40], "ok, took");
});

check("run-stage: result comes before why; plumbing is never shown", () => {
	const a = stageOutput(DETAIL, "analyze")!;
	eq(a.summary, "Scored 0.6", "result first");
	eq(a.values, [{ label: "Score", value: "0.6" }], "why is not a value again");
	eq(a.ok, false, "failed stage");
	const o = stageOutput(DETAIL, "observe")!;
	eq(o.values.map((v) => v.label), ["Question"], "work folder left out");
});

check("run-stage: an empty artifact id is no artifact; metrics stand in for outputs; unknown stage is null", () => {
	eq(stageOutput(DETAIL, "empty_art")!.artifacts, [], "empty artifact");
	eq(stageOutput(DETAIL, "by_metrics")!.values, [{ label: "Tok s", value: "22.46" }], "metrics");
	eq(stageOutput(DETAIL, "nope"), null, "unknown");
	eq(stageOutput(null, "act"), null, "no detail");
	eq(valueLabel("keypoints_covered"), "Keypoints covered", "label");
	eq(stageOfStepId("2:act"), "act", "step dot id");
	eq(stageOutput(DETAIL, "solve_case.act")?.summary, "Wrote a 400-character answer.", "qualified id");
});

export const caseCount = checks.length;
export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`FAIL ${c.name}: ${(e as Error).message}`); }
	}
	return failed;
}
