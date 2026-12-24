// GB10 and AMD 395 boxes are rented through the sbx front door (identity `/api/v1/me/sbx/sandboxes`)
// instead of each site's old sandbox-control. They are whole-machine rentals with a fixed hourly price.
// Everything the Sandboxes page says or sends for them comes from here, so the rates live in ONE place
// and the words are tested (src/lib/legacy-gpu.test.ts, run by scripts/test-workflow.mjs).

export const AMD_395_SITE = "amd";
export const GB10_SITE = "office";

export type LegacyGpuKind = "gb10" | "amd395";

export interface LegacyGpuRate {
	kind: LegacyGpuKind;
	/** What the person calls it. */
	label: string;
	/** The GPU product name sbx knows it by. */
	product: string;
	/** US dollars per hour, the whole machine. */
	perHour: number;
}

/** The rates. Change them here only. */
export const LEGACY_GPU_RATES: Record<LegacyGpuKind, LegacyGpuRate> = {
	gb10: { kind: "gb10", label: "GB10", product: "GB10", perHour: 0.6 },
	amd395: { kind: "amd395", label: "AMD 395", product: "AMD Radeon 8060S", perHour: 0.5 },
};

/** The longest rental sbx accepts. */
export const LEGACY_MAX_HOURS = 24;

/** Which whole-machine rental a request is, or null for every other box (those keep the site's own path). */
export function legacyGpuKind(site: string, product: string | null | undefined): LegacyGpuKind | null {
	if (site === AMD_395_SITE) return "amd395";
	if (site === GB10_SITE && /GB10/i.test(product ?? "")) return "gb10";
	return null;
}

export function isLegacyGpuTarget(site: string, product: string | null | undefined): boolean {
	return legacyGpuKind(site, product) !== null;
}

export function legacyGpuRate(site: string, product: string | null | undefined): LegacyGpuRate | null {
	const k = legacyGpuKind(site, product);
	return k ? LEGACY_GPU_RATES[k] : null;
}

export function money(usd: number): string {
	return `$${usd.toFixed(2)}`;
}

/** The price said before create: the rate, what the stay costs at most, and the terms. */
export function legacyPriceWords(rate: LegacyGpuRate, hours: number): string {
	const h = Math.min(Math.max(hours, 0), LEGACY_MAX_HOURS);
	return `${rate.label}: ${money(rate.perHour)} per hour for the whole machine, billed per second. ` +
		`${h} h at most ${money(rate.perHour * h)}. The price is fixed when you create the box, there are no refunds, ` +
		`and your balance is checked first.`;
}

/** Why the usual options are not offered for these two (one line). */
export const LEGACY_OPTIONS_NOTE =
	"Whole-machine rental: no slices, sizes, Docker, image, data or public-port options for this one.";

export interface SbxCreateBody {
	gpu: { count: 1; product: string };
	/** Seconds. */
	timeout: number;
	metadata: { name: string };
	idempotency_key?: string;
}

/** The sbx create JSON for one of the two; null when the request is not one of them. */
export function createBodyFor(o: {
	site: string; product: string | null | undefined; name: string; ttlHours: number; idempotencyKey?: string;
}): SbxCreateBody | null {
	const rate = legacyGpuRate(o.site, o.product);
	if (!rate) return null;
	const hours = Number.isFinite(o.ttlHours) ? o.ttlHours : 1;
	const timeout = Math.min(LEGACY_MAX_HOURS * 3600, Math.max(60, Math.round(hours * 3600)));
	return {
		gpu: { count: 1, product: rate.product },
		timeout,
		metadata: { name: o.name.trim() },
		...(o.idempotencyKey ? { idempotency_key: o.idempotencyKey } : {}),
	};
}

/** The part of an sbx sandbox this page reads. */
export interface SbxSandbox {
	id: string;
	state?: string;
	/** "cpu" or "gpu" (sbx's list says so). */
	kind?: string;
	ssh?: { site?: string; name?: string; command?: string } | null;
	node_id?: string | null;
	end_at?: string | number | null;
	/** String labels; a box made over SSH (or by the Sandboxes page) carries lumid.ssh.name / lumid.ssh.user. */
	metadata?: Record<string, string> | null;
	size?: string;
	vcpu?: number;
	mem_mib?: number;
	/** Create only: optional folders the box did not get, and why. */
	skipped_mounts?: { volume?: string; reason?: string }[] | null;
	/** Where the account's old home is mounted, when it is. */
	home_dir?: string;
	/** Create (and get): the site folders the box mounts (ADR 0057); absent from a list answer. */
	mounted?: { volume?: string; kind?: string }[] | null;
	/** Create only: the box pauses at its idle time instead of being deleted. sbx drops it when any folder is mounted. */
	auto_pause?: boolean;
	/** The sbx template it runs ("base", "gpu-cuda"). */
	template?: string;
}

/** The ssh command out of a create answer, or null. */
export function sshCommandOf(s: unknown): string | null {
	const c = (s as SbxSandbox | null | undefined)?.ssh?.command;
	return typeof c === "string" && c.trim() ? c.trim() : null;
}

/** A box on the page's list named like the broker's legacy-site boxes ("sbx-" and 16 base36, lumid-broker
 *  internal/sbx/legacysite/mapping.go) is an sbx box: it is killed through sbx. A person's own "sbx-dev" is not. */
export function isSbxBox(name: string): boolean {
	return /^sbx-[a-z0-9]{16}$/.test(name);
}

/** The sbx id of a listed box, by id, ssh name or box name; null when none matches (never a guess). */
export function sbxIdFor(name: string, list: SbxSandbox[]): string | null {
	const hit = list.find((s) => s.id === name)
		?? list.find((s) => s.ssh?.name === name)
		?? list.find((s) => s.metadata?.name === name);
	return hit?.id ?? null;
}

const looksLikeCode = (s: string) => /^[a-z0-9_.:-]+$/i.test(s.trim()) && !/\s/.test(s.trim());

/**
 * A refusal in plain words. `status` is the HTTP status; `body` the answer's JSON (code, message, detail).
 * A raw code never reaches the screen.
 */
export function errorWords(status: number, body: unknown): string {
	const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	const str = (v: unknown) => (typeof v === "string" ? v : "");
	const code = `${str(o.code)} ${str(o.error)}`.toLowerCase();
	const msg = str(o.message) || str(o.detail);
	const hay = `${code} ${msg.toLowerCase()}`;
	if (status === 401) return "You are signed out. Sign in again and retry.";
	if (status === 402 || /balance|budget|insufficient|credit|funds/.test(hay)) {
		return "Your balance is too low for this rental. Add credit or choose a shorter time, then try again.";
	}
	if (status === 403 || /not.?allowed|forbidden|permission/.test(hay)) {
		return "This account is not allowed to rent this machine.";
	}
	if (/capacity|no.?node|unavailable|no.?free|sold.?out/.test(hay) || status === 503) {
		return "No machine of this kind is free right now. Try again in a little while.";
	}
	if (status === 409 || /exist|conflict|taken|duplicate/.test(hay)) {
		return "A box with that name already exists. Choose another name.";
	}
	if (status === 429) return "Too many requests. Wait a moment and try again.";
	if (msg && !looksLikeCode(msg)) return msg;
	return `Could not create the sandbox (HTTP ${status || "error"}).`;
}
