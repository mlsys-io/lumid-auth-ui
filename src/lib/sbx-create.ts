// sbx-create -- the Sandboxes page's New sandbox, on the sandbox service (sbx) only (operator 2026-12-22: "all our mini,
// luyao, and s0 machines will only use new sandbox service"). The old per-site create (sandbox-control at home, office
// and NUS) is frozen server-side; whole GB10 / AMD 395 machines keep their sbx legacy path (lib/legacy-gpu.ts).
//
// A box made here is the same box `ctl new sbx/NAME` makes over SSH: same metadata (lumid.ssh.name / .user / lumid.class),
// same idempotency key, same sizes. So `ctl enter sbx/NAME` finds it, and `ctl new sbx/NAME` afterwards answers "you
// already have one" instead of making a second (lumid-broker internal/sbx/sshgw/session.go createBox).
// Pure and tested (sbx-create.test.ts).
import type { ComputeShell } from "../api/sandboxes";
import type { SbxSandbox } from "./legacy-gpu";

export const SBX_SITE = "sbx";

/** The gateway's sizes (sshgw sizeName): 2 vCPU with 4 GiB, 4 with 8, 8 with 16. */
export const SBX_SIZES = [
	{ size: "c2m4", vcpu: 2, memGi: 4 },
	{ size: "c4m8", vcpu: 4, memGi: 8 },
	{ size: "c8m16", vcpu: 8, memGi: 16 },
] as const;
export type SbxSize = (typeof SBX_SIZES)[number]["size"];

/** A CPU box pauses after this long with nobody connected (and wakes on the next `ctl enter`). */
export const SBX_IDLE_HOURS = [1, 4, 8] as const;

/** The site folders a box asks for, optional each (the box starts without one it may not have, and says which). */
export const SBX_FOLDERS = [
	{ volume: "datasets", path: "/datasets", words: "shared datasets, read-only" },
	{ volume: "models", path: "/models", words: "shared model weights, read-only" },
	{ volume: "home", path: "/home/sandbox", words: "your home, kept between boxes (your old home appears at /home/<old username>)" },
] as const;

/** GPU, for admins only (sbx rents GPUs to internal accounts only, ADR 0052): none, 8 GB slices, or one whole card. */
export type SbxGpu = "none" | "slice1" | "slice2" | "card1";
export const SBX_GPU_CHOICES: { value: SbxGpu; label: string; detail: string }[] = [
	{ value: "none", label: "No GPU", detail: "CPU only" },
	{ value: "slice1", label: "1 slice", detail: "8 GB of a card" },
	{ value: "slice2", label: "2 slices", detail: "16 GB of a card" },
	{ value: "card1", label: "1 whole card", detail: "yours alone" },
];

/** Same rule as the gateway and sandbox-control: a letter, then letters, digits and '-', 20 at most. */
export const SBX_NAME_RE = /^[a-z][a-z0-9-]{0,19}$/;
export function sbxNameProblem(name: string): string | null {
	const n = name.trim();
	if (!n) return "Give it a name.";
	if (SBX_NAME_RE.test(n)) return null;
	if (n.length > 20) return "At most 20 characters.";
	return "A lowercase letter first, then lowercase letters, digits and '-'.";
}

/** How to get in: the same front door as every other box. */
export function sbxConnect(name: string): string {
	return `ssh -t -p 8443 gw@lum.id 'ctl enter ${SBX_SITE}/${name}'`;
}

export interface SbxCreateInput {
	/** The lum.id username (the gateway's --as user). */
	user: string;
	name: string;
	size: SbxSize;
	idleHours: number;
	gpu: SbxGpu;
	folders: boolean;
}

/** The native create (identity POST /api/v1/me/sbx/sandboxes → the broker's sandbox_create → sbx-api NativeCreate). */
export function sbxCreateBody(o: SbxCreateInput): Record<string, unknown> {
	const name = o.name.trim();
	const gpu = o.gpu === "none" ? null : o.gpu === "card1" ? { count: 1 } : { slices: o.gpu === "slice2" ? 2 : 1 };
	return {
		size: o.size,
		class: "interactive",
		timeout_s: Math.round(o.idleHours * 3600),
		// A GPU box can only be killed, never paused: its timeout is a deadline, not an idle time.
		...(gpu ? { gpu } : { auto_pause: true }),
		metadata: { "lumid.ssh.name": name, "lumid.ssh.user": o.user, "lumid.class": "interactive" },
		idempotency_key: `ssh-${o.user}-${name}`,
		...(o.folders ? { mounts: SBX_FOLDERS.map((f) => ({ volume: f.volume, optional: true })) } : {}),
	};
}

/** The line beside Create: what you are about to make. */
export function sbxSummary(o: Pick<SbxCreateInput, "size" | "idleHours" | "gpu" | "folders">): string {
	const s = SBX_SIZES.find((x) => x.size === o.size) ?? SBX_SIZES[0];
	const gpu = SBX_GPU_CHOICES.find((g) => g.value === o.gpu);
	const life = o.gpu === "none"
		? `pauses after ${o.idleHours} h with nobody connected and wakes when you connect again (a paused box is kept for days)`
		: `stops after ${o.idleHours} h (a GPU box cannot pause)`;
	return `A sandbox with ${s.vcpu} vCPU and ${s.memGi} GiB${o.gpu !== "none" && gpu ? ` and ${gpu.label} of GPU` : ""}` +
		`${o.folders ? ", with /datasets, /models and your home" : ""}; it ${life}. Billed per minute while it runs.`;
}

const SKIP_WORDS: Record<string, string> = {
	not_granted: "not granted to your account",
	not_mapped: "no folder of yours there yet",
	not_on_site: "not at the machine it landed on",
	unavailable: "unavailable right now",
};
/** One line per folder the box did not get (never silently). */
export function skippedWords(skipped: { volume?: string; reason?: string }[] | null | undefined): string[] {
	return (skipped ?? []).map((k) => `${k.volume ?? "a folder"}: ${SKIP_WORDS[k.reason ?? ""] ?? "not mounted"}`);
}

/** sbx's state, in the page's words (StatePill tones Running / Pending / Terminating / Failed). */
export function sbxStateWord(state: string | undefined): string {
	switch ((state ?? "").toLowerCase()) {
		case "running": return "Running";
		case "paused": return "Paused";
		case "creating": case "pending": case "starting": case "resuming": return "Pending";
		case "killing": case "pausing": return "Terminating";
		case "failed": case "error": return "Failed";
		case "killed": case "ended": return "Ended";
		default: return state || "Unknown";
	}
}

/** Still yours to connect to: running, starting or paused (a paused box wakes on enter). */
export function sbxIsLive(state: string): boolean {
	return state === "Running" || state === "Pending" || state === "Paused";
}

function epochMs(v: string | number | null | undefined): number | null {
	if (v == null || v === "") return null;
	if (typeof v === "number") return v > 1e12 ? v : v * 1000;
	const t = Date.parse(v);
	return Number.isNaN(t) ? null : t;
}

/** The person's own sbx sandboxes as rows of the page's list. A GB10 / AMD 395 box (it carries `ssh`: it runs at an old
 *  site) is left out: it is already listed under its own site. A box made outside SSH (the API, MCP) has no ssh name;
 *  it is listed under its id with no connect command. `user` = the lum.id username (null while unknown). */
export function sbxShells(list: SbxSandbox[], user: string | null): ComputeShell[] {
	return list.filter((s) => !s.ssh).map((s) => {
		const md = s.metadata ?? {};
		const sshName = md["lumid.ssh.name"] ?? "";
		const viaGateway = !!sshName && (!user || md["lumid.ssh.user"] === user);
		const state = sbxStateWord(s.state);
		const size = s.vcpu ? `${s.vcpu} vCPU${s.mem_mib ? ` · ${Math.round(s.mem_mib / 1024)} GiB` : ""}` : s.size ?? "";
		return {
			key: `${SBX_SITE}:${s.id}`,
			site: SBX_SITE,
			kind: "sbx" as const,
			name: sshName || md.name || s.id,
			state,
			connect: viaGateway ? sbxConnect(sshName) : null,
			expiresAt: epochMs(s.end_at),
			owner: null,
			detail: [size, state === "Paused" ? "paused, wakes when you connect" : "", viaGateway ? "" : "made through the API"].filter(Boolean).join(" · ") || null,
			gpu: null,
			node: null,
			sbxId: s.id,
		};
	});
}
