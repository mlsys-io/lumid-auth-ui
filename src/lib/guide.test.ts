// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts (npm run test:workflow).
import {
	parseGuide, parseDoneWhen, parseProgress, applyTick, guideStatus, evaluateStep, liveDone, ticksToStore,
	emptyLive, globMatch, isDraftRef, cycleScored, runIsOf, positionWords, narrateRun, targetRoute, doWords,
	sentenceCount, titleFromSay, parseActive, anchorSelector, stageSelector, GUIDE_TARGETS, DONE_KINDS, type GuideLive,
} from "./guide";
import { parse as parseYaml } from "yaml";
import { LUMID_101_YAML } from "./guide-fixture";
// The reference copy of the onboarding app's guide/lumid-101.yaml (its source of truth is the app repo, also on
// xp.io main). Refresh both with `node scripts/sync-guide-fixture.mjs <app-repo>/guide/lumid-101.yaml`.
import LUMID_101_REF from "./guide-fixtures/lumid-101.yaml?raw";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function ok(c: boolean, what: string) { if (!c) throw new Error(what); }

const g = () => {
	const p = parseGuide(LUMID_101_YAML);
	if (!p.guide) throw new Error(`fixture does not parse: ${p.errors.join("; ")}`);
	return p.guide;
};
const live = (o: Partial<GuideLive> = {}): GuideLive => ({ ...emptyLive(), ...o });

// Rawly-typed steps of a guide file, read with the yaml package alone (not with parseGuide).
type RawStep = { id: string; say: string; then?: string; show?: { target: string; [k: string]: unknown }; done_when: Record<string, unknown>; do?: Record<string, unknown> };
const rawSteps = (text: string) => (parseYaml(text) as { chapters: Array<{ id: string; steps: RawStep[] }> }).chapters
	.map((c) => ({ chapter: c.id, steps: c.steps }));

check("guide: the built-in guide is the onboarding app's file, unchanged (step ids, words, targets, done_when)", () => {
	const ref = rawSteps(LUMID_101_REF);
	const fix = parseGuide(LUMID_101_YAML);
	eq(fix.errors, [], "the built-in guide parses");
	// Step ids, chapter by chapter: progress is stored by step id, so a drifted id loses people's ticks.
	eq(fix.guide!.chapters.map((c) => [c.id, c.steps.map((s) => s.id)]), ref.map((c) => [c.chapter, c.steps.map((s) => s.id)]),
		"step ids drifted from guide-fixtures/lumid-101.yaml; run scripts/sync-guide-fixture.mjs");
	// Each step's words, target and condition, exactly as the file says them.
	const steps = fix.guide!.chapters.flatMap((c) => c.steps);
	ref.flatMap((c) => c.steps).forEach((r, i) => {
		const s = steps[i];
		eq(s.say, r.say.trim(), `${r.id} say`);
		eq(s.then ?? "", (r.then ?? "").trim(), `${r.id} then`);
		eq(s.show?.target, r.show?.target, `${r.id} show.target`);
		eq(s.show?.stage, r.show?.stage, `${r.id} show.stage`);
		eq(s.show?.workflow, r.show?.workflow, `${r.id} show.workflow`);
		const [kind] = Object.keys(r.done_when);
		const v = r.done_when[kind];
		eq(s.done_when, { kind, arg: v === true ? "" : String(v) }, `${r.id} done_when`);
		eq(s.do ?? null, r.do ?? null, `${r.id} do`);
	});
	eq(LUMID_101_YAML, LUMID_101_REF, "the built-in text differs from the reference copy; run scripts/sync-guide-fixture.mjs");
});

check("guide: the onboarding guide names the app's real workflows and experiments", () => {
	const G = g();
	const steps = G.chapters.flatMap((c) => c.steps);
	const wfs = new Set<string>();
	for (const s of steps) {
		if (s.show?.workflow) wfs.add(s.show.workflow);
		if (s.do?.run) wfs.add(s.do.run);
		if (["run_succeeded", "run_scored", "stage_seen", "draft_run"].includes(s.done_when.kind)) wfs.add(s.done_when.arg);
	}
	// The app ships check_setup, solve_case, speed_up_polar, tweet_signal, reaction_mechanism and bring_your_task.
	const APP_WORKFLOWS = ["check_setup", "solve_case", "speed_up_polar", "tweet_signal", "reaction_mechanism", "bring_your_task"];
	for (const w of wfs) ok(APP_WORKFLOWS.includes(w), `the guide names a workflow the app doesn't ship: ${w}`);
	eq([...wfs].sort(), ["check_setup", "reaction_mechanism", "solve_case", "speed_up_polar", "tweet_signal"]);
	const exps = steps.filter((s) => s.done_when.kind === "experiment_verdict").map((s) => s.done_when.arg);
	eq(exps, ["evolve_case"]);
	ok(steps.every((s) => (DONE_KINDS as readonly string[]).includes(s.done_when.kind)), "only the agreed done_when kinds");
});

check("guide: the built-in guide parses into the five chapters, with no content-rule warnings", () => {
	const p = parseGuide(LUMID_101_YAML);
	eq(p.errors, []);
	eq(p.warnings, []);
	const G = p.guide!;
	eq(G.chapters.map((c) => c.id), ["idea", "setup", "operate", "implement", "evolve"]);
	eq(G.chapters.map((c) => c.steps.length), [1, 3, 7, 4, 3]);
	const operate = G.chapters[2];
	eq(operate.steps.filter((s) => s.do?.run).map((s) => s.do!.run), ["solve_case", "speed_up_polar", "tweet_signal", "reaction_mechanism"], "operate runs the 4 examples");
	const install = G.chapters[1].steps[0];
	eq(install.done_when, { kind: "installed", arg: "" });
	eq(install.show, { target: "app.install" });
	eq(install.do, { install: true });
	eq(install.title, "Install this app", "a step with no title takes its first sentence");
	eq(operate.steps[0].do, { run: "solve_case", inputs: { case: "PremierOil", question: "Q4" } });
	eq(operate.steps[1].show, { target: "workflow.stage", workflow: "solve_case", stage: "act" });
	eq(G.chapters[0].steps[0].show, { target: "guide.resume", page: "idea" });
	eq(G.chapters[0].steps[0].link, "ui/idea.md", "show.page doubles as the step's read-more link");
});

check("guide: the contract's example step parses exactly", () => {
	const p = parseGuide(`id: lumid-101
title: Your first AI scientist
chapters:
- id: setup
  title: Set up
  steps:
  - id: install
    say: "Install the app. It holds the four examples you will run."
    show: {target: app.install}
    do: {install: true}
    done_when: {installed: true}
    then: "You should now see the app in My Apps."
    cli: "app_get ref=app:onboarding"
`);
	eq(p.errors, []);
	const s = p.guide!.chapters[0].steps[0];
	eq(s.title, "Install the app", "a step with no title takes its first sentence");
	eq(s.cli, "app_get ref=app:onboarding");
});

check("guide: bad specs are refused in words, never thrown", () => {
	eq(parseGuide("::: not yaml").guide, null);
	eq(parseGuide("- a list").errors, ["a guide is a YAML mapping with id, title and chapters"]);
	const p = parseGuide({ id: "x", title: "X", chapters: [{ id: "c", title: "C", steps: [
		{ id: "a", say: "Hi.", done_when: { teleported: true } },
		{ id: "a", say: "Hi.", show: { target: "nowhere" } },
	] }] });
	ok(p.guide === null, "refused");
	ok(p.errors.some((e) => /unknown kind "teleported"/.test(e)), p.errors.join("|"));
	ok(p.errors.some((e) => /used twice/.test(e)), "duplicate ids are refused (progress is keyed by id)");
	ok(p.errors.some((e) => /not an anchor/.test(e)), "an unknown target is refused");
});

check("guide: content rules warn (more than two sentences); then is the app's to word", () => {
	const p = parseGuide({ id: "x", title: "X", chapters: [{ id: "c", title: "C", steps: [
		{ id: "a", say: "One. Two. Three.", then: "Done." },
	] }] });
	ok(!!p.guide, "warnings don't refuse");
	eq(p.warnings.length, 1);
	eq(sentenceCount("Press Run. An AI answers a real case, then a grader scores it."), 2);
	eq(sentenceCount("Use v0.2.1 of it."), 1, "a version number is not a sentence end");
	eq(titleFromSay("Run the chemistry example on a GPU with the simulator server. Then wait."), "Run the chemistry example on a GPU with the sim…");
});

check("guide: done_when forms", () => {
	eq(parseDoneWhen("manual"), { kind: "manual", arg: "" });
	eq(parseDoneWhen({ git_pushed: "cc/*" }), { kind: "git_pushed", arg: "cc/*" });
	ok(typeof parseDoneWhen({ run_succeeded: "" }) === "string", "a run condition names its workflow");
	ok(typeof parseDoneWhen({ a: 1, b: 2 }) === "string", "one condition only");
});

check("guide: each done_when kind against live state", () => {
	const L = live({
		installed: true, ccTokens: 1, pushes: ["cc/my-first"], verdicts: ["evolve_case"], seen: ["solve_case"],
		runs: [
			{ workflow: "onboarding:solve_case", state: "succeeded", scored: true, ref: "main" },
			{ workflow: "speed_up_polar", state: "succeeded", scored: false },
			{ workflow: "onboarding:solve_case", state: "succeeded", ref: "cc/my-first" },
			{ workflow: "check_setup", state: "failed" },
		],
	});
	ok(liveDone({ kind: "installed", arg: "" }, L), "installed");
	ok(liveDone({ kind: "run_succeeded", arg: "solve_case" }, L), "slug rows match the bare id");
	ok(!liveDone({ kind: "run_succeeded", arg: "check_setup" }, L), "a failed run is not done");
	ok(liveDone({ kind: "run_scored", arg: "solve_case" }, L), "scored");
	ok(!liveDone({ kind: "run_scored", arg: "speed_up_polar" }, L), "succeeded without a score is not scored");
	ok(liveDone({ kind: "stage_seen", arg: "solve_case" }, L), "seen");
	ok(liveDone({ kind: "cc_token_exists", arg: "" }, L), "token");
	ok(!liveDone({ kind: "cc_token_exists", arg: "" }, live()), "no token");
	ok(liveDone({ kind: "git_pushed", arg: "cc/*" }, L), "glob");
	ok(!liveDone({ kind: "git_pushed", arg: "release/*" }, L), "other glob");
	ok(liveDone({ kind: "draft_run", arg: "solve_case" }, L), "draft run");
	ok(!liveDone({ kind: "draft_run", arg: "speed_up_polar" }, L), "no ref, no draft");
	ok(liveDone({ kind: "experiment_verdict", arg: "evolve_case" }, L), "verdict");
	ok(!liveDone({ kind: "manual", arg: "" }, L), "manual is never live");
});

check("guide: helpers — glob, draft refs, workflow match, scored", () => {
	ok(globMatch("cc/*", "cc/a/b"), "* spans slashes");
	ok(!globMatch("cc/*", "main"), "no match");
	ok(globMatch("v?.x", "v1.x") && !globMatch("v?.x", "v12.x"), "?");
	ok(globMatch("a.b", "a.b") && !globMatch("a.b", "axb"), "dots are literal");
	ok(isDraftRef("cc/x") && isDraftRef("refs/heads/cc/x"), "draft");
	ok(!isDraftRef("main") && !isDraftRef("refs/tags/v0.2.0") && !isDraftRef(""), "live refs");
	ok(runIsOf({ workflow: "onboarding:solve_case" }, "solve_case") && !runIsOf({ workflow: "x:solve_case2" }, "solve_case"), "match");
	ok(cycleScored({ metrics: { score: 0.7 } }), "summary metric");
	ok(cycleScored({ stages: [{ loop: "grade_case", status: "done", metrics: { score: 0 } }] }), "a zero is still a score");
	ok(!cycleScored({ stages: [{ loop: "grade_case", status: "failed", metrics: { score: 1 } }] }), "a failed measurement is not a score");
	ok(!cycleScored({ metrics: { note: "x" } }) && !cycleScored(null), "no number");
});

check("guide: status — current step, counts, stored ticks win and say how", () => {
	const G = g();
	let s = guideStatus(G, live(), {});
	eq(s.current!.step.id, "read-idea");
	eq(s.done, 0);
	eq(positionWords(G, s.current), "Chapter 1 of 5 · step 1 of 1");
	const progress = { "read-idea": { done_at: "2026-12-19T10:00:00Z", via: "cli" as const } };
	s = guideStatus(G, live({ installed: true }), progress);
	eq(s.current!.step.id, "check-setup", "install is done by live state; check-setup is next");
	eq(s.steps.find((x) => x.step.id === "read-idea")!.via, "cli");
	eq(s.steps.find((x) => x.step.id === "install")!.via, "auto");
	eq(s.chapters[1], { id: "setup", title: "Set up (no keys)", done: 1, total: 3 });
	eq(evaluateStep(G.chapters[0].steps[0], live(), {}), { done: false, via: null });
	const all = Object.fromEntries(s.steps.map((x) => [x.step.id, { done_at: "t", via: "ui" as const }]));
	const fin = guideStatus(G, live(), all);
	eq(fin.current, null);
	eq(positionWords(G, null), "All 5 chapters done");
});

check("guide: event-only ticks are stored once, others are re-derived", () => {
	const G = g();
	const L = live({ installed: true, pushes: ["cc/x"], seen: ["solve_case"] });
	eq(ticksToStore(G, L, {}), ["read-case-stages", "draft"]);
	eq(ticksToStore(G, L, { "read-case-stages": { done_at: "t", via: "auto" } }), ["draft"]);
});

check("guide: progress — C4 shape, envelope, junk, local ticks", () => {
	const raw = { steps: { a: { done_at: "2026-12-19T10:00:00Z", via: "cli" }, b: { done_at: "", via: "ui" }, c: "x", d: { done_at: "t", via: "weird" } } };
	eq(parseProgress(raw), { a: { done_at: "2026-12-19T10:00:00Z", via: "cli" }, d: { done_at: "t", via: "ui" } });
	eq(parseProgress({ data: raw }), parseProgress(raw));
	eq(parseProgress(null), {});
	const p = applyTick({}, "a", true, "ui", "T");
	eq(p, { a: { done_at: "T", via: "ui" } });
	eq(applyTick(p, "a", false, "ui", "T2"), {});
});

check("guide: routes to a target's page; anchors; button words", () => {
	eq(targetRoute("workflow.run", { app: "onboarding", workflow: "solve_case" }), "/studio/apps/onboarding?wf=solve_case");
	eq(targetRoute("run.result", { app: "onboarding", workflow: "solve_case", runId: "20261219T100000Z" }), "/studio/apps/onboarding/w/solve_case/r/20261219T100000Z");
	eq(targetRoute("tokens.create", { app: "onboarding" }), "/studio/account/tokens");
	eq(targetRoute("services.page", { app: "onboarding" }), "/studio/research-fleet/services");
	eq(targetRoute("app.credentials", { app: "onboarding" }), "/studio/a/onboarding/manage");
	eq(targetRoute("guide.resume", { app: "onboarding" }), null);
	eq(anchorSelector("workflow.run"), '[data-guide="workflow.run"]');
	eq(stageSelector("act"), '[data-guide="workflow.stage"][data-guide-stage="act"]');
	eq(stageSelector('a"]x'), '[data-guide="workflow.stage"][data-guide-stage="a]x"]', "quotes can't break out");
	eq(GUIDE_TARGETS.length, 13);
	eq(doWords({ run: "x" }), "Run it for me");
	eq(doWords(undefined), null);
});

check("guide: narration names the lit stage", () => {
	const ids = ["observe", "hypothesize", "act", "grade_case"];
	eq(narrateRun([{ loop: "observe", status: "done" }, { loop: "hypothesize", status: "done" }, { loop: "act", status: "running" }], ids), "Stage 3 of 4, act, is running.");
	eq(narrateRun([{ loop: "observe", status: "done" }], ids), "Stage 2 of 4, hypothesize, is next.");
	eq(narrateRun([], ids), null);
	eq(narrateRun(ids.map((loop) => ({ loop, status: "done" })), ids), null);
});

check("guide: the stored active guide tolerates junk", () => {
	eq(parseActive('{"app":"onboarding","guide":"lumid-101"}'), { app: "onboarding", guide: "lumid-101", open: true });
	eq(parseActive('{"app":"onboarding","guide":"lumid-101","open":false}')!.open, false);
	eq(parseActive('{"app":"../x","guide":"a"}'), null);
	eq(parseActive("nope"), null);
	eq(parseActive(null), null);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) {
			failed++;
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}
export const caseCount = checks.length;
