import { notStartedReason, skipKind, skipSentence, SKIP_LABEL } from "./run-skip";
import { runAnswer } from "./run-answer";
import { cycleStatus } from "./runStatus";
import { didntRun, groupActivity } from "./activity";
import { runRowDetail } from "./runs-list";
import type { MeCycleDetail, MeRunRow } from "@/api/me";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	const a = JSON.stringify(actual), e = JSON.stringify(expected);
	if (a !== e) throw new Error(`${what ? what + ": " : ""}expected ${e}, got ${a}`);
}

const WORDS = "Not started: your apps use 21.3 of 20 GB (measured 2 h ago). Empty trash or remove old runs in Manage.";

check("a skip is told by its outcome, its reason code or identity's words", () => {
	eq(skipKind("skipped_storage"), "storage");
	eq(skipKind("quota_exceeded_storage"), "storage");
	eq(skipKind(WORDS), "storage", "the refusal sentence alone");
	eq(skipKind("skipped_memory"), "memory");
	eq(skipKind("memory_wait"), "memory", "the scheduler's journal reason");
	eq(skipKind(undefined, null, "", "ran", WORDS), "storage", "the first value that says one");
	eq(skipKind("ran", "Server error (HTTP 500)", "Not started yet"), null, "nothing else is a skip");
	eq(skipKind(42, {}), null);
});

check("skipped words: the label, then the reason word for word", () => {
	eq(SKIP_LABEL.storage, "Skipped: storage full");
	eq(skipSentence("storage", "skipped_storage", WORDS), WORDS, "a code is passed over for the words");
	eq(skipSentence("storage", "skipped_storage").startsWith("Your apps are at or over your storage quota"), true, "no words: the kind's own");
	eq(skipSentence("memory", "waited 10 min for memory; 2 of your runs held it"), "Waited 10 min for memory; 2 of your runs held it");
});

check("the run page: a storage skip is 'Skipped: storage full' with the reason, never 'Failed'", () => {
	const d = { app: "a", loop: "w", ts: "20261211T010000Z", ok: false,
		summary: { ok: false, status: "skipped", outcome: "skipped_storage", error: WORDS, skipped: true } } as unknown as MeCycleDetail;
	const a = runAnswer(d);
	eq([a.tone, a.headline, a.sentence, a.skip], ["not_run", "Skipped: storage full", WORDS, "storage"]);
	const m = runAnswer({ ...d, summary: { ok: false, outcome: "skipped_memory", error: "waited 10 min for memory" } } as unknown as MeCycleDetail);
	eq([m.headline, m.sentence], ["Skipped: no memory free", "Waited 10 min for memory"]);
	eq(runAnswer({ ...d, summary: { ok: false, error: "Server error (HTTP 500)" } } as unknown as MeCycleDetail).tone, "failed", "a real failure stays one");
	eq(cycleStatus({ ok: false, outcome: "skipped", raw: a.headline }), { status: "skipped", raw: "Skipped: storage full" }, "the chip says skipped");
});

check("run rows: a storage skip didn't run, even when its row says failed", () => {
	const row = (state: MeRunRow["state"], reason: string, at: number): MeRunRow => ({ run_id: `scheduled:a:w:${at}`, workflow_slug: "a:w", kind: "scheduled", name: "w", app: "a", state, started_at: at, reason });
	eq(didntRun(row("failed", WORDS, 1)), true);
	eq(didntRun(row("skipped", "skipped_storage", 1)), true);
	eq(didntRun(row("failed", "Server error (HTTP 500)", 1)), false);
	eq(runRowDetail(row("failed", WORDS, 1)), `Skipped: storage full — ${WORDS}`);
	eq(runRowDetail(row("skipped", "skipped_storage", 1)), "Skipped: storage full");
	// A skip doesn't extend a failing streak: fail, skip(storage), fail = 2 failures.
	const g = groupActivity([row("failed", "boom", 300), row("failed", WORDS, 200), row("failed", "boom", 100)]);
	const wf = g.apps[0]?.workflows[0];
	eq(wf?.failing?.count, 2);
});

check("Run now refused (409 storage, 429 too often): the reason is the message", () => {
	eq(notStartedReason({ ret_code: 1409, message: "x", data: { status: "not_started", reason: WORDS, storage: true } }), WORDS);
	eq(notStartedReason({ data: { status: "not_started", reason: "Too many presses: wait 40 s", retry_after: 40 } }), "Too many presses: wait 40 s");
	eq(notStartedReason({ data: { status: "queued" } }), null);
	eq(notStartedReason({ data: { status: "not_started", reason: "  " } }), null);
	eq(notStartedReason(null), null);
	eq(notStartedReason("too many requests"), null);
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`  ✗ run-skip: ${c.name}\n    ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
