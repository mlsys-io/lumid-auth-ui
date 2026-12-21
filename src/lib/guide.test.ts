// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts (npm run test:workflow).
import {
	parseGuide, parseDoneWhen, parseProgress, applyTick, guideStatus, evaluateStep, liveDone, ticksToStore,
	emptyLive, globMatch, isDraftRef, cycleScored, runIsOf, positionWords, narrateRun, targetRoute, doWords,
	sentenceCount, titleFromSay, parseActive, anchorSelector, stageSelector, GUIDE_TARGETS, DONE_KINDS, type GuideLive,
	guideStageOf, anchorQueries, latestRunOf, frameVia, canUndo, viaWords, guideButton, pollFor, REANCHOR_MS, type PollClock,
	guideFileText, GUIDE_READ_RETRY_MS, sayAfterTitle, stepAfter, stepAfterSkip, applySkip, parseSkipped,
	guideAnchor, needsStartedRow, rowInTake, skippedOnAccount, skipRowId, isRetake, rowsOfEarlierTake, runsInTake, runStartedAt,
	verdictsInTake, missingWords, hasSavedProgress, guideProbeApp, showOf, offersIDidIt, placeNote, STARTED_ROW, ANCHOR_SLACK_MS, type GuideProgress, type Box,
} from "./guide";
import { experimentHref } from "./selection-url";
import { parse as parseYaml } from "yaml";
import {
	elapsedWords, forkCarried, forkCarriedWords, forkErrorWords, forkInstallError, forkPhaseWords, forkWhatHappens, isLocalOnly,
	localEditWords,
} from "./app-fork";
import { staleForkTicks } from "./guide";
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
// No anchor applies unless a check names one (since: a time, or null for "not known yet").
const live = (o: Partial<GuideLive> = {}): GuideLive => ({ ...emptyLive(), since: undefined, ...o });

// Rawly-typed steps of a guide file, read with the yaml package alone (not with parseGuide).
type RawStep = { id: string; say: string; then?: string; show?: { target?: string; [k: string]: unknown }; done_when: Record<string, unknown>; do?: Record<string, unknown> };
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
		eq(s.show?.page, r.show?.page, `${r.id} show.page`);
		const [kind] = Object.keys(r.done_when);
		const v = r.done_when[kind];
		eq(s.done_when, { kind, arg: v === true ? "" : String(v) }, `${r.id} done_when`);
		eq(s.do ?? null, r.do ?? null, `${r.id} do`);
	});
	eq(LUMID_101_YAML, LUMID_101_REF, "the built-in text differs from the reference copy; run scripts/sync-guide-fixture.mjs");
});

check("guide: the onboarding guide names the app's real workflows (or one an earlier step makes) and experiments", () => {
	const G = g();
	const steps = G.chapters.flatMap((c) => c.steps);
	// The app ships check_setup, solve_case, speed_up_polar, tweet_signal, reaction_mechanism and bring_your_task.
	const APP_WORKFLOWS = new Set(["check_setup", "solve_case", "speed_up_polar", "tweet_signal", "reaction_mechanism", "bring_your_task"]);
	// The app's own rule (tests/test_guide.py): a workflow the learner makes counts once an EARLIER step's `say` tells
	// them to create workflows/<id>.yaml. Shown and run-for-you workflows must be shipped ones.
	const made = new Set<string>();
	const named = new Set<string>();
	for (const s of steps) {
		const known = (w: string) => APP_WORKFLOWS.has(w) || made.has(w);
		if (["run_succeeded", "run_scored", "stage_seen", "draft_run"].includes(s.done_when.kind)) {
			ok(known(s.done_when.arg), `${s.id}: done_when names ${s.done_when.arg}, which the app doesn't ship and no earlier step makes`);
			named.add(s.done_when.arg);
		}
		if (s.show?.workflow) ok(APP_WORKFLOWS.has(s.show.workflow), `${s.id}: show names ${s.show.workflow}, not a shipped workflow`);
		if (s.do?.run) ok(APP_WORKFLOWS.has(s.do.run), `${s.id}: do.run names ${s.do.run}, not a shipped workflow`);
		for (const m of (s.cli ?? "").matchAll(/workflow:onboarding\/([a-z0-9_]+)/g)) ok(known(m[1]), `${s.id}: cli names ${m[1]}`);
		for (const m of s.say.matchAll(/workflows\/([a-z0-9_]+)\.yaml/g)) made.add(m[1]);
	}
	eq([...made], ["my_case"], "the learner makes exactly one workflow");
	eq([...named].sort(), ["check_setup", "my_case", "reaction_mechanism", "solve_case", "speed_up_polar", "tweet_signal"]);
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
	eq(G.chapters.map((c) => c.steps.length), [1, 3, 7, 5, 3]);
	eq(G.chapters[3].steps[0].id, "own-copy", "implement starts with your own copy");
	eq(G.chapters[3].steps[0].done_when, { kind: "manual", arg: "" });
	eq(G.chapters[3].steps[0].show, { target: "app.fork" }, "own-copy rings the app header's Make my own copy");
	eq(G.chapters[3].steps[0].do, { fork: true }, "own-copy's Do it for me opens the fork confirm");
	eq(doWords(G.chapters[3].steps[0].do), "Make my copy");
	const operate = G.chapters[2];
	eq(operate.steps.filter((s) => s.do?.run).map((s) => s.do!.run), ["solve_case", "speed_up_polar", "tweet_signal", "reaction_mechanism"], "operate runs the 4 examples");
	const install = G.chapters[1].steps[0];
	eq(install.done_when, { kind: "installed", arg: "" });
	eq(install.show, { target: "app.install" });
	eq(install.do, { install: true });
	eq(install.title, "Install this app", "a step with no title takes its first sentence");
	eq(operate.steps[0].do, { run: "solve_case", inputs: { case: "PremierOil", question: "Q4" } });
	eq(operate.steps[1].show, { target: "workflow.stage", workflow: "solve_case", stage: "act" });
	eq(G.chapters[0].steps[0].show, { page: "start" }, "read-idea shows a page (the app's one page, since v0.2.28), no control to ring");
	eq(G.chapters[0].steps[0].link, "ui/start.md", "show.page doubles as the step's read-more link");
});

check("guide: the contract's example step parses exactly", () => {
	const p = parseGuide(`id: lumid-101
title: "Learn Lumid: your first AI research"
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
	const q = parseGuide({ id: "x", title: "X", chapters: [{ id: "c", title: "C", steps: [
		{ id: "a", say: "Hi.", show: {} }, { id: "b", say: "Hi.", show: { page: "../x" } },
	] }] });
	ok(q.errors.some((e) => /^a: show names a target/.test(e)), "a show with neither target nor page is refused");
	ok(q.errors.some((e) => /^b: show.page/.test(e)), "a page is a plain name");
	const r = parseGuide({ id: "x", title: "X", chapters: [{ id: "c", title: "C", steps: [{ id: "a", say: "Read it.", show: { page: "idea" } }] }] });
	eq(r.guide!.chapters[0].steps[0].show, { page: "idea" }, "a page-only show parses, with no target");
	eq(r.guide!.chapters[0].steps[0].link, "ui/idea.md");
});

check("guide: a guide file read with no text is not loaded yet, never a bad file", () => {
	// The API maps an empty body to {}: that, a missing or blank content, or nothing at all is null (retried).
	for (const f of [{}, null, undefined, { content: "" }, { content: "  \n" }, { content: 7 }, "text"]) eq(guideFileText(f), null, JSON.stringify(f));
	eq(guideFileText({ content: LUMID_101_YAML }), LUMID_101_YAML, "real text is handed on");
	// Real text that is not a mapping is still a bad file, in words.
	const p = parseGuide(guideFileText({ content: "- just\n- a list\n" }) as string);
	ok(!p.guide && /YAML mapping/.test(p.errors[0] ?? ""), "a parsed non-mapping says so");
	ok(GUIDE_READ_RETRY_MS.length >= 2 && GUIDE_READ_RETRY_MS.every((ms, i) => i === 0 || ms > GUIDE_READ_RETRY_MS[i - 1]), "it waits longer each time");
});

check("guide: content rules warn (more than two sentences); then is the app's to word", () => {
	const p = parseGuide({ id: "x", title: "X", chapters: [{ id: "c", title: "C", steps: [
		{ id: "a", say: "One. Two. Three.", then: "Done." },
	] }] });
	ok(!!p.guide, "warnings don't refuse");
	eq(p.warnings.length, 1);
	eq(sentenceCount("Press Run. An AI answers a real case, then a grader scores it."), 2);
	eq(sentenceCount("Use v0.2.1 of it."), 1, "a version number is not a sentence end");
	// The whole first sentence: the card's title wraps instead of being cut (2026-12-20, "titles truncated").
	eq(titleFromSay("Run the chemistry example on a GPU with the simulator server. Then wait."), "Run the chemistry example on a GPU with the simulator server");
	eq(sayAfterTitle({ title: "Press Run", say: "Press Run. An AI answers a real case." }), "An AI answers a real case.", "the title is not said twice");
	eq(sayAfterTitle({ title: "Run it", say: "Press Run. An AI answers." }), "Press Run. An AI answers.", "an own title keeps all of say");
	eq(sayAfterTitle({ title: "Press Run", say: "Press Run." }), "");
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

check("guide: every tick the rail derives from live state is saved once, never a manual one (finding 8)", () => {
	const G = g();
	const L = live({ installed: true, pushes: ["cc/x"], seen: ["solve_case"] });
	eq(ticksToStore(G, L, {}), ["install", "read-case-stages", "draft"], "install is derived too, so guide_get sees it");
	eq(ticksToStore(G, L, { install: { done_at: "t", via: "cli" }, "read-case-stages": { done_at: "t", via: "auto" } }), ["draft"], "a saved row is never rewritten");
	const runs = live({ installed: true, ccTokens: 1, runs: [{ workflow: "onboarding:solve_case", state: "succeeded" }, { workflow: "onboarding:check_setup", state: "succeeded" }] });
	const derived = ticksToStore(G, runs, {});
	const all = G.chapters.flatMap((c) => c.steps);
	ok(derived.length >= 3, `runs, tokens and the install are stored (${derived.join(", ")})`);
	ok(derived.every((id) => all.find((s) => s.id === id)!.done_when.kind !== "manual"), "no manual step is ever written");
	ok(!derived.includes("own-copy") && !derived.includes("read-idea"), "manual steps wait for the person's press");
	eq(ticksToStore(G, live(), {}), [], "nothing live, nothing written");
});

check("guide: a do: {fork: true} step parses; do refuses junk", () => {
	const base = (extra: string) => `id: t\ntitle: T\nchapters:\n- id: c\n  title: C\n  steps:\n  - id: s\n    say: "Copy it."\n${extra}`;
	eq(parseGuide(base("    do: {fork: true}\n")).guide!.chapters[0].steps[0].do, { fork: true });
	eq(parseGuide(base("    show: {target: app.fork}\n")).guide!.chapters[0].steps[0].show, { target: "app.fork" });
	ok(parseGuide(base("    do: {fork: yes-please}\n")).errors.some((e) => e.includes("fork: true")), "the error lists fork");
	eq(targetRoute("app.fork", { app: "onboarding" }), "/studio/apps/onboarding", "Make my own copy lives in the app's header");
});

check("app fork: the confirm says what happens, each phase in words, and reads a failed install", () => {
	const lines = forkWhatHappens("onboarding");
	eq(lines.length, 3);
	ok(/own on xp\.io, under the same name/.test(lines[0]), "own git repo, same name");
	ok(/replaces the onboarding installed in My Apps/.test(lines[1]), "replaces the installed one");
	ok(/original stays in the Marketplace/.test(lines[2]), "the original stays");
	eq(forkPhaseWords("confirm", "onboarding"), "");
	ok(/Switching onboarding to your copy, with any changes you made here/.test(forkPhaseWords("installing", "onboarding")), "phase words");
	ok(/yours now/.test(forkPhaseWords("done", "onboarding")), "phase words");
	ok(/still installing/.test(forkPhaseWords("slow", "onboarding")), "phase words");
	eq(forkInstallError({ ok: true }), null);
	eq(forkInstallError(undefined), null);
	eq(forkInstallError({ error: "no space" }), "no space");
	eq(forkInstallError({ data: { ok: false } }), "the install of your copy didn't finish");
});

check("app fork: the whole error, the files carried along, the seconds counted (12-20 fresh-user pass)", () => {
	const raw = "could not switch onboarding to your copy: your changes to workflows/solve_case.yaml could not be put on "
		+ "your copy: the copy changed the same lines. Nothing was switched and your changes are still here; save them "
		+ "elsewhere (or undo them), then make the copy again";
	const w = forkErrorWords(raw, "onboarding");
	ok(w.startsWith("It made your copy, but couldn't switch onboarding to it: your changes to workflows/solve_case.yaml"), w);
	ok(w.endsWith("then make the copy again") && !w.includes("…"), "never cut off");
	eq(forkErrorWords("push failed", "onboarding"), "It made your copy, but couldn't switch onboarding to it: push failed");
	eq(forkErrorWords("could not switch my.app to your copy: x", "my.app"), "It made your copy, but couldn't switch my.app to it: x");
	const res = { ok: true, data: { git_switch: { carried: ["workflows/my_case.yaml", "experiments/evolve_case.yaml"] } } };
	eq(forkCarried(res), ["workflows/my_case.yaml", "experiments/evolve_case.yaml"]);
	eq(forkCarried({ git_switch: { carried: ["a"] } }), ["a"]);
	eq(forkCarried({ ok: true }), []);
	eq(forkCarriedWords([]), "");
	eq(forkCarriedWords(["workflows/my_case.yaml"]), "Your earlier changes went along: workflows/my_case.yaml is in your copy, as its first commit.");
	ok(/a, b, c, d and 2 more are in your copy/.test(forkCarriedWords(["a", "b", "c", "d", "e", "f"])), "long lists count the rest");
	eq([elapsedWords(0), elapsedWords(12_400), elapsedWords(65_000)], ["0 s", "12 s", "1 min 5 s"]);
});

check("app fork: a save that stayed on this install says so and offers the copy", () => {
	eq(isLocalOnly({ ok: true, data: { local_only: true } }), true);
	eq(isLocalOnly({ local_only: true }), true);
	eq(isLocalOnly({ ok: true, data: { git: { sha: "abc" } } }), false);
	eq(isLocalOnly(null), false);
	const w = localEditWords("onboarding");
	eq(w.title, "Saved on this install only");
	ok(/onboarding is someone else's app/.test(w.lines[0]) && /no git repo/.test(w.lines[0]), "says where it is");
	ok(/updates to onboarding from its publisher can't be applied/.test(w.lines[1]), "says what it blocks");
	ok(/your change goes along, as the first commit in your copy/.test(w.lines[2]), "says the copy keeps it");
});

check("guide: Make your own copy follows who owns the app, not a saved tick (12-20 stale tick)", () => {
	const G = parseGuide(LUMID_101_YAML).guide!;
	const own = G.chapters.flatMap((c) => c.steps).find((s) => s.do?.fork)!;
	const stale = { [own.id]: { done_at: "t", via: "cli" as const } };
	eq(evaluateStep(own, live({ owner: false }), stale), { done: false, via: null }, "a tick from a deleted copy");
	eq(evaluateStep(own, live({ owner: true }), {}), { done: true, via: "auto" }, "made from the CLI, never ticked here");
	eq(evaluateStep(own, live({ owner: true }), stale), { done: true, via: "cli" }, "the saved via is kept while true");
	eq(evaluateStep(own, live({ owner: null }), stale), { done: true, via: "cli" }, "unknown yet: the saved tick stands in");
	eq(evaluateStep(own, live(), {}), { done: false, via: null });
	eq(staleForkTicks(G, live({ owner: false }), stale), [own.id], "taken back so guide_get agrees");
	const justNow = { [own.id]: { done_at: "2026-12-20T06:05:00Z", via: "ui" as const } };
	eq(staleForkTicks(G, live({ owner: false }), justNow, Date.parse("2026-12-20T06:06:00Z")), [], "a fresh press waits for the copy to read back");
	eq(staleForkTicks(G, live({ owner: false }), justNow, Date.parse("2026-12-20T06:15:00Z")), [own.id]);
	eq(staleForkTicks(G, live({ owner: null }), stale), [], "never while unknown");
	eq(staleForkTicks(G, live({ owner: true }), stale), []);
	ok(ticksToStore(G, live({ owner: true }), {}).includes(own.id), "an owner's copy step is saved for guide_get");
	ok(!ticksToStore(G, live({ owner: false }), {}).includes(own.id), "never for a non-owner");
});

check("guide: a live frame's via says who ticked it; only a Studio press can be undone (finding 6)", () => {
	eq(frameVia("cli"), "cli");
	eq(frameVia("auto"), "auto");
	eq(frameVia("ui"), "ui");
	eq(frameVia(undefined), "ui", "an older identity's frame has no via: today's reading");
	eq(frameVia("weird"), "ui");
	eq([canUndo("ui"), canUndo("cli"), canUndo("auto"), canUndo(null)], [true, false, false, false]);
	eq(viaWords("cli"), "done in Claude Code");
	eq(viaWords("auto"), "worked out from what Lumid saw");
	const G = g();
	const p = applyTick({}, "services", true, frameVia("cli"), "T");
	eq(guideStatus(G, live(), p).steps.find((x) => x.step.id === "services")!.via, "cli", "a Claude Code tick stays a Claude Code tick");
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
	// The verdict is drawn only on its experiment's own page; the bare app page has no answer to ring (Spec 36).
	eq(targetRoute("experiments.verdict", { app: "onboarding", experiment: "evolve_case" }), "/studio/apps/onboarding?exp=evolve_case");
	eq(targetRoute("experiments.verdict", { app: "onboarding", experiment: "evolve_case" }), experimentHref("onboarding", "evolve_case"), "the same address selection-url builds");
	eq(targetRoute("experiments.verdict", { app: "my app", experiment: "a&b" }), "/studio/apps/my%20app?exp=a%26b");
	eq(targetRoute("experiments.verdict", { app: "onboarding" }), "/studio/apps/onboarding", "no experiment named: the app page");
	eq(anchorSelector("workflow.run"), '[data-guide="workflow.run"]');
	eq(stageSelector("act"), '[data-guide="workflow.stage"][data-guide-stage="act"]');
	eq(stageSelector('a"]x'), '[data-guide="workflow.stage"][data-guide-stage="a]x"]', "quotes can't break out");
});

// A fake clock: `later` queues, `tick` runs what is due.
function fakeClock(): PollClock & { t: number; run: (until: number) => void } {
	const q: { at: number; fn: () => void }[] = [];
	const c = {
		t: 0,
		now: () => c.t,
		later: (fn: () => void, ms: number) => { q.push({ at: c.t + ms, fn }); },
		run: (until: number) => {
			for (;;) {
				q.sort((a, b) => a.at - b.at);
				const next = q[0];
				if (!next || next.at > until) { c.t = until; return; }
				q.shift(); c.t = next.at; next.fn();
			}
		},
	};
	return c;
}

check("guide: a ringed control that re-renders is looked for again (Run → Running…)", () => {
	// Found at once: done straight away, no timer left.
	let got: unknown = "unset";
	let c = fakeClock();
	pollFor(() => "el", 2500, (v) => { got = v; }, 120, c);
	eq(got, "el", "already there");

	// The replacement mounts a moment later: found on the third look, at 240 ms, and done is called once.
	c = fakeClock();
	let looks = 0; let calls = 0; got = "unset";
	pollFor(() => (++looks >= 3 ? "new el" : null), REANCHOR_MS, (v) => { got = v; calls++; }, 120, c);
	c.run(10_000);
	eq([got, looks, calls, c.t >= 240], ["new el", 3, 1, true], "re-found");

	// Truly gone: done(null) once, only after the whole wait (the rail then says it isn't on this page).
	c = fakeClock();
	let at = -1; got = "unset"; calls = 0;
	pollFor(() => null, REANCHOR_MS, (v) => { got = v; at = c.now(); calls++; }, 120, c);
	c.run(REANCHOR_MS - 1);
	eq(calls, 0, "still looking before the wait is over");
	c.run(10_000);
	eq([got, calls, at > REANCHOR_MS], [null, 1, true], "gone");

	// Cancelled (the spotlight closed or moved on): done is never called.
	c = fakeClock();
	calls = 0;
	const cancel = pollFor(() => null, REANCHOR_MS, () => { calls++; }, 120, c);
	c.run(500); cancel(); c.run(10_000);
	eq(calls, 0, "cancelled");
	eq(REANCHOR_MS >= 1000 && REANCHOR_MS <= 5000, true, "a short while, not forever");
});

check("guide: which canvas nodes are stages, and which control a scoped Show me may ring", () => {
	eq(guideStageOf("stage:act"), "act", "chain canvas");
	eq(guideStageOf("step:observe"), "observe");
	eq(guideStageOf("lumid:service:analyze"), "analyze", "the workflow panel's graph");
	eq(guideStageOf("lumid:measure:grade"), "grade");
	for (const id of ["lumid:inputs", "lumid:data", "lumid:own", "lumid:add", "trigger", "stage:"]) eq(guideStageOf(id), null, `${id} is not a stage`);
	eq(anchorQueries("workflow.run"), ['[data-guide="workflow.run"]']);
	eq(anchorQueries("workflow.run", { workflow: "solve_case" }),
		['[data-guide="workflow.run"][data-guide-workflow="solve_case"]', '[data-guide-workflow="solve_case"] [data-guide="workflow.run"]'],
		"a named workflow: only its own Run, never another's");
	eq(anchorQueries("workflow.stage", { workflow: "solve_case", stage: "act" }),
		['[data-guide-workflow="solve_case"] [data-guide="workflow.stage"][data-guide-stage="act"]', '[data-guide-workflow="solve_case"] [data-guide="workflow.stage"]']);
	eq(anchorQueries("workflow.stage", { stage: "act" }), ['[data-guide="workflow.stage"][data-guide-stage="act"]', '[data-guide="workflow.stage"]']);
	eq(anchorQueries("services.page", { workflow: "solve_case" }), ['[data-guide="services.page"]'], "a page anchor is not scoped");
	eq(anchorQueries("run.why", { workflow: 'x"y' })[0], '[data-guide="run.why"][data-guide-workflow="xy"]');
});

check("guide: run.why opens the workflow's newest run, succeeded first", () => {
	const L = live({ runs: [
		{ workflow: "onboarding:solve_case", state: "succeeded", id: "scheduled:onboarding:solve_case:A", at: 100 },
		{ workflow: "onboarding:solve_case", state: "failed", id: "scheduled:onboarding:solve_case:C", at: 300 },
		{ workflow: "onboarding:solve_case", state: "succeeded", id: "scheduled:onboarding:solve_case:B", at: 200 },
		{ workflow: "onboarding:check_setup", state: "succeeded", id: "scheduled:onboarding:check_setup:D", at: 400 },
	] });
	eq(latestRunOf(L, "solve_case")!.id, "scheduled:onboarding:solve_case:B");
	eq(latestRunOf(live({ runs: [L.runs[1]] }), "solve_case")!.id, "scheduled:onboarding:solve_case:C", "only a failed run: that one");
	eq(latestRunOf(L, "tweet_signal"), null);
	eq(GUIDE_TARGETS.length, 19);
	for (const t of ["graph.add_workflow", "workflow.edit", "workflow.steps", "experiments.add_versions"]) ok((GUIDE_TARGETS as readonly string[]).includes(t), `${t} is an anchor`);
	ok((GUIDE_TARGETS as readonly string[]).includes("app.fork"), "app.fork is an anchor");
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

check("guide: a browser with no guide running, for an account part-way through, is offered Resume everywhere", () => {
	const known = { onboarding: "lumid-101" };
	// /studio and the start page (2026-12-21 pass: /studio had no guide button in a second browser).
	eq(guideButton("/studio", null, known, true, "onboarding"), { kind: "resume-saved", app: "onboarding", guide: "lumid-101" });
	eq(guideButton("/studio/library/marketplace", null, known, true, "onboarding")?.kind, "resume-saved");
	eq(guideButton("/studio", null, known, false, "onboarding"), null, "nothing saved: nothing to resume");
	eq(guideButton("/studio", null, known, true, "unknown-app"), null, "only a guide Studio knows");
	eq(guideButton("/studio/apps/onboarding", null, known, true, "onboarding"), { kind: "resume-saved", app: "onboarding", guide: "lumid-101" }, "its own page: Resume, never Start");
	eq(guideButton("/studio", { app: "onboarding", guide: "lumid-101", open: false }, known, true, "onboarding"), { kind: "resume" }, "running here, hidden");
	eq(guideButton("/studio", { app: "onboarding", guide: "lumid-101", open: true }, known, true, "onboarding"), { kind: "show" }, "running here, open");
	// Which app's saved progress the header asks about.
	eq(guideProbeApp("/studio/apps/onboarding", null, known), "onboarding");
	eq(guideProbeApp("/studio", null, known), "onboarding", "no guide running: the first guide Studio knows");
	eq(guideProbeApp("/studio", { app: "onboarding", guide: "lumid-101" }, known), "", "a guide running here needs no read");
});

check("guide: Run the experiment rings that experiment's run button, never the Library tab", () => {
	const step = { show: { target: "experiments.tab" as const }, done_when: { kind: "experiment_verdict" as const, arg: "evolve_case" } };
	eq(showOf(step), { target: "experiments.run", experiment: "evolve_case" });
	eq(showOf({ show: { target: "experiments.tab" as const }, done_when: { kind: "manual" as const, arg: "" } }), { target: "experiments.tab" }, "a step about the tab keeps it");
	eq(showOf({ show: undefined, done_when: { kind: "manual" as const, arg: "" } }), undefined);
	eq(anchorQueries("experiments.run", { experiment: "evolve_case" }), ['[data-guide="experiments.run"][data-guide-experiment="evolve_case"]', '[data-guide-experiment="evolve_case"] [data-guide="experiments.run"]']);
	eq(targetRoute("experiments.run", { app: "onboarding", experiment: "evolve_case" }), "/studio/apps/onboarding?exp=evolve_case");
	ok(/run button for evolve case/.test(missingWords("experiments.run", { experiment: "evolve_case" })), "its own words when missing");
	ok(!/nothing to press/.test(missingWords("app.install")), "an installed app's card is ringed now");
});

check("guide: the header offers Start on a guided app's page, else Resume when hidden", () => {
	const known = { onboarding: "lumid-101" };
	eq(guideButton("/studio/apps/onboarding", null, known), { kind: "start", app: "onboarding", guide: "lumid-101" });
	eq(guideButton("/studio/apps/onboarding/w/check_setup/r/20261219T111224Z", null, known)?.kind, "start");
	// The app's own pages (Start here says "press Start the guide at the top right of this page"), 12-19 live.
	eq(guideButton("/studio/a/onboarding/start", null, known), { kind: "start", app: "onboarding", guide: "lumid-101" });
	eq(guideButton("/studio/a/mbb-consultant/start", null, known), null);
	// Running and open: Show (the start page says "Start the guide at the top right", so the place never goes empty;
	// on a phone it unfolds the sheet); running and hidden: Resume.
	eq(guideButton("/studio/apps/onboarding", { app: "onboarding", guide: "lumid-101", open: true }, known), { kind: "show" });
	eq(guideButton("/studio/a/onboarding/start", { app: "onboarding", guide: "lumid-101", open: true }, known), { kind: "show" });
	eq(guideButton("/studio/apps/onboarding", { app: "onboarding", guide: "lumid-101", open: false }, known), { kind: "resume" });
	// Another app's page: only Resume of the running guide, never a Start.
	eq(guideButton("/studio/apps/mbb-consultant", null, known), null);
	eq(guideButton("/studio/apps/mbb-consultant", { app: "onboarding", guide: "lumid-101", open: false }, known), { kind: "resume" });
	eq(guideButton("/studio", null, known), null);
	eq(guideButton("/studio/apps/%E0%A4%A", null, known), null);
});

check("guide: the heading counts the step being viewed, in every chapter", () => {
	const G = g();
	const st = guideStatus(G, live(), {});
	ok(st.steps.length > 10, "the fixture has its chapters");
	for (const s of st.steps) {
		eq(positionWords(G, s), `Chapter ${s.chapter + 1} of ${G.chapters.length} · step ${s.index + 1} of ${G.chapters[s.chapter].steps.length}`, s.step.id);
	}
	// 2026-12-20: a learner viewing a chapter-4 step read "Chapter 5 of 5": the heading counted the first step not
	// done (status.current) while it showed the viewed step's title. The caller passes the viewed step now.
	const ch4 = st.steps.find((s) => s.chapter === 3)!;
	ok(positionWords(G, ch4).startsWith("Chapter 4 of "), positionWords(G, ch4));
	const last = st.steps[st.steps.length - 1];
	eq(positionWords(G, last), `Chapter ${G.chapters.length} of ${G.chapters.length} · step ${last.index + 1} of ${last.index + 1}`);
});

check("guide: Next and Skip move through the steps; a skipped step is not the current one", () => {
	const G = g();
	const ids = guideStatus(G, live(), {}).steps.map((s) => s.step.id);
	const st = guideStatus(G, live(), {}, [ids[0], ids[1]]);
	eq(st.skipped, 2);
	eq(st.current!.step.id, ids[2], "the first step neither done nor skipped");
	ok(st.steps[0].skipped && !st.steps[0].done, "skipped, not done");
	eq(st.done, 0, "a skip ticks nothing");
	eq(stepAfter(st, ids[0])!.step.id, ids[1], "Next is the following step, skipped or not");
	eq(stepAfter(st, ids[ids.length - 1]), null, "nothing after the last");
	eq(stepAfter(st, "nope"), null);
	eq(stepAfterSkip(st, ids[2])!.step.id, ids[3], "Skip lands on what is left");
	// Everything after is skipped: back to the first open step before it.
	const tail = guideStatus(G, live(), {}, ids.slice(4));
	eq(stepAfterSkip(tail, ids[3])!.step.id, ids[0]);
	// A done step is never skipped.
	const p = { [ids[0]]: { done_at: "2026-12-20T00:00:00Z", via: "ui" as const } };
	ok(!guideStatus(G, live(), p, [ids[0]]).steps[0].skipped, "done wins over skipped");
	eq(applySkip(["a"], "b", true), ["a", "b"]);
	eq(applySkip(["a", "b"], "a", true), ["b", "a"], "no repeats");
	eq(applySkip(["a", "b"], "a", false), ["b"]);
	eq(parseSkipped('["a","a","b",3,"../x"]'), ["a", "b"]);
	eq(parseSkipped("nope"), []);
	eq(parseSkipped(null), []);
});

check("guide: the new anchors route and resolve", () => {
	const ctx = { app: "onboarding", workflow: "solve_case" };
	eq(targetRoute("graph.add_workflow", ctx), "/studio/apps/onboarding?wf=solve_case");
	eq(targetRoute("workflow.edit", ctx), "/studio/apps/onboarding?wf=solve_case");
	eq(targetRoute("workflow.steps", ctx), "/studio/apps/onboarding?wf=solve_case&edit=solve_case");
	eq(targetRoute("experiments.add_versions", { app: "onboarding", experiment: "evolve_case" }), "/studio/apps/onboarding?exp=evolve_case");
	eq(targetRoute("experiments.add_versions", { app: "onboarding" }), "/studio/apps/onboarding");
	eq(anchorQueries("workflow.steps", { workflow: "solve_case" }), ['[data-guide="workflow.steps"][data-guide-workflow="solve_case"]', '[data-guide-workflow="solve_case"] [data-guide="workflow.steps"]']);
	eq(anchorQueries("workflow.edit", { workflow: "a" })[0], '[data-guide="workflow.edit"][data-guide-workflow="a"]');
	eq(anchorQueries("graph.add_workflow", { workflow: "a" })[0], '[data-guide="graph.add_workflow"][data-guide-workflow="a"]');
	eq(anchorQueries("graph.add_workflow"), ['[data-guide="graph.add_workflow"]']);
	eq(anchorQueries("experiments.add_versions", { experiment: 'e"v' }), ['[data-guide="experiments.add_versions"][data-guide-experiment="ev"]', '[data-guide-experiment="ev"] [data-guide="experiments.add_versions"]']);
	eq(anchorQueries("experiments.add_versions", { workflow: "a" }), ['[data-guide="experiments.add_versions"]'], "an experiment anchor ignores a workflow scope");
});


// ── 2026-12-20 pass (v0.3.7): old runs, skips on the account, scoped Show me, the phone ──────────────────────────

const T = (iso: string) => Date.parse(iso);
const mkRun = (wf: string, iso: string, state = "succeeded") => ({ workflow: `onboarding:${wf}`, state, id: `scheduled:onboarding:${wf}:${iso.replace(/[-:]/g, "").replace(/\.\d+/, "")}` });

check("guide take: runs from before this take never tick a step (the anchor), and none tick before it is known", () => {
	const gd = g();
	const old = mkRun("check_setup", "2026-12-19T10:00:00Z");
	const fresh = mkRun("check_setup", "2026-12-20T12:00:05Z");
	eq(runStartedAt(old), T("2026-12-19T10:00:00Z") / 1000, "a run's start from its id when it has no started_at");
	eq(runStartedAt({ at: 1766232005, id: "x" }), 1766232005);
	const since = T("2026-12-20T12:00:00Z");
	ok(!liveDone({ kind: "run_succeeded", arg: "check_setup" }, live({ runs: [old], since })), "an earlier pass's run does not count");
	ok(liveDone({ kind: "run_succeeded", arg: "check_setup" }, live({ runs: [old, fresh], since })), "a run of this take does");
	ok(!liveDone({ kind: "run_succeeded", arg: "check_setup" }, live({ runs: [fresh], since: null })), "no anchor known yet: no run counts");
	ok(!liveDone({ kind: "draft_run", arg: "my_case" }, live({ runs: [{ ...mkRun("my_case", "2026-12-19T10:00:00Z"), ref: "cc/x" }], since })), "nor an old draft run");
	eq(runsInTake({ runs: [{ workflow: "a", state: "succeeded" }], since }).length, 0, "a run of unknown start does not count once there is an anchor");
	// The pass: seconds after install, eight steps ticked from old runs. Now: only install (and the token, which is
	// the account's, not the take's).
	const oldRuns = ["check_setup", "solve_case", "tweet_signal", "speed_up_polar", "reaction_mechanism", "my_case"].map((w) => ({ ...mkRun(w, "2026-12-19T22:00:00Z"), scored: true }));
	const st = guideStatus(gd, live({ installed: true, runs: oldRuns, ccTokens: 1, since: T("2026-12-20T11:30:00Z") }), { [STARTED_ROW]: { done_at: "2026-12-20T11:30:00Z", via: "auto" } });
	eq(st.steps.filter((x) => x.done).map((x) => x.step.id), ["install", "claude-code-machine"], "only what this take did");
	eq(ticksToStore(gd, live({ installed: true, runs: oldRuns, since: T("2026-12-20T11:30:00Z") }), {}), ["install"], "and only that is saved");
});

check("guide take: the anchor is the install time, else lumid-started or the oldest row; written only on a first start", () => {
	const p: GuideProgress = { "read-idea": { done_at: "2026-12-19T09:58:00Z", via: "ui" }, [STARTED_ROW]: { done_at: "2026-12-20T08:00:00Z", via: "auto" } };
	eq(guideAnchor(p), T("2026-12-19T09:58:00Z"), "a learner part-way through keeps every tick: the oldest row anchors");
	eq(guideAnchor({ [STARTED_ROW]: { done_at: "2026-12-20T08:00:00Z", via: "auto" } }), T("2026-12-20T08:00:00Z"));
	eq(guideAnchor(p, "2026-12-20T09:00:00Z"), T("2026-12-20T09:00:00Z"), "identity's installed_at wins when sent");
	eq(guideAnchor(p, 1766221200), 1766221200 * 1000, "epoch seconds too");
	eq(guideAnchor({}), null);
	eq(guideAnchor({ "lumid-skip-run-chem": { done_at: "2026-12-01T00:00:00Z", via: "ui" } }), null, "a skip row is not a start");
	ok(needsStartedRow({}), "a first start writes lumid-started");
	ok(needsStartedRow({ "lumid-skip-run-chem": { done_at: "2026-12-01T00:00:00Z", via: "ui" } }), "skips alone are not a start");
	ok(!needsStartedRow(p) && !needsStartedRow({ "read-idea": p["read-idea"] }), "never over rows the learner has");
	// Rows of an earlier take (before the install time) do not count.
	const anchor = T("2026-12-20T09:00:00Z");
	ok(!rowInTake(p["read-idea"], anchor) && rowInTake(p["read-idea"], null) && rowInTake({ done_at: "2026-12-20T08:59:30Z", via: "ui" }, anchor), "slack of a minute");
	ok(ANCHOR_SLACK_MS === 60_000, "slack");
	const st = guideStatus(g(), live({ since: anchor }), p);
	ok(!st.steps.find((x) => x.step.id === "read-idea")!.done, "an earlier take's tick is not this take's");
});

check("guide take: a re-take (uninstalled, installed again) clears the earlier take's rows; a first take keeps its own", () => {
	const gd = g();
	const earlier: GuideProgress = { install: { done_at: "2026-12-19T10:00:00Z", via: "auto" }, "read-idea": { done_at: "2026-12-19T09:58:00Z", via: "ui" } };
	ok(isRetake(gd, earlier, true, true), "seen missing, installed again, and an install was saved before: a new take");
	ok(!isRetake(gd, earlier, false, true) && !isRetake(gd, earlier, true, false), "not without both");
	ok(!isRetake(gd, { "read-idea": earlier["read-idea"] }, true, true), "first take: the idea read before installing stays");
	eq(rowsOfEarlierTake({ ...earlier, "lumid-skip-run-chem": { done_at: "2026-12-19T11:00:00Z", via: "ui" } }, T("2026-12-20T12:00:00Z")).sort(), ["install", "lumid-skip-run-chem", "read-idea"]);
});

check("guide take: a verdict counts only when worked out in this take", () => {
	const since = T("2026-12-20T12:00:00Z");
	const exps = [
		{ id: "evolve_case", verdict: "structured", state_updated_at: "2026-12-19T22:00:00Z" },
		{ id: "evolve_signal", criteria_met: true, state_updated_at: "2026-12-20T12:30:00Z" },
		{ id: "e3", verdict: "x" },
		{ id: "e4", state_updated_at: "2026-12-20T13:00:00Z" },
	];
	eq(verdictsInTake(exps, since), ["evolve_signal"]);
	eq(verdictsInTake(exps, undefined), ["evolve_case", "evolve_signal", "e3"]);
	eq(verdictsInTake(exps, null), []);
});

check("guide skips: kept on the account too, so a second browser honours them", () => {
	eq(skipRowId("claude-code-machine"), "lumid-skip-claude-code-machine");
	eq(skipRowId("x".repeat(60)), null, "too long for a row id: this browser only");
	const p: GuideProgress = { "lumid-skip-claude-code-machine": { done_at: "2026-12-20T12:01:00Z", via: "ui" }, install: { done_at: "2026-12-20T12:00:00Z", via: "auto" } };
	eq(skippedOnAccount(p), ["claude-code-machine"]);
	eq(skippedOnAccount(p, T("2026-12-21T00:00:00Z")), [], "an earlier take's skip is not this one's");
	// A fresh browser (no local list): the account's skip keeps the learner off the skipped step.
	const st = guideStatus(g(), live({ installed: true, since: T("2026-12-20T12:00:00Z") }), p, skippedOnAccount(p));
	ok(st.current?.step.id !== "claude-code-machine" && st.steps.find((x) => x.step.id === "claude-code-machine")!.skipped, `current is ${st.current?.step.id}`);
	ok(hasSavedProgress(p) && !hasSavedProgress({}) && !hasSavedProgress({ [STARTED_ROW]: { done_at: "2026-12-20T12:00:00Z", via: "auto" } }), "saved progress = a tick or skip, not just a start");
	const parsed = parseGuide("id: g\ntitle: G\nchapters:\n- id: c\n  steps:\n  - id: lumid-started\n    say: Hi.\n");
	ok(!parsed.guide && parsed.errors.some((e) => e.includes("kept for Studio")), "a guide may not use lumid- ids");
});

check("guide button: Resume, not Start, when the account has saved progress", () => {
	const known = { onboarding: "lumid-101" };
	eq(guideButton("/studio/apps/onboarding", null, known, true), { kind: "resume-saved", app: "onboarding", guide: "lumid-101" });
	eq(guideButton("/studio/apps/onboarding", null, known, false)?.kind, "start");
	eq(guideButton("/studio/apps/onboarding", { app: "onboarding", guide: "lumid-101", open: true }, known, true), { kind: "show" });
});

check("guide show me: app.install rings the guide's own app only; the verdict is scoped to its experiment", () => {
	eq(anchorQueries("app.install", { app: "onboarding", appSlug: "4886/onboarding" }),
		['[data-guide="app.install"][data-guide-slug="4886/onboarding"]', '[data-guide="app.install"][data-guide-app="onboarding"]'], "no unscoped fallback");
	eq(anchorQueries("app.install", { app: "onboarding" }), ['[data-guide="app.install"][data-guide-app="onboarding"]']);
	eq(anchorQueries("app.install"), ['[data-guide="app.install"]'], "no app known: any");
	eq(anchorQueries("experiments.verdict", { experiment: "evolve_case", app: "onboarding" }),
		['[data-guide="experiments.verdict"][data-guide-experiment="evolve_case"]', '[data-guide-experiment="evolve_case"] [data-guide="experiments.verdict"]']);
	eq(anchorQueries("workflow.run", { workflow: "solve_case", app: "onboarding" })[0], '[data-guide="workflow.run"][data-guide-workflow="solve_case"]', "app scope only for app anchors");
	eq(targetRoute("app.install", { app: "onboarding" }), "/studio/library/marketplace?q=onboarding", "the Marketplace, searched for the app");
	ok(/evolve case/.test(missingWords("experiments.verdict", { experiment: "evolve_case" })) && !/app's page/.test(missingWords("experiments.verdict", { experiment: "evolve_case" })), "the verdict's words name it");
	ok(/Marketplace/.test(missingWords("app.install")), "install");
	ok(!missingWords("workflow.run").includes("or on the app's page"), "the old sentence is gone");
});

check("guide card: a fork step offers Make my copy once, no I did it beside it", () => {
	const gd = g();
	const own = gd.chapters.flatMap((c) => c.steps).find((s) => s.do?.fork)!;
	ok(!offersIDidIt(own), "fork: no I did it");
	ok(offersIDidIt(gd.chapters[0].steps[0]), "a plain manual step has it");
	ok(!offersIDidIt({ done_when: { kind: "run_succeeded", arg: "x" } }), "a derived step doesn't");
});

check("guide show me: the note never covers the ring, and steps off the controls around it", () => {
	const view = { width: 1500, height: 940 };
	const note = { width: 300, height: 52 };
	const hit = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
	// Shot 85: Add versions ringed at the foot of the panel, "Run each version once more" just above it.
	const ring = { left: 858, top: 854, width: 148, height: 58 };
	const runEach = { left: 668, top: 832, width: 270, height: 30 };
	const at = placeNote(ring, note, view, [runEach]);
	const b = { ...at, ...note };
	ok(!hit(b, ring) && !hit(b, runEach), `note at ${JSON.stringify(at)} covers something`);
	ok(at.top + note.height <= view.height - 12 && at.left >= 12 && at.left + note.width <= view.width - 12, "inside the screen");
	// Room below and nothing around: below, centred.
	const plain = placeNote({ left: 100, top: 100, width: 80, height: 30 }, note, view, []);
	eq(plain, { left: 12, top: 140 });
	// Nowhere clear of every control: the fewest covered, never the ring.
	const busy = placeNote(ring, note, view, [runEach, { left: 0, top: 0, width: 1500, height: 940 }]);
	ok(!hit({ ...busy, ...note }, ring), "never on the ring");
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
