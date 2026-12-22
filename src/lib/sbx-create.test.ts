// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import {
	SBX_CARD_RATE_DEFAULT, SBX_GPU_TEMPLATE, SBX_KEYS_URL, SBX_KEY_REUSED_WORDS, SBX_TOP_UP_PATH, cardRate, gpuBookWords, gpuHourly, gpuPriceWords, sbxRefusalAction, keyPart, lifeAsked, lifeOf, lifeWords, newNonce, sbxCardTypes,
	sbxConnect, sbxCreateBody, sbxDeleteWords, sbxDueWords, sbxErrorWords, sbxIdempotencyKey, sbxIsLive, sbxKeyReused, sbxListErrorWords, sbxNameProblem, sbxNameTaken, sbxShells,
	sbxStateWord, sbxSummary, skippedWords, type SbxGpu,
} from "./sbx-create";
import { ROSTER_FIXTURE, ROSTER_GPU_SIZES } from "./sbx-roster.fixtures";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown, what = "") {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what || "value"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const SBX_KEY_RE = /^[a-z0-9-]{1,255}$/;
const base = { user: "alice", name: "dev", size: "c2m4" as const, idleHours: 1, gpu: "none" as SbxGpu, folders: false, nonce: "n1" };

check("create body: the gateway's labels, a per-submit key, folders optional", () => {
	eq(sbxCreateBody({ ...base, name: " dev ", size: "c4m8", folders: true }), {
		size: "c4m8", class: "interactive", timeout_s: 3600, auto_pause: true,
		metadata: { "lumid.ssh.name": "dev", "lumid.ssh.user": "alice", "lumid.class": "interactive" },
		idempotency_key: "ui-alice-dev-n1",
		mounts: [{ volume: "datasets", optional: true }, { volume: "models", optional: true }, { volume: "home", optional: true }],
	});
});
check("idempotency key: a new submit is a new key (a name re-used after delete is a new box), a retry is the same", () => {
	const a = sbxCreateBody({ ...base, nonce: newNonce(() => 0.1, 1000) }).idempotency_key;
	const b = sbxCreateBody({ ...base, nonce: newNonce(() => 0.7, 2000) }).idempotency_key;
	eq(a === b, false, "two submits of the same name");
	eq(sbxCreateBody({ ...base, nonce: "x9" }).idempotency_key, sbxCreateBody({ ...base, nonce: "x9" }).idempotency_key, "a retry of one submit");
	eq(/ssh-alice-dev$/.test(String(a)), false, "never the old name-only key");
});
check("idempotency key: always inside sbx's alphabet, a username with '_' included", () => {
	for (const user of ["a_b", "Bob", "x__y_", "_", "lumid_e2e_mlsys_student", "a".repeat(40)]) {
		const k = String(sbxCreateBody({ ...base, user, nonce: newNonce() }).idempotency_key);
		eq(SBX_KEY_RE.test(k), true, `key for ${user}: ${k}`);
	}
	eq(sbxIdempotencyKey("lumid_e2e", "dev", "abc"), "ui-lumid-e2e-dev-abc");
	eq([keyPart("a_b"), keyPart("__"), keyPart("A-B")], ["a-b", "x", "a-b"]);
	eq(sbxCreateBody({ ...base, user: "a_b" }).metadata, { "lumid.ssh.name": "dev", "lumid.ssh.user": "a_b", "lumid.class": "interactive" }, "the label keeps the real username");
	eq(/^[a-z0-9]+$/.test(newNonce()), true);
});
check("GPU: the GPU template, the broker's shapes, never auto-pause", () => {
	const g = sbxCreateBody({ ...base, gpu: "slice2", idleHours: 4 });
	eq([g.template, g.gpu, g.auto_pause, g.mounts, g.timeout_s], [SBX_GPU_TEMPLATE, { slices: 2 }, undefined, undefined, 14400]);
	eq(sbxCreateBody({ ...base, gpu: "slice1" }).gpu, { slices: 1 });
	eq(sbxCreateBody({ ...base }).template, undefined, "a CPU box keeps sbx's default template");
});
check("whole card on every card size in the roster: {count:1} on gpu-cuda, priced at the card's own rate", () => {
	const types = sbxCardTypes(ROSTER_GPU_SIZES);
	eq(types.map((t) => [t.label, Math.round(t.memoryMib / 1024), t.units, t.rate]), [
		["RTX 5080", 16, 2, 0.31], ["GPU", 24, 3, 0.31], ["H100 NVL", 94, 11, 3.56], ["H200 NVL", 140, 17, 4.42],
	]);
	for (const t of types) {
		const body = sbxCreateBody({ ...base, gpu: "card1" });
		eq([body.template, body.gpu, body.auto_pause], [SBX_GPU_TEMPLATE, { count: 1 }, undefined], `whole ${t.label}`);
		eq(gpuHourly("card1", t), t.rate, `whole ${t.label} = the card's rate`);
		eq(gpuHourly("slice1", t)! <= t.rate! && gpuHourly("slice2", t)! <= t.rate!, true, `slices of ${t.label} never above the card`);
	}
	const by = Object.fromEntries(types.map((t) => [t.label, t]));
	// The broker's numbers (#120): a mini third $0.124, a 5080 half $0.186, its 2 of 2 = the card's $0.31.
	eq(Number(gpuHourly("slice1", by.GPU)!.toFixed(3)), 0.124);
	eq(Number(gpuHourly("slice1", by["RTX 5080"])!.toFixed(3)), 0.186);
	eq(gpuHourly("slice2", by["RTX 5080"]), 0.31);
	eq(Number(gpuHourly("slice1", by["H200 NVL"])!.toFixed(4)), Number((4.42 * 8192 / 143771 * 1.2).toFixed(4)));
	eq(sbxCardTypes(ROSTER_FIXTURE).every((t) => t.rate === SBX_CARD_RATE_DEFAULT), true, "unnamed cards: the book rate");
	eq([cardRate("NVIDIA H200"), cardRate("nvidia  h100 nvl"), cardRate("NVIDIA GeForce RTX 5080")], [5, 3.56, 0.31]);
});
check("GPU price words: one rate per card it may land on, whole = the card", () => {
	const w = gpuPriceWords("card1", sbxCardTypes(ROSTER_GPU_SIZES));
	eq(w.startsWith("A whole card, at the card's own rate: $0.31/h on RTX 5080 (16 GB)"), true, w);
	eq(w.includes("$4.42/h on H200 NVL (140 GB)") && w.includes("$3.56/h on H100 NVL (94 GB)"), true, w);
	eq(gpuPriceWords("none", []), "");
	eq(gpuPriceWords("slice1", []), "No GPU server is taking new boxes right now.");
	eq(sbxCardTypes(ROSTER_FIXTURE).length, 1, "lost s0 and cordoned servers are not offered");
});
check("GPU price words without the roster (it is admin-only): the price book, never \"no GPU server\"", () => {
	const whole = gpuPriceWords("card1", null);
	eq(whole, gpuBookWords("card1"));
	eq(whole, "A whole card is $0.31/h on the standard cards; H100 80GB $2.39, H100 NVL $3.56, H200 NVL $4.42 per hour. " +
		"You pay the rate of the card it lands on, per minute, on top of the CPU.");
	const slice = gpuPriceWords("slice2", null);
	eq(slice.startsWith("A slice is the card's rate times its share of the card's memory, plus 20%, never more than the whole card. A whole card is $0.31/h"), true, slice);
	eq([gpuPriceWords("none", null), slice.includes("No GPU server"), /GB10|395/.test(whole + slice)], ["", false, false]);
});
check("an unnamed card of 78 GiB or more: price unavailable, never the small cards' $0.31", () => {
	eq([cardRate("", 95830), cardRate("", 24465), cardRate("", 78 * 1024 - 1), cardRate("NVIDIA H100 NVL", 95830), cardRate("Some New Card", 95830)],
		[null, 0.31, 0.31, 3.56, 0.31]);
	const big = { product: "", label: "GPU", memoryMib: 95830, units: 11, rate: cardRate("", 95830), wholeFree: true, hosts: ["h9"] };
	eq([gpuHourly("card1", big), gpuHourly("slice1", big), gpuHourly("none", big)], [null, null, 0]);
	const w = gpuPriceWords("card1", [...sbxCardTypes(ROSTER_GPU_SIZES), big]);
	eq(w.includes("price unavailable on GPU (94 GB)") && !w.includes("$0.31/h on GPU (94 GB)"), true, w);
	eq(w.includes("$0.31/h on RTX 5080 (16 GB)"), true, w);
});
check("names: one of your live boxes already has it", () => {
	const list = [
		{ id: "sbx_1", state: "running", metadata: { "lumid.ssh.name": "dev" } },
		{ id: "sbx_2", state: "paused", metadata: { "lumid.ssh.name": "nap" } },
		{ id: "sbx_3", state: "killed", metadata: { "lumid.ssh.name": "old" } },
		{ id: "sbx_4", state: "creating", metadata: { "lumid.ssh.name": "new" } },
	];
	eq(sbxNameTaken("dev", list), "You already have a sandbox named dev. Pick another name, or delete that one first.");
	eq([sbxNameTaken(" nap ", list) !== null, sbxNameTaken("new", list) !== null], [true, true], "paused and starting boxes keep their name");
	eq([sbxNameTaken("old", list), sbxNameTaken("other", list), sbxNameTaken("dev", null), sbxNameTaken("", list)], [null, null, null, null]);
});
check("a lost answer: the key's 409 names its ended box; a fresh press is a new create", () => {
	const body = { code: "idempotency_key_reused", detail: "idempotency key already used by sandbox sbx_9f (killed)", status: 409 };
	eq(sbxKeyReused(409, body), { id: "sbx_9f", state: "killed" });
	eq(sbxKeyReused(409, { message: "idempotency key already used by sandbox sbx_1 (ended)" }), { id: "sbx_1", state: "ended" });
	eq([sbxKeyReused(409, { code: "create_in_progress", detail: "a create with this idempotency key is still in progress" }), sbxKeyReused(400, body)], [null, null]);
	eq(sbxErrorWords(409, body), SBX_KEY_REUSED_WORDS);
	eq(sbxErrorWords(409, { code: "create_in_progress" }), "The sandbox service is still making your last request. Wait a moment, then look at the list below.");
});
check("names: the gateway's rule, said in words", () => {
	eq([sbxNameProblem("dev"), sbxNameProblem("a-1")], [null, null]);
	eq(sbxNameProblem(""), "Give it a name.");
	eq(sbxNameProblem("Dev"), "A lowercase letter first, then lowercase letters, digits and '-'.");
	eq(sbxNameProblem("1dev") !== null, true);
	eq(sbxNameProblem("a".repeat(21)), "At most 20 characters.");
});
check("life: pauses only without a mounted folder; the home folder is kept only when mounted", () => {
	eq(lifeAsked({ gpu: "none", folders: false }), { gpu: false, pauses: true, homeKept: false });
	eq(lifeAsked({ gpu: "none", folders: true }), { gpu: false, pauses: null, homeKept: null });
	eq(lifeAsked({ gpu: "card1", folders: false }), { gpu: true, pauses: false, homeKept: false });
	eq(lifeOf({ auto_pause: false, mounted: [{ volume: "home", kind: "home" }, { volume: "datasets" }] }), { gpu: false, pauses: false, homeKept: true });
	eq(lifeOf({ auto_pause: false, mounted: [{ volume: "datasets" }] }), { gpu: false, pauses: false, homeKept: false }, "home skipped");
	eq(lifeOf({ auto_pause: true, mounted: [] }), { gpu: false, pauses: true, homeKept: false });
	eq(lifeOf({ state: "paused" }), { gpu: false, pauses: true, homeKept: null });
	eq(lifeOf({ template: "gpu-cuda", mounted: [] }), { gpu: true, pauses: false, homeKept: false });
	eq(lifeOf({}), { gpu: false, pauses: null, homeKept: null });
	eq(lifeWords({ gpu: false, pauses: false, homeKept: false }, 4),
		"It is deleted after 4 h with nobody connected (a box with folders mounted cannot pause); its 500 MB /home/sandbox is deleted with it.");
	eq(lifeWords({ gpu: false, pauses: true, homeKept: false }, 1).startsWith("It pauses after 1 h with nobody connected"), true);
});
check("summary: never promises a pause or a kept home it may not get", () => {
	const s = sbxSummary({ size: "c2m4", idleHours: 1, gpu: "none", folders: true });
	eq(s.startsWith("A sandbox with 2 vCPU and 4 GiB, asking for /datasets, /models and your home folder. After 1 h with nobody connected it pauses if no folder was mounted, else it is deleted"), true, s);
	eq(s.includes("your home folder is kept if it is mounted; otherwise the box's own 500 MB /home/sandbox is deleted with it"), true, s);
	eq(sbxSummary({ size: "c8m16", idleHours: 8, gpu: "slice1", folders: false }).includes("and 1 slice of GPU. It is deleted after 8 h with nobody connected (a GPU box cannot pause)"), true);
	eq(sbxSummary({ size: "c2m4", idleHours: 1, gpu: "none", folders: false }).includes("It pauses after 1 h"), true);
});
check("delete confirmation: from what the box mounted", () => {
	eq(sbxDeleteWords("dev", { gpu: false, pauses: false, homeKept: true }), 'Delete sandbox "dev"?\n\nEverything on its own disk goes with it. Your home folder (/home/sandbox) is kept.');
	eq(sbxDeleteWords("dev", { gpu: false, pauses: true, homeKept: false }).endsWith("Its 500 MB /home/sandbox is deleted with it: copy out what you need first."), true);
	eq(sbxDeleteWords("dev", { gpu: false, pauses: null, homeKept: null }).includes("kept only if this box mounted it"), true);
});
check("the due cell: an idle limit, said as pause or delete", () => {
	const now = Date.parse("2026-12-22T10:00:00Z");
	eq(sbxDueWords({ gpu: false, pauses: true, homeKept: false }, now + 3 * 3600_000 + 60_000, now), "pauses if idle 3h");
	eq(sbxDueWords({ gpu: false, pauses: false, homeKept: true }, now + 20 * 60_000, now), "deleted if idle 20m");
	eq(sbxDueWords({ gpu: true, pauses: false, homeKept: null }, now + 3600_000, now), "deleted if idle 1h");
	eq(sbxDueWords({ gpu: false, pauses: null, homeKept: null }, now + 3600_000, now), "idle limit in 1h");
	eq(sbxDueWords({ gpu: false, pauses: true, homeKept: null }, null, now), "—");
});
check("errors: plain words, never a pattern or a code", () => {
	eq(sbxErrorWords(400, { message: "idempotency_key must match ^[a-z0-9-]{1,255}$" }), "The sandbox service refused this request (HTTP 400).");
	eq(sbxErrorWords(400, { code: "bad_request", message: "gpu: at most one card per sandbox" }), "gpu: at most one card per sandbox");
	// The GPU allowlist refusal, as lumid-broker #127 words it and as the older broker did: never "internal accounts".
	const gpuList = "This account is not on the GPU allowlist, so it cannot make a GPU sandbox. Choose No GPU to make a CPU sandbox.";
	eq(sbxErrorWords(403, { code: "not_allowlisted", detail: "this account is not on the GPU allowlist" }), gpuList);
	eq(sbxErrorWords(403, { code: "not_allowlisted", message: "GPU sandboxes are internal; this account is not on the GPU allowlist" }), gpuList);
	eq(sbxErrorWords(403, { code: "not_allowlisted", detail: "sandboxes are in a closed preview; this account is not on the allowlist" }),
		"This account is not on the sandbox service's list, so it cannot make sandboxes here. Ask an admin to add it.");
	eq(/internal account|closed preview/i.test(sbxErrorWords(403, { code: "not_allowlisted", detail: "this account is not on the GPU allowlist" })), false);
	eq(sbxRefusalAction(403, { code: "not_allowlisted", detail: "this account is not on the GPU allowlist" }), null);
	// identity's own `internal` (sbx did not answer) is not the GPU allowlist.
	eq(sbxErrorWords(502, { code: "internal", message: "internal error" }), "The sandbox service had a problem (HTTP 502). Press Create again: it will not make a second box.");
	eq(sbxErrorWords(502, { error: "internal" }).includes("GPU"), false);
	eq(sbxErrorWords(500, { code: "internal", detail: "internal error" }).includes("GPU"), false);
	eq(sbxErrorWords(429, { code: "live_sandbox_cap", detail: "at most 5 live sandboxes per account; kill one first" }),
		"You already have 5 live sandboxes, the most one account may have. Delete one, then try again.");
	eq(sbxErrorWords(503, {}), "No server has room for this sandbox right now. Try again in a little while, or pick a smaller size.");
	eq(sbxErrorWords(409, {}).includes("already exists"), false, "a 409 is never \"name taken\" any more");
	eq(sbxListErrorWords(503), "Your sandboxes on the sandbox service could not be read (HTTP 503). They are not gone: this page tries again every 20 s.");
	eq(sbxListErrorWords(null).includes("GB10"), false);
	eq(skippedWords([{ volume: "models", reason: "not_granted" }, { volume: "x", reason: "odd" }]), ["models: not granted to your account", "x: not mounted"]);
	eq(skippedWords(null), []);
	eq(sbxConnect("dev"), "ssh -t -p 8443 gw@lum.id 'ctl enter sbx/dev'");
});
check("admission refusals: what happened and what to do (balance, key budget, key cap, account cap)", () => {
	// lumid-broker internal/sbx/metering/admit.go, through identity (402 for funds and budget; cap_exceeded is unmapped there: 400).
	const funds = { code: "insufficient_funds", detail: "add credit: a sandbox sets aside about 15 minutes of use ($0.0775)" };
	eq(sbxErrorWords(402, funds), "Your balance cannot cover what a new sandbox sets aside when it starts ($0.08). Top up your balance, then try again.");
	eq(sbxErrorWords(402, funds, { gpu: true }), "Your balance cannot cover what a new sandbox sets aside when it starts ($0.08). " +
		"A GPU sets aside more: its price is counted at the dearest card it could land on. Top up your balance, then try again.");
	eq(sbxErrorWords(402, {}), "Your balance cannot cover what a new sandbox sets aside when it starts. Top up your balance, then try again.");
	eq(sbxRefusalAction(402, funds), { label: "Top up", href: SBX_TOP_UP_PATH, external: false });
	const keyBudget = "Your \"lum.id / Claude Code\" key has used its budget, so it cannot pay for a new sandbox. Raise the key's budget on runmesh.ai, then try again.";
	eq(sbxErrorWords(402, { code: "budget_exceeded", detail: "this key's remaining sandbox budget can't cover a sandbox's hold" }), keyBudget);
	eq(sbxErrorWords(402, { code: "budget_exceeded", detail: "the key \"lum.id / Claude Code\" has used its budget; raise it at runmesh.ai/console/keys" }), keyBudget);
	eq(sbxRefusalAction(402, { code: "budget_exceeded" }), { label: "Your keys on runmesh.ai", href: SBX_KEYS_URL, external: true });
	const keyCap = { code: "cap_exceeded", detail: "this would take this key over its hourly cap" };
	eq(sbxErrorWords(400, keyCap), "This sandbox would take your \"lum.id / Claude Code\" key over its hourly cap. Raise the key's hourly cap on runmesh.ai, or delete a sandbox you no longer use.");
	eq(sbxErrorWords(409, keyCap).includes("still making your last request"), false, "a cap refusal is never \"still making\"");
	eq(sbxRefusalAction(400, keyCap)?.href, SBX_KEYS_URL);
	const acctCap = { code: "cap_exceeded", detail: "this would take you over your hourly spending cap" };
	eq(sbxErrorWords(400, acctCap), "This sandbox would take your account over its hourly spending cap. Delete a sandbox you no longer use, then try again.");
	eq(sbxRefusalAction(400, acctCap), null);
	eq([sbxRefusalAction(401, funds), sbxRefusalAction(503, {}), sbxRefusalAction(429, { code: "live_sandbox_cap" })], [null, null, null]);
});
check("list rows: own sbx boxes, legacy ones left to their site, API-made ones without a connect command", () => {
	const rows = sbxShells([
		{ id: "sbx_1", state: "running", vcpu: 2, mem_mib: 4096, end_at: "2026-12-22T10:00:00Z", metadata: { "lumid.ssh.name": "dev", "lumid.ssh.user": "alice" } },
		{ id: "sbx_2", state: "paused", metadata: { "lumid.ssh.name": "old", "lumid.ssh.user": "alice" } },
		{ id: "sbx_3", state: "running", ssh: { site: "office", name: "sbx-0123456789abcdef" } },
		{ id: "sbx_4", state: "creating", size: "c2m4", metadata: { purpose: "ci" } },
	], "alice", { sbx_1: { auto_pause: false, mounted: [{ volume: "home", kind: "home" }] } });
	eq(rows.map((r) => [r.key, r.site, r.kind, r.name, r.state, r.connect, r.sbxId]), [
		["sbx:sbx_1", "sbx", "sbx", "dev", "Running", "ssh -t -p 8443 gw@lum.id 'ctl enter sbx/dev'", "sbx_1"],
		["sbx:sbx_2", "sbx", "sbx", "old", "Paused", "ssh -t -p 8443 gw@lum.id 'ctl enter sbx/old'", "sbx_2"],
		["sbx:sbx_4", "sbx", "sbx", "sbx_4", "Pending", null, "sbx_4"],
	]);
	eq(rows.map((r) => r.sbxLife), [
		{ gpu: false, pauses: false, homeKept: true }, { gpu: false, pauses: true, homeKept: null }, { gpu: false, pauses: null, homeKept: null },
	], "what this browser kept from create, else what the state says, else unknown");
	eq(rows[0].expiresAt, Date.parse("2026-12-22T10:00:00Z"));
	eq(rows[0].detail, "2 vCPU · 4 GiB");
	eq(rows[1].detail, "paused, wakes when you connect");
	eq(rows[2].detail, "c2m4 · made through the API");
	eq(sbxShells([{ id: "x", metadata: { "lumid.ssh.name": "dev", "lumid.ssh.user": "bob" } }], "alice")[0].connect, null, "another username's label: the gateway would not find it");
});
check("states", () => {
	eq(["running", "paused", "creating", "killed", "failed", undefined].map(sbxStateWord), ["Running", "Paused", "Pending", "Ended", "Failed", "Unknown"]);
	eq(["Running", "Paused", "Pending", "Ended"].map(sbxIsLive), [true, true, true, false]);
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
