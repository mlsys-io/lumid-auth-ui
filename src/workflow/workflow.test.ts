// Tests for the DSL-agnostic workflow core.
//
// Runs standalone via `node scripts/test-workflow.mjs` (esbuild-bundled — the
// repo has no test runner and this box's node is too old for
// --experimental-strip-types), and also under vitest's describe/it/expect once
// that infra is wired. Same dual shape as src/lib/relative-time.test.ts.
//
// What is worth testing here is the stuff that used to be silently wrong:
// dangling references being swallowed, the executed path not being derivable,
// and the layout memo key changing when a parameter changes (which reflows the
// canvas under the user's cursor).

import { parseLumilake, opDetail, workerByOp, inputWords } from "./adapters/lumilake";
import { LUMILAKE_REGISTRY } from "./registry/lumilake";
import { projectXpio, stageOf, isEmptyLoop } from "./adapters/xpio";
import { projectStepLog, stepIndexOf } from "./adapters/steplog";
import { applyOverlay, rootNodes } from "./model";
import { layoutGraph, layoutKey } from "./layout";
import { run as runDocChecks, caseCount as docCaseCount } from "./doc.test";
import { run as runEditChecks, caseCount as editCaseCount } from "./edit.test";
import { run as runFmChecks, caseCount as fmCaseCount } from "./flowmesh.test";
import { run as runXpioChecks, caseCount as xpioCaseCount } from "./xpio.test";
import { run as runImportChecks, caseCount as importCaseCount } from "./import.test";
import { run as runCycleIdChecks, caseCount as cycleIdCaseCount } from "@/lib/cycle-id.test";
import { run as runAwaitChecks, caseCount as awaitCaseCount } from "@/components/app-surface/await-run.test";
import { run as runRunStatusChecks, caseCount as runStatusCaseCount } from "@/lib/runStatus.test";
import { run as runRouteChecks, caseCount as routeCaseCount } from "@/lib/run-routes.test";
import { run as runChunkChecks, caseCount as chunkCaseCount } from "@/lib/lazy-with-reload.test";
import { run as runFleetProvChecks, caseCount as fleetProvCaseCount } from "@/lib/fleet-provenance.test";
import { run as runSandboxChecks, caseCount as sandboxCaseCount } from "@/api/sandboxes.test";
import { run as runDataLakeChecks, caseCount as dataLakeCaseCount } from "@/api/dataLake.test";
import { run as runDataActivityChecks, caseCount as dataActivityCaseCount } from "@/lib/data-activity.test";
import { run as runRunSiteChecks, caseCount as runSiteCaseCount } from "@/lib/run-site.test";
import { run as runDataTableChecks, caseCount as dataTableCaseCount } from "@/lib/data-table.test";
import { run as runStorageStatusChecks, caseCount as storageStatusCaseCount } from "@/lib/storage-status.test";
import { run as runDockerCacheChecks, caseCount as dockerCacheCaseCount } from "@/lib/docker-cache.test";
import { run as runUsernameChecks, caseCount as usernameCaseCount } from "@/lib/username.test";
import { run as runPortsChecks, caseCount as portsCaseCount } from "@/lib/ports.test";
import { run as runVastCreditChecks, caseCount as vastCreditCaseCount } from "@/lib/vast-credit.test";
import { run as runUserCreditChecks, caseCount as userCreditCaseCount } from "@/lib/user-credit.test";
import { run as runGpuRentalChecks, caseCount as gpuRentalCaseCount } from "@/lib/gpu-rental.test";
import { run as runLegacyGpuChecks, caseCount as legacyGpuCaseCount } from "@/lib/legacy-gpu.test";
import { run as runWorkerJobsChecks, caseCount as workerJobsCaseCount } from "@/lib/worker-jobs.test";
import { run as runFleetApiChecks, caseCount as fleetApiCaseCount } from "@/lib/fleet-api.test";
import { run as runUsernameApplyChecks, caseCount as usernameApplyCaseCount } from "@/lib/username-apply.test";
import { run as runRunImagesChecks, caseCount as runImagesCaseCount } from "@/lib/run-images.test";
import { run as runFleetResultChecks, caseCount as fleetResultCaseCount } from "@/lib/fleet-result.test";
import { run as runAskDataChecks, caseCount as askDataCaseCount } from "@/lib/ask-data.test";
import { run as runRunFilesChecks, caseCount as runFilesCaseCount } from "@/lib/run-files.test";
import { run as runTableColumnsChecks, caseCount as tableColumnsCaseCount } from "@/lib/table-columns.test";
import { run as runReturnToChecks, caseCount as returnToCaseCount } from "@/lib/return-to.test";
import { run as runActivityChecks, caseCount as activityCaseCount } from "@/lib/activity.test";
import { run as runResearchMapChecks, caseCount as researchMapCaseCount } from "@/lib/research-map.test";
import { run as runVersionFamilyChecks, caseCount as versionFamilyCaseCount } from "@/lib/version-families.test";
import { run as runModelLabelChecks, caseCount as modelLabelCaseCount } from "@/lib/model-label.test";
import { run as runSpaceChecks, caseCount as spaceCaseCount } from "@/lib/space3d.test";
import { run as runTreeChecks, caseCount as treeCaseCount } from "@/lib/research-tree.test";
import { run as runAppSpecChecks, caseCount as appSpecCaseCount } from "@/lib/app-spec.test";
import { run as runRunThroughChecks, caseCount as runThroughCaseCount } from "@/lib/run-through.test";
import { run as runVariantFormChecks, caseCount as variantFormCaseCount } from "@/lib/variant-form.test";
import { run as runVersionFormChecks, caseCount as versionFormCaseCount } from "@/lib/version-form.test";
import { run as runCompareChecks, caseCount as compareCaseCount } from "@/lib/compare.test";
import { run as runR15UxChecks, caseCount as r15UxCaseCount } from "@/lib/r15-ux.test";
import { run as runAppLabelsChecks, caseCount as appLabelsCaseCount } from "@/lib/app-labels.test";
import { run as runReposChecks, caseCount as reposCaseCount } from "@/lib/repos.test";
import { run as runNowStripChecks, caseCount as nowStripCaseCount } from "@/lib/now-strip.test";
import { run as runClaudeChatChecks, caseCount as claudeChatCaseCount } from "@/components/chat/claudeChat.test";
import { run as runTerminalsChecks, caseCount as terminalsCaseCount } from "@/lib/terminals.test";
import { run as runSessionNotesChecks, caseCount as sessionNotesCaseCount } from "@/lib/session-notes.test";
import { run as runDashboardChecks, caseCount as dashboardCaseCount } from "@/lib/research-dashboard.test";
import { run as runMeasureChecks, caseCount as measureCaseCount } from "@/lib/measure.test";
import { run as runMeasureServiceChecks, caseCount as measureServiceCaseCount } from "@/lib/measure-service.test";
import { run as runSetupsChecks, caseCount as setupsCaseCount } from "@/lib/setups.test";
import { run as runServiceStepsChecks, caseCount as serviceStepsCaseCount } from "@/lib/service-steps.test";
import { run as runComputeChecks, caseCount as computeCaseCount } from "@/lib/compute.test";
import { run as runPauseChecks, caseCount as pauseCaseCount } from "@/lib/claude-pause.test";
import { run as runFieldBoxNameChecks, caseCount as fieldBoxNameCaseCount } from "@/lib/field-box-name.test";
import { run as runTimelineChecks, caseCount as timelineCaseCount } from "@/lib/run-timeline.test";
import { run as runEvolutionChecks, caseCount as evolutionCaseCount } from "@/lib/evolution.test";
import { run as runRunAnswerChecks, caseCount as runAnswerCaseCount } from "@/lib/run-answer.test";
import { run as runDataJobsChecks, caseCount as dataJobsCaseCount } from "@/lib/data-jobs.test";
import { run as runProgressDotsChecks, caseCount as progressDotsCaseCount } from "@/lib/progress-dots.test";
import { run as runR15UiChecks, caseCount as r15UiCaseCount } from "@/lib/r15-ui.test";
import { run as runCompareSidesChecks, caseCount as compareSidesCaseCount } from "@/lib/compare-sides.test";
import { run as runRunsListChecks, caseCount as runsListCaseCount } from "@/lib/runs-list.test";
import { run as runSurfaceTableChecks, caseCount as surfaceTableCaseCount } from "@/lib/surface-table.test";
import { run as runWarehouseStatusChecks, caseCount as warehouseStatusCaseCount } from "@/lib/warehouse-status.test";
import { run as runTerminalSignInChecks, caseCount as terminalSignInCaseCount } from "@/lib/terminal-sign-in.test";
import { run as runTokenHygieneChecks, caseCount as tokenHygieneCaseCount } from "@/lib/token-hygiene.test";
import { run as runEvidenceChecks, caseCount as evidenceCaseCount } from "@/lib/evidence.test";
import { run as runSpendChecks, caseCount as spendCaseCount } from "@/lib/spend.test";
import { run as runPairedChecks, caseCount as pairedCaseCount } from "@/lib/paired.test";
import { run as runDiscardChecks, caseCount as discardCaseCount } from "@/lib/discard.test";
import { run as runHoldoutChecks, caseCount as holdoutCaseCount } from "@/lib/holdout.test";
import { run as runRunAgreementChecks, caseCount as runAgreementCaseCount } from "@/lib/run-agreement.test";
import { run as runRunTablesChecks, caseCount as runTablesCaseCount } from "@/lib/run-tables.test";
import { run as runAppUpdateChecks, caseCount as appUpdateCaseCount } from "@/lib/app-update.test";
import { run as runCollapseToolsChecks, caseCount as collapseToolsCaseCount } from "@/lib/collapse-tools.test";
import { runAsync as runModulesChecks, caseCount as modulesCaseCount } from "@/lib/modules.test";
import { run as runWorkflowShapeChecks, caseCount as workflowShapeCaseCount } from "@/lib/workflow-shape.test";
import { run as runCanvasFrameChecks, caseCount as canvasFrameCaseCount } from "@/lib/canvas-frame.test";
import { run as runRunBatchChecks, caseCount as runBatchCaseCount } from "@/lib/run-batch.test";
import { run as runOwnSavesChecks, caseCount as ownSavesCaseCount } from "@/lib/own-saves.test";
import { run as runAppRefreshChecks, caseCount as appRefreshCaseCount } from "@/lib/app-refresh.test";
import { run as runFirstLandingChecks, caseCount as firstLandingCaseCount } from "@/lib/first-landing.test";
import { run as runThisInstallChecks, caseCount as thisInstallCaseCount } from "@/lib/this-install.test";
import { run as runStudyVerdictChecks, caseCount as studyVerdictCaseCount } from "@/lib/study-verdict.test";
import { run as runMarketplaceWordsChecks, caseCount as marketplaceWordsCaseCount } from "@/lib/marketplace-words.test";
import { run as runChatGreetingChecks, caseCount as chatGreetingCaseCount } from "@/lib/chat-greeting.test";
import { run as runFleetViewChecks, caseCount as fleetViewCaseCount } from "@/lib/fleet-view.test";
import { run as runSbxRosterChecks, caseCount as sbxRosterCaseCount } from "@/lib/sbx-roster-view.test";
import { run as runSbxUsageChecks, caseCount as sbxUsageCaseCount } from "@/lib/sbx-usage.test";
import { run as runSbxHardwareChecks, caseCount as sbxHardwareCaseCount } from "@/lib/sbx-hardware.test";
import { run as runSbxCreateChecks, caseCount as sbxCreateCaseCount } from "@/lib/sbx-create.test";
import { run as runModelColorChecks, caseCount as modelColorCaseCount } from "@/lib/model-colors.test";
import { run as runResearchUsageChecks, caseCount as researchUsageCaseCount } from "@/lib/research-usage.test";
import { run as runServiceLineChecks, caseCount as serviceLineCaseCount } from "@/lib/service-line.test";
import { run as runAppServicesChecks, caseCount as appServicesCaseCount } from "@/lib/app-services.test";
import { run as runGitConflictChecks, caseCount as gitConflictCaseCount } from "@/lib/git-conflict.test";
import { run as runAppFolderChecks, caseCount as appFolderCaseCount } from "@/lib/app-folder.test";
import { run as runNewAppChecks, caseCount as newAppCaseCount } from "@/lib/new-app.test";
import { run as runAppTemplateChecks, caseCount as appTemplateCaseCount } from "@/lib/app-template.test";
import { run as runWfInputsChecks, caseCount as wfInputsCaseCount } from "@/lib/workflow-inputs.test";
import { run as runFormMemoChecks, caseCount as formMemoCaseCount } from "@/lib/form-memo.test";
import { run as runMarketServicesChecks, caseCount as marketServicesCaseCount } from "@/lib/marketplace-services.test";
import { run as runStorageWordsChecks, caseCount as storageWordsCaseCount } from "@/lib/storage-words.test";
import { run as runSidebarAppsChecks, caseCount as sidebarAppsCaseCount } from "@/lib/sidebar-apps.test";
import { run as runRunDotsChecks, caseCount as runDotsCaseCount } from "@/lib/run-dots.test";
import { run as runRunDetailsChecks, caseCount as runDetailsCaseCount } from "@/lib/run-details.test";
import { run as runRunCancelChecks, caseCount as runCancelCaseCount } from "@/lib/run-cancel.test";
import { run as runGoalLandscapeChecks, caseCount as goalLandscapeCaseCount } from "@/lib/goal-landscape.test";
import { run as runDeletedAppsChecks, caseCount as deletedAppsCaseCount } from "@/lib/deleted-apps.test";
import { run as runRunSkipChecks, caseCount as runSkipCaseCount } from "@/lib/run-skip.test";
import { run as runFleetJobIdChecks, caseCount as fleetJobIdCaseCount } from "@/lib/fleet-job-id.test";
import { run as runGuideChecks, caseCount as guideCaseCount } from "@/lib/guide.test";
import { run as runStageOutChecks, caseCount as stageOutCaseCount } from "@/lib/run-stage.test";
import { run as runSandboxRunsChecks, caseCount as sandboxRunsCaseCount } from "@/lib/sandbox-runs.test";
import { run as runSandboxListChecks, caseCount as sandboxListCaseCount } from "@/lib/sandbox-list.test";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });

function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual);
	const e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what || "value"}: expected ${e}, got ${a}`);
}
function ok(cond: boolean, what: string) {
	if (!cond) throw new Error(what);
}

// An input node says what it is (2026-12-01, operator).
check("an input node says it is set per run, with its default", () => {
	eq(inputWords(["Singapore"]), "set per run · default Singapore");
	eq(inputWords(["a", "b", "c"]), "set per run · 3 values");
	eq(inputWords([""]), "set per run · no default");
	eq(inputWords(undefined), "set per run");
	eq(inputWords(["x".repeat(40)]).length, "set per run · default ".length + 24);
});

// Runs on (2026-12-01, found live): switching where a model step runs swaps a
// model the other side can't serve, and keeps one it can.
check("Runs on swaps a model the other side can't serve", () => {
	const fields = LUMILAKE_REGISTRY.LLMChatOp.sections.flatMap((s) => s.fields);
	const sw = fields.find((f) => f.type === "switch");
	ok(!!sw?.alsoSet, "LLMChatOp has a Runs on switch with alsoSet");
	eq(sw!.alsoSet!("api", { config: { model: "Qwen/Qwen2.5-7B-Instruct" } }), [[["config", "model"], "qwen3.8-27b"]], "fleet model -> lum.id/llm default");
	eq(sw!.alsoSet!("api", { config: { model: "deepseek-v4.1-flash" } }), [], "lum.id/llm model kept");
	eq(sw!.alsoSet!("fleet", { config: { model: "qwen3.8-27b", api: {} } }), [[["config", "model"], "Qwen/Qwen2.5-7B-Instruct"]], "lum.id/llm model -> fleet default");
	eq(sw!.alsoSet!("fleet", { config: { model: "meta-llama/Llama-3.1-8B-Instruct" } }), [], "HF id kept");
	const apiModel = fields.find((f) => f.loader === "llmModels");
	ok(!!apiModel?.validate?.("Qwen/Qwen2.5-7B-Instruct", {}), "a fleet id on lum.id/llm is flagged");
	eq(apiModel?.validate?.("qwen3.8-27b", {}), undefined, "a lum.id/llm name passes");
});

// ---------------------------------------------------------------------------
// Lumilake projection
// ---------------------------------------------------------------------------

const HELLO = `
name: hello-world
inputs:
  Name: ["world"]
outputs:
  - name: reply
    ref: Reply
ops:
  - id: Greeting
    op: FormatOp
    inputs: [Name]
    template: "Hello, {name}!"
  - id: Reply
    op: LLMChatOp
    inputs: [Greeting]
    config: {model: Qwen/Qwen2.5-7B-Instruct}
`;

check("lumilake: ops and inputs both become nodes", () => {
	const g = parseLumilake(HELLO);
	eq(g.nodes.map((n) => n.id).sort(), ["Greeting", "Reply", "input:Name"], "node ids");
	eq(g.format, "lumilake");
});

check("lumilake: edges are derived from op.inputs, not an edges array", () => {
	const g = parseLumilake(HELLO);
	const pairs = g.edges.map((e) => `${e.source}->${e.target}`).sort();
	eq(pairs, ["Greeting->Reply", "input:Name->Greeting"], "edges");
	ok(g.edges.every((e) => e.rel === "data"), "all edges are data edges");
});

check("lumilake: the input binding index is preserved as sourcePort", () => {
	// Positional inputs matter: LambdaOp destructures the tuple, so losing the
	// index would make a reorder unrepresentable.
	const g = parseLumilake(`
ops:
  - id: Join
    op: LambdaOp
    inputs: [A, B]
  - id: A
    op: MessageOp
  - id: B
    op: MessageOp
`);
	const into = g.edges.filter((e) => e.target === "Join").sort((x, y) => x.source.localeCompare(y.source));
	eq(into.map((e) => [e.source, e.sourcePort]), [["A", "0"], ["B", "1"]], "positional ports");
});

check("lumilake: a dangling input ref is a diagnostic, not a silent drop", () => {
	const g = parseLumilake(`
ops:
  - id: Reply
    op: LLMChatOp
    inputs: [NoSuchThing]
`);
	eq(g.edges.length, 0, "no edge invented");
	ok(
		g.diagnostics.some((d) => d.level === "error" && d.node === "Reply" && d.message.includes("NoSuchThing")),
		"dangling ref reported against its op",
	);
});

check("lumilake: a missing outputs block is flagged before the server rejects it", () => {
	const g = parseLumilake(`ops: [{id: A, op: MessageOp}]`);
	ok(
		g.diagnostics.some((d) => d.message.includes("Missing output")),
		"warns about the submit-time failure",
	);
});

check("lumilake: an output ref pointing nowhere is flagged", () => {
	const g = parseLumilake(`
outputs: [{name: r, ref: Ghost}]
ops: [{id: A, op: MessageOp}]
`);
	ok(g.diagnostics.some((d) => d.message.includes("Ghost")), "bad output ref reported");
});

check("lumilake: malformed YAML yields a diagnostic rather than throwing", () => {
	const g = parseLumilake("ops: [ {id: A,\n  op: :::");
	ok(g.diagnostics.length > 0, "error captured");
	eq(g.nodes.length, 0, "no nodes");
});

check("lumilake: an op with no id is reported and skipped", () => {
	const g = parseLumilake(`ops: [{op: MessageOp}]`);
	eq(g.nodes.length, 0, "unnamed op not rendered");
	ok(g.diagnostics.some((d) => d.message.includes("no id")), "reported");
});

check("opDetail surfaces the one meaningful parameter", () => {
	eq(opDetail({ op: "LLMChatOp", config: { model: "Qwen/Qwen2.5-7B-Instruct" } }), "Qwen/Qwen2.5-7B-Instruct");
	eq(opDetail({ op: "LambdaOp", fn_name: "shout" }), "fn shout");
	eq(opDetail({ op: "DataRetrievalOp", data_spec: { mode: "sql" } }), "data · sql");
	eq(opDetail({ op: "FormatOp", template: "Hello, {name}!" }), '"Hello, {name}!"');
	eq(opDetail({ op: "MessageOp" }), "MessageOp", "falls back to the op type");
});

check("workerByOp matches HALO runtime ids back to op ids by substring", () => {
	const m = workerByOp(
		{ worker_assignment: { "w-1": ["graph_0__llm_graph_0_Reply_38"], "w-2": ["Greeting"] } },
		["Reply", "Greeting"],
	);
	eq(m, { Reply: "w-1", Greeting: "w-2" });
});

check("HALO worker lands on the node as a badge", () => {
	const g = parseLumilake(HELLO, { worker_assignment: { "w-9": ["graph_0_Reply_1"] } });
	const reply = g.nodes.find((n) => n.id === "Reply")!;
	eq(reply.badges?.map((b) => [b.kind, b.label]), [["worker", "w-9"]]);
});

// ---------------------------------------------------------------------------
// Overlay — the executed path
// ---------------------------------------------------------------------------

check("overlay: an edge is gold only when BOTH ends succeeded", () => {
	const g = applyOverlay(parseLumilake(HELLO), {
		"input:Name": "succeeded", Greeting: "succeeded", Reply: "pending",
	});
	const done = g.edges.find((e) => e.id.startsWith("input:Name"))!;
	const notDone = g.edges.find((e) => e.target === "Reply")!;
	eq(done.status, "succeeded", "traced");
	eq(notDone.status, undefined, "not traced while the target is pending");
});

check("overlay: only the in-edges of a RUNNING node are marked running", () => {
	const g = applyOverlay(parseLumilake(HELLO), { Greeting: "succeeded", Reply: "running" });
	eq(g.edges.find((e) => e.target === "Reply")!.status, "running");
	eq(g.edges.find((e) => e.target === "Greeting")!.status, undefined);
});

check("overlay: a failed target marks its in-edge failed", () => {
	const g = applyOverlay(parseLumilake(HELLO), { Reply: "failed" });
	eq(g.edges.find((e) => e.target === "Reply")!.status, "failed");
});

check("overlay: no overlay leaves the graph untouched", () => {
	const g = parseLumilake(HELLO);
	ok(applyOverlay(g, undefined) === g, "same object returned");
});

check("rootNodes finds the entry points", () => {
	eq(rootNodes(parseLumilake(HELLO)), ["input:Name"]);
});

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

check("layout: every node gets a position", () => {
	const g = parseLumilake(HELLO);
	const { positions } = layoutGraph(g);
	eq(positions.size, g.nodes.length, "positioned count");
	ok([...positions.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), "finite coords");
});

check("layout: LR puts a downstream op to the RIGHT of its source", () => {
	const { positions } = layoutGraph(parseLumilake(HELLO), { direction: "LR" });
	ok(positions.get("Reply")!.x > positions.get("Greeting")!.x, "Reply is right of Greeting");
});

check("layout: the memo key is structural, so editing a param does not reflow", () => {
	// This is the canvas's #1 perf trap: keying on the graph object re-runs
	// dagre on every inspector keystroke and moves nodes under the cursor.
	const before = parseLumilake(HELLO);
	const after = parseLumilake(HELLO.replace("Qwen/Qwen2.5-7B-Instruct", "Qwen/Qwen2.5-0.5B-Instruct"));
	eq(layoutKey(after), layoutKey(before), "key unchanged by a parameter edit");
});

check("layout: the memo key DOES change when topology changes", () => {
	const before = parseLumilake(HELLO);
	const after = parseLumilake(HELLO + "  - id: Extra\n    op: MessageOp\n    inputs: [Reply]\n");
	ok(layoutKey(after) !== layoutKey(before), "key changed by a new node");
});

check("layout: a manual nudge wins over the computed position", () => {
	const g = parseLumilake(HELLO);
	const { positions } = layoutGraph(g, { pinned: { Reply: { x: 999, y: 111 } } });
	eq([positions.get("Reply")!.x, positions.get("Reply")!.y], [999, 111]);
});

// ---------------------------------------------------------------------------
// xpio
// ---------------------------------------------------------------------------

check("xpio Pattern A: trigger → steps in declared order → knowledge sink", () => {
	const g = projectXpio({
		name: "daily", schedule: "20 4 * * *", knowledge_agent: "bank",
		steps: [{ id: "observe_papers", skill: "arxiv/fetch" }, { id: "analyze_papers", skill: "analyze" }],
	});
	eq(g.nodes.map((n) => n.id), ["trigger", "step:observe_papers", "step:analyze_papers", "knowledge"]);
	eq(g.edges.map((e) => `${e.source}->${e.target}`), [
		"trigger->step:observe_papers",
		"step:observe_papers->step:analyze_papers",
		"step:analyze_papers->knowledge",
	]);
	eq(g.layout, "column-bands");
});

check("xpio Pattern B: declared skills hang off UNORDERED dashed edges", () => {
	// The contract enforces no ordering for skills_invoked[]; rendering them as
	// a pipeline would assert a sequence that does not exist.
	const g = projectXpio({
		name: "sweep",
		engine: { type: "command", module: "cycle" },
		skills_invoked: ["a", "b", "c"],
	});
	const declared = g.edges.filter((e) => e.rel === "declared");
	eq(declared.length, 3, "one declared edge per skill");
	ok(declared.every((e) => e.source === "engine"), "all fan out from the engine");
	ok(declared.every((e) => e.label === "declared"), "labelled honestly");
});

check("xpio: a loop feeding SEVERAL experiments renders string labels", () => {
	// quant-research's backtest declares experiment: [backtest_evidence,
	// backtest_performance]; the raw array used to reach WfNodeCard and crash
	// the route on label.toLowerCase().
	const g = projectXpio({
		name: "backtest",
		engine: { type: "command", module: "backtest", experiment: ["backtest_evidence", "backtest_performance"] as never },
	});
	const eng = g.nodes.find((n) => n.id === "engine")!;
	const badge = eng.badges?.find((b) => b.kind === "experiment");
	eq(typeof badge?.label, "string", "badge label is a string");
	eq(badge?.label, "backtest_evidence, backtest_performance");
	eq(eng.subtitle, "experiment: backtest_evidence, backtest_performance");
});

check("xpio: a run overlay turns declared skills into real results", () => {
	const g = projectXpio(
		{ engine: { module: "cycle" }, skills_invoked: ["a"] },
		{ cycle: { ts: 1, steps: [{ step_id: "a", ok: true, duration_s: 1.5 }] } as never },
	);
	const node = g.nodes.find((n) => n.id === "skill:a")!;
	eq(node.status, "succeeded");
	eq(node.run?.duration_s, 1.5);
	eq(g.edges.find((e) => e.target === "skill:a")!.rel, "data", "no longer merely declared");
});

check("xpio: a failed step carries its error text onto the node", () => {
	const g = projectXpio(
		{ steps: [{ id: "s1", skill: "k" }] },
		{ cycle: { ts: 1, steps: [{ step_id: "s1", ok: false, error: "boom\nstack" }] } as never },
	);
	const n = g.nodes.find((n) => n.id === "step:s1")!;
	eq(n.status, "failed");
	eq(n.run?.error, "boom\nstack");
});

check("xpio: the stage is stored on the node, so bands cannot disagree with labels", () => {
	// The old code recomputed the stage from an index into a mixed array when
	// painting bands, which could land a node in a band its own label denied.
	const g = projectXpio({ steps: [{ id: "observe_x" }, { id: "learn_y" }] });
	const stages = g.nodes.filter((n) => n.kind.family === "xpio-step").map((n) => n.group);
	eq(stages, ["observe", "learn"]);
});

check("stageOf: cycle truth beats the name, and the name beats position", () => {
	eq(stageOf("anything", 0, 4, "analyze"), "analyze", "cycle stage wins");
	eq(stageOf("observe_papers", 3, 4), "observe", "name wins over position");
	eq(stageOf("zzz", 0, 5), "observe", "position fallback");
});

// ---------------------------------------------------------------------------
// step_log (a run, not a document)
// ---------------------------------------------------------------------------

check("steplog: linear order is the edge set", () => {
	const g = projectStepLog([
		{ id: "observe", ok: true, duration_s: 0.7, skill: "email/observe" },
		{ id: "act", ok: false, duration_s: 1.2, error: "Quota exceeded" },
	]);
	eq(g.nodes.map((n) => n.label), ["observe", "act"]);
	eq(g.edges.map((e) => `${e.source}->${e.target}`), ["step-0->step-1"]);
});

check("steplog: state is inferred from ok/skipped, not invented", () => {
	const g = projectStepLog([{ ok: true }, { ok: false }, { skipped: true }, {}]);
	eq(g.nodes.map((n) => n.status), ["succeeded", "failed", "skipped", "pending"]);
});

check("steplog: a run has no document, so nothing claims an edit path", () => {
	const g = projectStepLog([{ id: "a", ok: true }]);
	ok(g.nodes.every((n) => n.path.length === 0), "no edit anchors on a run");
});

check("steplog: the error text rides on the node", () => {
	const g = projectStepLog([{ id: "act", ok: false, error: "Quota exceeded" }]);
	eq(g.nodes[0].run?.error, "Quota exceeded");
});

check("steplog: node ids round-trip back to the raw entry index", () => {
	eq(stepIndexOf("step-3"), 3);
	eq(stepIndexOf("nonsense"), -1);
});

check("isEmptyLoop is true only when nothing is declared", () => {
	ok(isEmptyLoop({}), "empty");
	ok(!isEmptyLoop({ steps: [{ id: "a" }] }), "pattern A");
	ok(!isEmptyLoop({ engine: { module: "m" } }), "pattern B");
});

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export function run(): number {
	// The document round-trip suite runs in the same process — it is the
	// invariant everything else is built on, so it must never be skippable.
	let failed = runDocChecks() + runEditChecks() + runFmChecks() + runXpioChecks() + runImportChecks() + runCycleIdChecks() + runAwaitChecks() + runRunStatusChecks() + runRouteChecks() + runFleetProvChecks() + runChunkChecks() + runSandboxChecks() + runDataLakeChecks() + runDataActivityChecks() + runRunSiteChecks() + runRunImagesChecks() + runFleetResultChecks() + runAskDataChecks() + runRunFilesChecks() + runTableColumnsChecks() + runDataJobsChecks() + runReturnToChecks() + runActivityChecks() + runRunAnswerChecks() + runResearchMapChecks() + runVersionFamilyChecks() + runTimelineChecks() + runEvolutionChecks() + runModelLabelChecks() + runSpaceChecks() + runTreeChecks() + runAppSpecChecks() + runVariantFormChecks() + runVersionFormChecks() + runCompareChecks() + runDashboardChecks() + runMeasureChecks() + runMeasureServiceChecks() + runSetupsChecks() + runServiceStepsChecks() + runComputeChecks() + runPauseChecks() + runProgressDotsChecks() + runCompareSidesChecks() + runRunsListChecks() + runEvidenceChecks() + runSpendChecks() + runPairedChecks() + runDiscardChecks() + runHoldoutChecks() + runRunAgreementChecks() + runRunTablesChecks() + runAppUpdateChecks() + runCollapseToolsChecks() + runRunThroughChecks() + runStorageStatusChecks() + runDockerCacheChecks() + runUsernameChecks() + runPortsChecks() + runVastCreditChecks() + runUserCreditChecks() + runGpuRentalChecks() + runLegacyGpuChecks() + runWorkerJobsChecks() + runFleetApiChecks() + runUsernameApplyChecks() + runSurfaceTableChecks() + runWarehouseStatusChecks() + runTokenHygieneChecks() + runTerminalSignInChecks() + runDataTableChecks() + runR15UiChecks() + runR15UxChecks() + runAppLabelsChecks() + runTerminalsChecks() + runNowStripChecks() + runReposChecks() + runSessionNotesChecks() + runCanvasFrameChecks() + runOwnSavesChecks() + runRunBatchChecks() + runAppRefreshChecks() + runFirstLandingChecks() + runThisInstallChecks() + runFieldBoxNameChecks();
	for (const c of checks) {
		try {
			c.run();
		} catch (e) {
			failed++;
			// eslint-disable-next-line no-console
			console.error(`  ✗ ${c.name}\n      ${(e as Error).message}`);
		}
	}
	return failed;
}

declare const describe: undefined | ((n: string, f: () => void) => void);
declare const it: undefined | ((n: string, f: () => void) => void);

if (typeof describe === "function" && typeof it === "function") {
	describe("workflow core", () => {
		for (const c of checks) it!(c.name, c.run);
	});
} else {
	// The modules suite follows a poll loop (lib/modules runModuleOnce), so it is awaited.
	const failed = run() + (await runModulesChecks()) + (await runClaudeChatChecks()) + runWorkflowShapeChecks() + runStudyVerdictChecks() + runMarketplaceWordsChecks() + runChatGreetingChecks() + runFleetViewChecks() + runSbxRosterChecks() + (await runSbxUsageChecks()) + runSbxCreateChecks() + runSbxHardwareChecks() + runModelColorChecks() + runResearchUsageChecks() + runServiceLineChecks() + runAppServicesChecks() + runAppFolderChecks() + runGitConflictChecks() + runNewAppChecks() + runAppTemplateChecks() + runFormMemoChecks() + runWfInputsChecks() + runMarketServicesChecks() + runStorageWordsChecks() + runRunSkipChecks() + runFleetJobIdChecks() + runSidebarAppsChecks() + runRunDotsChecks() + runRunDetailsChecks() + runRunCancelChecks() + runGoalLandscapeChecks() + runDeletedAppsChecks() + runGuideChecks() + runStageOutChecks() + runSandboxRunsChecks() + runSandboxListChecks();
	const proc = (globalThis as { process?: { exitCode?: number } }).process;
	if (failed > 0) {
		// eslint-disable-next-line no-console
		console.error(`${failed} of ${checks.length + claudeChatCaseCount + docCaseCount + editCaseCount + fmCaseCount + xpioCaseCount + importCaseCount + cycleIdCaseCount + awaitCaseCount + runStatusCaseCount + routeCaseCount + fleetProvCaseCount + chunkCaseCount + sandboxCaseCount + dataLakeCaseCount + dataActivityCaseCount + runSiteCaseCount + runImagesCaseCount + fleetResultCaseCount + askDataCaseCount + runFilesCaseCount + tableColumnsCaseCount + dataJobsCaseCount + returnToCaseCount + activityCaseCount + runAnswerCaseCount + researchMapCaseCount + versionFamilyCaseCount + timelineCaseCount + evolutionCaseCount + modelLabelCaseCount + spaceCaseCount + treeCaseCount + appSpecCaseCount + variantFormCaseCount + versionFormCaseCount + compareCaseCount + dashboardCaseCount + measureCaseCount + measureServiceCaseCount + setupsCaseCount + serviceStepsCaseCount + computeCaseCount + pauseCaseCount + progressDotsCaseCount + compareSidesCaseCount + runsListCaseCount + evidenceCaseCount + spendCaseCount + discardCaseCount + holdoutCaseCount + runAgreementCaseCount + runTablesCaseCount + appUpdateCaseCount + collapseToolsCaseCount + runThroughCaseCount + storageStatusCaseCount + dockerCacheCaseCount + usernameCaseCount + portsCaseCount + vastCreditCaseCount + userCreditCaseCount + gpuRentalCaseCount + legacyGpuCaseCount + workerJobsCaseCount + fleetApiCaseCount + usernameApplyCaseCount + modulesCaseCount + workflowShapeCaseCount + surfaceTableCaseCount + warehouseStatusCaseCount + tokenHygieneCaseCount + terminalSignInCaseCount + pairedCaseCount + studyVerdictCaseCount + marketplaceWordsCaseCount + chatGreetingCaseCount + fleetViewCaseCount + sbxRosterCaseCount + sbxUsageCaseCount + sbxCreateCaseCount + sbxHardwareCaseCount + modelColorCaseCount + researchUsageCaseCount + serviceLineCaseCount + appServicesCaseCount + appFolderCaseCount + gitConflictCaseCount + newAppCaseCount + appTemplateCaseCount + dataTableCaseCount + formMemoCaseCount + wfInputsCaseCount + marketServicesCaseCount + storageWordsCaseCount + runSkipCaseCount + fleetJobIdCaseCount + sidebarAppsCaseCount + runDotsCaseCount + runDetailsCaseCount + runCancelCaseCount + goalLandscapeCaseCount + deletedAppsCaseCount + guideCaseCount + stageOutCaseCount + sandboxRunsCaseCount + sandboxListCaseCount + r15UiCaseCount + r15UxCaseCount + appLabelsCaseCount + terminalsCaseCount + nowStripCaseCount + reposCaseCount + sessionNotesCaseCount + canvasFrameCaseCount + ownSavesCaseCount + runBatchCaseCount + appRefreshCaseCount + firstLandingCaseCount + thisInstallCaseCount + fieldBoxNameCaseCount} case(s) failed`);
		if (proc) proc.exitCode = 1;
	} else {
		// eslint-disable-next-line no-console
		console.log(`workflow core: all ${checks.length + claudeChatCaseCount + docCaseCount + editCaseCount + fmCaseCount + xpioCaseCount + importCaseCount + cycleIdCaseCount + awaitCaseCount + runStatusCaseCount + routeCaseCount + fleetProvCaseCount + chunkCaseCount + sandboxCaseCount + dataLakeCaseCount + dataActivityCaseCount + runSiteCaseCount + runImagesCaseCount + fleetResultCaseCount + askDataCaseCount + runFilesCaseCount + tableColumnsCaseCount + dataJobsCaseCount + returnToCaseCount + activityCaseCount + runAnswerCaseCount + researchMapCaseCount + versionFamilyCaseCount + timelineCaseCount + evolutionCaseCount + modelLabelCaseCount + spaceCaseCount + treeCaseCount + appSpecCaseCount + variantFormCaseCount + versionFormCaseCount + compareCaseCount + dashboardCaseCount + measureCaseCount + measureServiceCaseCount + setupsCaseCount + serviceStepsCaseCount + computeCaseCount + pauseCaseCount + progressDotsCaseCount + compareSidesCaseCount + runsListCaseCount + evidenceCaseCount + spendCaseCount + discardCaseCount + holdoutCaseCount + runAgreementCaseCount + runTablesCaseCount + appUpdateCaseCount + collapseToolsCaseCount + runThroughCaseCount + storageStatusCaseCount + dockerCacheCaseCount + usernameCaseCount + portsCaseCount + vastCreditCaseCount + userCreditCaseCount + gpuRentalCaseCount + legacyGpuCaseCount + workerJobsCaseCount + fleetApiCaseCount + usernameApplyCaseCount + modulesCaseCount + workflowShapeCaseCount + surfaceTableCaseCount + warehouseStatusCaseCount + tokenHygieneCaseCount + terminalSignInCaseCount + pairedCaseCount + studyVerdictCaseCount + marketplaceWordsCaseCount + chatGreetingCaseCount + fleetViewCaseCount + sbxRosterCaseCount + sbxUsageCaseCount + sbxCreateCaseCount + sbxHardwareCaseCount + modelColorCaseCount + researchUsageCaseCount + serviceLineCaseCount + appServicesCaseCount + appFolderCaseCount + gitConflictCaseCount + newAppCaseCount + appTemplateCaseCount + dataTableCaseCount + formMemoCaseCount + wfInputsCaseCount + marketServicesCaseCount + storageWordsCaseCount + runSkipCaseCount + fleetJobIdCaseCount + sidebarAppsCaseCount + runDotsCaseCount + runDetailsCaseCount + runCancelCaseCount + goalLandscapeCaseCount + deletedAppsCaseCount + guideCaseCount + stageOutCaseCount + sandboxRunsCaseCount + sandboxListCaseCount + r15UiCaseCount + r15UxCaseCount + appLabelsCaseCount + terminalsCaseCount + nowStripCaseCount + reposCaseCount + sessionNotesCaseCount + canvasFrameCaseCount + ownSavesCaseCount + runBatchCaseCount + appRefreshCaseCount + firstLandingCaseCount + thisInstallCaseCount + fieldBoxNameCaseCount} cases passed`);
	}
}
