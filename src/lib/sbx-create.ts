// sbx-create -- the Sandboxes page's New sandbox on the sandbox service (sbx). It sits beside the old per-site form
// (sandbox-control at home, office and NUS), which stays until a site's list answers `create.frozen: true`
// (operator 2026-12-22: "all our mini, luyao, and s0 machines will only use new sandbox service", and "don't lose any
// feature" until the freeze is live). Whole GB10 / AMD 395 machines keep their sbx legacy path (lib/legacy-gpu.ts).
//
// A box made here carries the SSH gateway's metadata (lumid.ssh.name / .user / lumid.class) and its sizes, so
// `ctl enter sbx/NAME` finds it and `ctl new sbx/NAME` answers "you already have one" (the gateway matches the
// lumid.ssh.name label, lumid-broker internal/sbx/sshgw/session.go). The idempotency key is NOT the gateway's: sbx keeps
// a key forever (UNIQUE(account_id, idempotency_key)), so a key made from the name alone made a re-used name 409 after
// its box was deleted. Each submit gets its own nonce; a retry of the same submit re-sends the same key.
// Pure and tested (sbx-create.test.ts).
import type { ComputeShell } from "../api/sandboxes";
import type { SbxNode } from "../api/sbxRoster";
import type { SbxSandbox } from "./legacy-gpu";
import { shortCard } from "./gpu-rental";

export const SBX_SITE = "sbx";

/** The gateway's sizes (sshgw sizeName). Up to 8 vCPU they are the service's named sizes; the larger ones go as vcpu and
 *  mem_mib (lumid-broker ADR 0054), and only run on a server with that many cores. */
export const SBX_SIZES = [
	{ size: "c2m4", vcpu: 2, memGi: 4 },
	{ size: "c4m8", vcpu: 4, memGi: 8 },
	{ size: "c8m16", vcpu: 8, memGi: 16 },
	{ size: "c16m64", vcpu: 16, memGi: 64 },
	{ size: "c32m128", vcpu: 32, memGi: 128 },
	{ size: "c64m256", vcpu: 64, memGi: 256 },
] as const;
/** "gpu" = matched to the GPU: the create names no size and the service gives 4 vCPU and 6 GiB per slice, a whole card
 *  counting as the slices sold of it (lumid-broker ADR 0075). Only with a GPU. */
export type SbxSize = (typeof SBX_SIZES)[number]["size"] | "gpu";
export const GPU_SLICE_VCPU = 4;
export const GPU_SLICE_MEM_GI = 6;

/** The vCPU and memory a size needs at least: what a server must have free to be offered. The matched size is cut to
 *  the server's room, down to the service's smallest default. */
export function sizeNeeds(size: SbxSize): { vcpu: number; memGi: number } {
	return SBX_SIZES.find((z) => z.size === size) ?? { vcpu: 2, memGi: 2 };
}

/** The matched size in words. A slice count gives exact numbers; a whole card depends on the card it lands on. */
export function matchedWords(gpu: SbxGpu): string {
	const { kind, n } = gpuParts(gpu);
	return kind === "slice" ? `${n * GPU_SLICE_VCPU} vCPU, ${n * GPU_SLICE_MEM_GI} GiB memory` : `${GPU_SLICE_VCPU} vCPU, ${GPU_SLICE_MEM_GI} GiB per slice of each card`;
}

/** The size fields of a create: a named size, or vcpu and mem_mib for one that has no name. */
export function sizeBody(size: SbxSize): { size?: string } | { vcpu: number; mem_mib: number } {
	if (size === "gpu") return {};
	const s = SBX_SIZES.find((x) => x.size === size)!;
	return s.vcpu <= 8 ? { size } : { vcpu: s.vcpu, mem_mib: s.memGi * 1024 };
}

/** How long a box may sit with nobody connected (sbx's timeout_s). */
export const SBX_IDLE_HOURS = [1, 4, 8] as const;

/** The disk of a Docker box: images and containers live on it. */
export const SBX_DOCKER_DISK_GB = 40;
/** The sizes offered. The server sets the whole disk aside, so a smaller one finds room more easily. */
export const SBX_DOCKER_DISKS = [20, 40, 100] as const;

/** The box's own home ($HOME in every template), on its own disk: always deleted with the box, whatever is mounted. */
export const SBX_OWN_HOME = "/home/user";

/** The site folders a box asks for, optional each (the box starts without one it may not have, and says which).
 *  Eight is the most a create may name (lumid-broker internal/sbx/api/volumes.go maxMounts); an `-own` volume opens the
 *  person's own writable folder inside the read-only store before it, so it comes right after that store. */
export const SBX_FOLDERS = [
	{ volumes: ["home"], path: "/home/<old username>", words: "your home folder at that site, kept after the box is deleted" },
	{ volumes: ["scratch"], path: "/scratch", words: "your fast space on that server, cleared after 30 days without use" },
	{ volumes: ["mnt-datasets", "mnt-datasets-own"], path: "/mnt/datasets", words: "shared datasets" },
	{ volumes: ["mnt-models", "mnt-models-own"], path: "/mnt/models", words: "shared model weights" },
	{ volumes: ["mnt-images", "mnt-images-own"], path: "/mnt/images", words: "shared container images" },
] as const;

/** The line under the folder choice: what happens to the box and its files, mounted or not. */
export function foldersNote(): string {
	return "A folder your account may not have yet is left out, and you are told which. " +
		"Shared folders are read-only, except your own folder inside each, such as /mnt/datasets/<old username>. " +
		`Your home, scratch and own folders stay when the box is deleted. ${SBX_OWN_HOME} is the box's own disk and is always deleted with the box. ` +
		"A box with any folder mounted cannot pause: it is deleted when it sits idle.";
}

/** GPU: none, 8 GB slices of one card, or whole cards of one server (lumid-broker ADR 0072). Offered to every signed-in account (operator 2026-12-22, lumid-broker
 *  ADR 0068: SBX_GPU_ACCOUNTS=*). The server decides: a GPU create takes a free card the wallet, the account's hourly
 *  cap and the key's budget and hourly cap cover (its hold is that card's, lumid-broker #126), and a refusal is said in words (sbxErrorWords) with its next step (sbxRefusalAction). */
export type SbxGpu = "none" | `slice${number}` | `card${number}`;
export const SBX_GPU_CHOICES: { kind: "none" | "slice" | "card"; label: string; detail: string }[] = [
	{ kind: "none", label: "No GPU", detail: "CPU only" },
	{ kind: "slice", label: "Part of a card", detail: "in 8 GB slices" },
	{ kind: "card", label: "Whole cards", detail: "yours alone" },
];
/** The kind and number of a GPU choice ("card4" = 4 whole cards). */
export function gpuParts(g: SbxGpu): { kind: "none" | "slice" | "card"; n: number } {
	const m = /^(slice|card)(\d+)$/.exec(g);
	return m ? { kind: m[1] as "slice" | "card", n: Math.max(Number(m[2]), 1) } : { kind: "none", n: 0 };
}
/** The broker's request shapes (lumid-broker internal/sbx/api/gpu.go): {"count":N} = N whole cards, {"slices":N} = N units. */
export function gpuAsk(g: SbxGpu): { count: number } | { slices: number } | null {
	const { kind, n } = gpuParts(g);
	return kind === "card" ? { count: n } : kind === "slice" ? { slices: n } : null;
}
export function gpuLabel(g: SbxGpu): string {
	const { kind, n } = gpuParts(g);
	return kind === "card" ? `${n} whole card${n === 1 ? "" : "s"}` : kind === "slice" ? `${n} slice${n === 1 ? "" : "s"} of GPU (${n * 8} GB)` : "";
}
/** The sbx template a GPU box runs (kind gpu; `base`, the default, is CPU and refuses a GPU). */
export const SBX_GPU_TEMPLATE = "gpu-cuda";

// ---- GPU prices: the broker's card rates (lumid-broker #120, internal/pricing/sandbox.go). A client-side copy, because no
// API sends them yet; replace when the roster or a price endpoint carries them. Whole card = the card's rate. A slice =
// rate x (its share of the card) x 1.20, never more than the whole card.
/** US dollars per card-hour, by model key (nvidia-smi name, upper case, "NVIDIA " dropped: model.GPUModelKey). */
export const SBX_CARD_RATES: Record<string, number> = {
	"H100 NVL": 3.56,
	"H200 NVL": 4.42,
	"H200": 5.0,
	"H100 80GB HBM3": 2.39,
	"H100 PCIE": 2.94,
};
/** Every other card (home minis, office RTX cards). */
export const SBX_CARD_RATE_DEFAULT = 0.31;
export const SBX_SLICE_MARGIN = 1.2;
/** A card of this much memory or more is cut in fixed 8192 MiB units (the H100 / H200 hosts); smaller ones in equal units. */
const FIXED_UNIT_FROM_MIB = 78 * 1024;
const SLICE_MIB = 8192;

export const gpuModelKey = (name: string): string => name.toUpperCase().split(/\s+/).filter(Boolean).join(" ").replace(/^NVIDIA /, "");
/** The card's rate per hour. null = not known: a card of 78 GiB or more whose model the roster does not name is an
 *  H100 / H200 class card, and the book rate of the small cards would understate it by ten times or more. */
export function cardRate(product: string, memoryMib = 0): number | null {
	const known = SBX_CARD_RATES[gpuModelKey(product)];
	if (known !== undefined) return known;
	if (!gpuModelKey(product) && memoryMib >= FIXED_UNIT_FROM_MIB) return null;
	return SBX_CARD_RATE_DEFAULT;
}

export interface SbxCardType {
	/** The model as the roster names it ("" when it names none). */
	product: string;
	/** Short name for the screen ("H200 NVL", "GPU"). */
	label: string;
	memoryMib: number;
	/** 8 GB slices sold on one card. */
	units: number;
	/** US dollars per hour for the whole card; null = not known (an unnamed big card). */
	rate: number | null;
	/** A server taking work has one of these with nothing on it. */
	wholeFree: boolean;
	hosts: string[];
}

/** Units of a roster card (the broker's own count when sent, else its memory in 8 GB). */
const unitsOf = (c: { memoryMib: number; units?: number }) => (c.units && c.units > 0 ? c.units : Math.max(Math.round(c.memoryMib / SLICE_MIB), 1));

/** Every kind of card in the roster (model + memory), with its whole-card rate. `takingWorkOnly` = only servers that
 *  take new boxes (what the form offers); every healthy card otherwise. */
export function sbxCardTypes(nodes: SbxNode[], takingWorkOnly = true): SbxCardType[] {
	const out = new Map<string, SbxCardType>();
	for (const n of nodes) {
		if (!n.gpu || (takingWorkOnly && n.state !== "active")) continue;
		for (const c of n.gpu.cards) {
			if (!c.healthy) continue;
			const key = `${gpuModelKey(c.product)}/${c.memoryMib}`;
			const t = out.get(key) ?? {
				product: c.product, label: c.product ? shortCard(c.product) : "GPU", memoryMib: c.memoryMib, units: unitsOf(c),
				rate: cardRate(c.product, c.memoryMib), wholeFree: false, hosts: [],
			};
			if (n.state === "active" && !c.inUse && !c.shared) t.wholeFree = true;
			const host = n.host || n.hostname;
			if (!t.hosts.includes(host)) t.hosts.push(host);
			out.set(key, t);
		}
	}
	return [...out.values()].sort((a, b) => (a.rate ?? Infinity) - (b.rate ?? Infinity) || a.memoryMib - b.memoryMib);
}

/** What a GPU choice costs per hour on one card type: the whole card is its rate; a slice its share x 1.20, capped there.
 *  null = the card's rate is not known. */
export function gpuHourly(gpu: SbxGpu, t: Pick<SbxCardType, "memoryMib" | "units" | "rate">): number | null {
	const { kind, n } = gpuParts(gpu);
	if (kind === "none") return 0;
	if (t.rate === null) return null;
	if (kind === "card") return n * t.rate;
	if (n >= t.units) return t.rate;
	const sliceMib = t.memoryMib >= FIXED_UNIT_FROM_MIB ? n * SLICE_MIB : (n * t.memoryMib) / t.units;
	return Math.min(t.rate * (sliceMib / t.memoryMib) * SBX_SLICE_MARGIN, t.rate);
}

const usd = (v: number) => `$${v.toFixed(2)}`;

/** The cards the price book names, cheapest first, for the line said without the roster. */
const BOOK_CARDS: [key: string, label: string][] = [["H100 80GB HBM3", "H100 80GB"], ["H100 NVL", "H100 NVL"], ["H200 NVL", "H200 NVL"]];

const takesWords = (gpu: SbxGpu): string => {
	const { kind, n } = gpuParts(gpu);
	return kind === "card" && n > 1
		? "It takes free cards your balance and spending caps cover: you pay each card's rate, per minute, on top of the CPU."
		: "It takes a free card your balance and spending caps cover: you pay that card's rate, per minute, on top of the CPU, and its hold is for that card.";
};

/** The GPU price line when the roster cannot be read (it is admin-only): the price book, not what is free. */
export function gpuBookWords(gpu: SbxGpu): string {
	if (gpu === "none") return "";
	const cards = BOOK_CARDS.map(([k, label]) => `${label} ${usd(SBX_CARD_RATES[k])}`).join(", ");
	const book = `A whole card is ${usd(SBX_CARD_RATE_DEFAULT)}/h on the standard cards; ${cards} per hour.`;
	const slice = `A slice is the card's rate times its share of the card's memory, plus ${Math.round((SBX_SLICE_MARGIN - 1) * 100)}%, never more than the whole card.`;
	return `${gpuParts(gpu).kind === "card" ? book : `${slice} ${book}`} ${takesWords(gpu)}`;
}

/** The GPU price line under the choice: per card type, since sbx places the box on any card that has room.
 *  `types` null = the roster could not be read (a non-admin): the price book instead. */
export function gpuPriceWords(gpu: SbxGpu, types: SbxCardType[] | null): string {
	if (gpu === "none") return "";
	if (types === null) return gpuBookWords(gpu);
	if (!types.length) return "No GPU server is taking new boxes right now.";
	const { kind, n } = gpuParts(gpu);
	const fits = kind === "card" ? types : types.filter((t) => n <= t.units);
	if (!fits.length) return "No card offers that many slices.";
	const each = fits.map((t) => {
		const h = gpuHourly(gpu, t);
		return `${h === null ? "price unavailable" : `${usd(h)}/h`} on ${t.label} (${Math.round(t.memoryMib / 1024)} GB)`;
	}).join(" · ");
	const what = kind === "card" ? (n > 1 ? `${n} whole cards of one server, all together` : "A whole card, at the card's own rate") : "GPU slices, never more than the whole card";
	return `${what}: ${each}. ${takesWords(gpu)}`;
}

/** Same rule as the gateway and sandbox-control: a letter, then letters, digits and '-', 20 at most. */
export const SBX_NAME_RE = /^[a-z][a-z0-9-]{0,19}$/;
export function sbxNameProblem(name: string): string | null {
	const n = name.trim();
	if (!n) return "Give it a name.";
	if (SBX_NAME_RE.test(n)) return null;
	if (n.length > 20) return "At most 20 characters.";
	return "A lowercase letter first, then lowercase letters, digits and '-'.";
}

/** A name one of your live sandbox-service boxes already has: the gateway enters a box by that name, so a second one
 *  would leave `ctl enter sbx/NAME` picking between two. `list` = your own boxes (null while unread: nothing to check). */
export function sbxNameTaken(name: string, list: SbxSandbox[] | null | undefined): string | null {
	const n = name.trim();
	if (!n || !list) return null;
	const hit = list.some((s) => (s.metadata?.["lumid.ssh.name"] ?? "") === n && sbxIsLive(sbxStateWord(s.state)));
	return hit ? `You already have a sandbox named ${n}. Pick another name, or delete that one first.` : null;
}

/** How to get in: the same front door as every other box. */
export function sbxConnect(name: string): string {
	return `ssh -t -p 8443 gw@lum.id 'ctl enter ${SBX_SITE}/${name}'`;
}

/** sbx keys take lowercase letters, digits and '-' only (`^[a-z0-9-]{1,255}$`); lum.id usernames may carry '_'. */
export function keyPart(s: string): string {
	return s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "") || "x";
}
/** A fresh nonce for one submit (base36: time + random). */
export function newNonce(rand: () => number = Math.random, now: number = Date.now()): string {
	return `${now.toString(36)}${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, "0")}`;
}
/** The create's idempotency key: one per submit, so a retry of that submit is the same create and a later box of the
 *  same name (after a delete) is a new one. Always inside sbx's key alphabet. */
export function sbxIdempotencyKey(user: string, name: string, nonce: string): string {
	return `ui-${keyPart(user)}-${keyPart(name)}-${keyPart(nonce)}`.slice(0, 255);
}

export interface SbxCreateInput {
	/** The lum.id username (the gateway's --as user). */
	user: string;
	name: string;
	size: SbxSize;
	idleHours: number;
	gpu: SbxGpu;
	folders: boolean;
	/** Where it must run (lib/sbx-hardware hwBody); absent = anywhere. */
	where?: { site?: string; server?: string; cpu_model?: string };
	gpuModel?: string;
	/** Docker inside. Without a GPU it is a microVM: its own disk, no folders. With one (open to every account since
	 *  2026-12-27, lumid-broker #234) it takes folders, and the service sets no disk size. Deleted when idle, not paused. */
	docker?: boolean;
	/** Its disk in GB (SBX_DOCKER_DISKS); absent = SBX_DOCKER_DISK_GB. */
	diskGb?: number;
	/** Programs in this box may start CPU sandboxes beside it, on the same server, with /shared in common. */
	beside?: boolean;
	/** One per submit (newNonce), kept for a retry of that submit. */
	nonce: string;
}

/** Site folders: every box but a Docker one without a GPU (the service refuses that pair). */
export const takesFolders = (o: Pick<SbxCreateInput, "gpu" | "docker">) => o.gpu !== "none" || !o.docker;

/** The native create (identity POST /api/v1/me/sbx/sandboxes → the broker's sandbox_create → sbx-api NativeCreate). */
export function sbxCreateBody(o: SbxCreateInput): Record<string, unknown> {
	const name = o.name.trim();
	const ask = gpuAsk(o.gpu);
	const gpu = ask && { ...ask, ...(o.gpuModel ? { model: o.gpuModel } : {}) };
	const docker = !!o.docker;
	const folders = o.folders && takesFolders(o);
	return {
		...sizeBody(o.size),
		class: "interactive",
		...(o.where ?? {}),
		timeout_s: Math.round(o.idleHours * 3600),
		// A GPU box runs the GPU template, or the Docker one (the default is CPU and refuses a GPU); it is killed, never paused.
		...(gpu ? (docker ? { template: "docker", docker: true, gpu } : { template: SBX_GPU_TEMPLATE, gpu }) : docker ? { template: "docker", docker: true, disk_gb: o.diskGb ?? SBX_DOCKER_DISK_GB } : o.beside ? {} : { auto_pause: true }),
		...(o.beside ? { beside_key: true, shared_folder: true } : {}),
		metadata: { "lumid.ssh.name": name, "lumid.ssh.user": o.user, "lumid.class": "interactive" },
		idempotency_key: sbxIdempotencyKey(o.user, name, o.nonce),
		...(folders ? { mounts: SBX_FOLDERS.flatMap((f) => f.volumes.map((volume) => ({ volume, optional: true }))) } : {}),
	};
}

/** What happens to a box when it sits idle, from what sbx said (create answer) or, before create, what was asked.
 *  `pauses` = sbx keeps it paused; otherwise it is deleted. Mirrors the gateway's idleLine. */
export interface SbxLife { gpu: boolean; pauses: boolean | null; homeKept: boolean | null;
	/** Before create: why a CPU box without folders cannot pause. */
	cannot?: string }

/** Before create: a CPU box asked without folders pauses; with folders it pauses only if none could be mounted. */
export function lifeAsked(o: Pick<SbxCreateInput, "gpu" | "folders" | "docker" | "beside">): SbxLife {
	if (o.gpu === "none" && (o.docker || o.beside)) return { gpu: false, pauses: false, homeKept: o.folders && !o.docker ? null : false,
		cannot: o.docker ? "a Docker box cannot pause" : "a box with a shared folder cannot pause" };
	if (o.gpu !== "none") return { gpu: true, pauses: false, homeKept: o.folders ? null : false };
	return { gpu: false, pauses: o.folders ? null : true, homeKept: o.folders ? null : false };
}

/** After create (or from a list row that carries them): sbx's own `auto_pause` and `mounted`. */
export function lifeOf(s: Pick<SbxSandbox, "auto_pause" | "mounted" | "state" | "template"> & { gpu?: boolean }): SbxLife {
	const mounted = Array.isArray(s.mounted) ? s.mounted : null;
	const homeKept = mounted ? mounted.some((m) => m.volume === "home" || m.kind === "home") : null;
	const gpu = !!s.gpu || (s.template ?? "").startsWith("gpu");
	if (gpu) return { gpu, pauses: false, homeKept };
	if (typeof s.auto_pause === "boolean") return { gpu, pauses: s.auto_pause, homeKept };
	if ((s.state ?? "").toLowerCase() === "paused") return { gpu, pauses: true, homeKept };
	if (mounted) return { gpu, pauses: mounted.length === 0 ? null : false, homeKept };
	return { gpu, pauses: null, homeKept };
}

/** One sentence: what happens when it sits idle, and where its files go. */
export function lifeWords(l: SbxLife, hours: number): string {
	const idle = `${hours} h with nobody connected`;
	const when = l.gpu ? `It is deleted after ${idle} (a GPU box cannot pause)`
		: l.pauses === true ? `It pauses after ${idle} and wakes when you connect again (a paused box is kept for days)`
		: l.pauses === false ? `It is deleted after ${idle} (${l.cannot ?? "a box with folders mounted cannot pause"})`
		: `After ${idle} it pauses if no folder was mounted, else it is deleted`;
	const home = l.homeKept === true ? `your mounted home folder is kept, ${SBX_OWN_HOME} is deleted with it`
		: l.homeKept === false ? `${SBX_OWN_HOME} is deleted with it`
		: `your old home folder is kept if it is mounted; ${SBX_OWN_HOME} is deleted with it either way`;
	return `${when}; ${home}.`;
}

/** The line beside Create: what you are about to make. */
export function sbxSummary(o: Pick<SbxCreateInput, "size" | "idleHours" | "gpu" | "folders" | "docker" | "diskGb" | "beside">): string {
	const docker = !!o.docker;
	const s = SBX_SIZES.find((x) => x.size === o.size) ?? SBX_SIZES[0];
	return `A sandbox with ${o.size === "gpu" ? "CPU and memory matched to its GPU" : `${s.vcpu} vCPU and ${s.memGi} GiB`}${o.gpu !== "none" ? ` and ${gpuLabel(o.gpu)}` : ""}` +
		`${!docker ? "" : o.gpu !== "none" ? ", Docker" : `, Docker and a ${o.diskGb ?? SBX_DOCKER_DISK_GB} GB disk`}${o.folders && takesFolders(o) ? ", asking for your site folders" : ""}${o.beside ? ", able to start CPU sandboxes beside it" : ""}. ${lifeWords(lifeAsked(o), o.idleHours)} Billed per minute while it runs.`;
}

/** The Delete confirmation for a sandbox-service box: what goes, and whether the home folder stays. */
export function sbxDeleteWords(name: string, l: SbxLife): string {
	const home = l.homeKept === true ? `Your mounted home folder is kept. ${SBX_OWN_HOME} is not: copy out what you need first.`
		: l.homeKept === false ? `${SBX_OWN_HOME} is deleted with it: copy out what you need first.`
		: `Your old home folder is kept only if this box mounted it. ${SBX_OWN_HOME} is deleted either way: copy out what you need first.`;
	return `Delete sandbox "${name}"?\n\nEverything on its own disk goes with it. ${home}`;
}

/** The "Expires in" cell of a sandbox-service row: its deadline is an IDLE time, and what happens then. */
export function sbxDueWords(l: SbxLife, ms: number | null, now: number = Date.now()): string {
	if (ms == null) return "—";
	const secs = Math.floor((ms - now) / 1000);
	if (secs <= 0) return l.pauses === true ? "pausing" : "ending";
	const h = Math.floor(secs / 3600);
	const t = h >= 1 ? `${h}h` : `${Math.max(1, Math.floor(secs / 60))}m`;
	return l.gpu || l.pauses === false ? `deleted if idle ${t}` : l.pauses === true ? `pauses if idle ${t}` : `idle limit in ${t}`;
}

const SKIP_WORDS: Record<string, string> = {
	not_granted: "not granted to your account",
	not_mapped: "no folder of yours there",
	other_site: "yours is at another site, not where this box runs",
	not_on_site: "not at the machine it landed on",
	unavailable: "unavailable right now",
};
/** One line per folder the box did not get (never silently). */
export function skippedWords(skipped: { volume?: string; reason?: string }[] | null | undefined): string[] {
	return (skipped ?? []).map((k) => `${k.volume ?? "a folder"}: ${SKIP_WORDS[k.reason ?? ""] ?? "not mounted"}`);
}

/** sbx's 409 for a create whose idempotency key already made a box that is no longer live (killed, ended, failed):
 *  the box it names, else null. A key whose box is live is answered with that box (200), never this. */
export function sbxKeyReused(status: number, body: unknown): { id: string; state: string } | null {
	if (status !== 409) return null;
	const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	const code = typeof o.code === "string" ? o.code : typeof o.error_code === "string" ? o.error_code : "";
	const msg = [o.detail, o.message, o.error].find((v) => typeof v === "string") as string | undefined ?? "";
	if (code !== "idempotency_key_reused" && !/idempotency key already used/i.test(msg)) return null;
	const m = /sandbox\s+(\S+)\s+\(([^)]*)\)/.exec(msg);
	return { id: m?.[1] ?? "", state: m?.[2] ?? "" };
}
export const SBX_KEY_REUSED_WORDS = "That request already made a sandbox, which has since ended. Press Create again to make a new one.";

/** A message from a server that is a pattern, a code or a field name, never plain words. */
const notWords = (s: string) => /[\\^$[\]{}|]|[a-z]+_[a-z_]+|^[a-z0-9_.:-]+$/i.test(s.trim());

/** The key Studio's sandboxes are paid through (lumid-broker internal/broker/bridgekey.go BridgeKeyName). */
export const SBX_STUDIO_KEY = "lum.id / Claude Code";
/** Where that key's budget and hourly cap are raised. */
export const SBX_KEYS_URL = "https://runmesh.ai/console/keys";
/** Where the wallet is topped up (the Runmesh wallet, ported). */
export const SBX_TOP_UP_PATH = "/studio/account/billing";

type Refusal = "balance" | "key_budget" | "key_cap" | "account_cap" | "gpu_list" | "create_list" | null;
/** Which admission refusal an answer is (lumid-broker internal/sbx/metering/admit.go codes, and the allowlists'). */
function refusalOf(status: number, body: unknown): { kind: Refusal; msg: string; code: string; error: string; hay: string } {
	const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
	const str = (v: unknown) => (typeof v === "string" ? v : "");
	const msg = str(o.message) || str(o.detail);
	const code = str(o.code) || str(o.error_code);
	const hay = `${code} ${str(o.error)} ${msg}`.toLowerCase();
	let kind: Refusal = null;
	if (code === "cap_exceeded" || /hourly (spending )?cap/.test(hay)) kind = /\bkey\b/.test(hay) ? "key_cap" : "account_cap";
	else if (code === "budget_exceeded" || /\bkey\b.*budget|budget.*\bkey\b/.test(hay)) kind = "key_budget";
	else if (status === 402 || /balance|insufficient|credit|funds/.test(hay)) kind = "balance";
	// Only sbx's allowlist refusal (403 not_allowlisted). identity's own `internal` (a 502 when sbx did not answer) is not it.
	else if (code === "not_allowlisted" || /gpu allowlist|gpu sandboxes are internal/.test(hay)) kind = /gpu/.test(hay) ? "gpu_list" : "create_list";
	return { kind, msg, code, error: str(o.error), hay };
}

/** The one next step a refusal names, as a link: top up, or the key's settings on runmesh.ai. null = none to link. */
export function sbxRefusalAction(status: number, body: unknown): { label: string; href: string; external: boolean } | null {
	if (status === 401) return null;
	const { kind } = refusalOf(status, body);
	if (kind === "balance") return { label: "Top up", href: SBX_TOP_UP_PATH, external: false };
	if (kind === "key_budget" || kind === "key_cap") return { label: "Your keys on runmesh.ai", href: SBX_KEYS_URL, external: true };
	return null;
}

/** Dollars to the cent, rounded up (what is needed) or down (what is left). */
function cents(v: string, up: boolean): string {
	const c = up ? Math.max(1, Math.ceil(Number(v) * 100 - 1e-9)) : Math.floor(Number(v) * 100 + 1e-9);
	return `$${(c / 100).toFixed(2)}`;
}
/** The facts an admission refusal states (lumid-broker internal/sbx/metering/admit.go shortMessage / gpuRefusal, #126):
 *  the hold ("($0.0775)"), what the wallet or key has left, the key's hourly cap, the account cap left, and for a GPU the
 *  cheapest card free for the request right now. Each "" when unsaid. */
function refusalFacts(msg: string) {
	const get = (re: RegExp) => re.exec(msg)?.[1] ?? "";
	const hold = get(/\(\$(\d+(?:\.\d+)?)\)/) || get(/its hold is \$(\d+(?:\.\d+)?)/);
	const avail = get(/\$(\d+(?:\.\d+)?) is available/);
	const keyLeft = get(/this key has \$(\d+(?:\.\d+)?) left/);
	return {
		hold: hold ? cents(hold, true) : "",
		avail: avail ? cents(avail, false) : "",
		keyLeft: keyLeft ? cents(keyLeft, false) : "",
		keyCap: get(/this key's cap is (\$\d+(?:\.\d+)?) an hour/),
		capLeft: get(/(\$\d+(?:\.\d+)?) an hour of your cap is left/),
		cheapest: get(/cheapest GPU free for this request costs (\$\d+(?:\.\d+)?) an hour/),
	};
}

/** A sandbox-service refusal in plain words (create): what happened, and what to do. Never a raw pattern or code.
 *  A GPU create is refused only when no card free for it right now fits the balance and caps (lumid-broker #126); the
 *  hold is for the card it gets, and the refusal names the cheapest free card's price, said here too. */
export function sbxErrorWords(status: number, body: unknown): string {
	const { kind, msg, code, error, hay } = refusalOf(status, body);
	if (status === 401) return "You are signed out. Sign in again and retry.";
	const f = refusalFacts(msg);
	const gpu = f.cheapest ? ` No GPU free right now fits: the cheapest costs ${f.cheapest} an hour.` : "";
	const paren = (...xs: string[]) => (xs.filter(Boolean).length ? ` (${xs.filter(Boolean).join("; ")})` : "");
	switch (kind) {
		case "balance":
			return `Your balance cannot cover what a new sandbox sets aside when it starts${paren(f.hold, f.avail && `${f.avail} is available`)}.` +
				`${gpu} Top up your balance, then try again.`;
		case "key_budget":
			return `Your "${SBX_STUDIO_KEY}" key has used its budget, so it cannot pay for a new sandbox${paren(f.hold && `its hold is ${f.hold}`, f.keyLeft && `the key has ${f.keyLeft} left`)}.` +
				`${gpu} Raise the key's budget on runmesh.ai, then try again.`;
		case "key_cap":
			return `This sandbox would take your "${SBX_STUDIO_KEY}" key over its hourly cap${f.keyCap ? ` of ${f.keyCap}` : ""}.` +
				`${gpu} Raise the key's hourly cap on runmesh.ai, or delete a sandbox you no longer use.`;
		case "account_cap":
			return `This sandbox would take your account over its hourly spending cap${f.capLeft ? ` (${f.capLeft} an hour of it is left)` : ""}.` +
				`${gpu} Delete a sandbox you no longer use, then try again.`;
		case "gpu_list":
			return "This account is not on the GPU allowlist, so it cannot make a GPU sandbox. Choose No GPU to make a CPU sandbox.";
		case "create_list":
			return "This account is not on the sandbox service's list, so it cannot make sandboxes here. Ask an admin to add it.";
	}
	if (code === "live_sandbox_cap") {
		const n = /at most (\d+)/.exec(msg)?.[1];
		return `You already have ${n ? `${n} live sandboxes, the most one account may have` : "as many live sandboxes as one account may have"}. Delete one, then try again.`;
	}
	if (sbxKeyReused(status, body)) return SBX_KEY_REUSED_WORDS;
	if (status === 403 || /not.?allowed|forbidden|permission/.test(hay)) return "This account may not make this sandbox.";
	// The service names the machine you chose and why it did not take the box (ADR 0073).
	if (code === "no_capacity" && / on (site|server|cpu_model|gpu\.model) "/.test(msg)) {
		const why = /\(([^()]*(?:no room on|not taking new sandboxes)[^()]*)\)/.exec(msg)?.[1];
		return `The hardware you chose is not free right now${why ? `: ${why}` : ""}. Try again later, or set one of the menus back to Any.`;
	}
	if (status === 503 || /capacity|no.?node|no.?free|sold.?out/.test(hay)) return "No server has room for this sandbox right now. Try again in a little while, or pick a smaller size.";
	if (status === 409) return "The sandbox service is still making your last request. Wait a moment, then look at the list below.";
	if (status === 429) return "Too many requests. Wait a moment and try again.";
	// identity's or sbx's own failure (code `internal`, "internal error"): no words to pass on; a retry is safe.
	if (status >= 500 && (code === "internal" || /^internal( error)?$/.test(msg.trim().toLowerCase()) || /\binternal\b/.test(error.toLowerCase()))) {
		return `The sandbox service had a problem (HTTP ${status}). Press Create again: it will not make a second box.`;
	}
	if (msg && !notWords(msg)) return msg;
	return `The sandbox service refused this request (HTTP ${status || "error"}).`;
}

/** Why the list of your sandbox-service boxes is missing: never "no sandboxes" when it simply could not be read. */
export function sbxListErrorWords(status: number | null): string {
	if (status === 401) return "You are signed out, so your sandboxes on the sandbox service could not be read. Sign in again.";
	return `Your sandboxes on the sandbox service could not be read${status ? ` (HTTP ${status})` : ""}. They are not gone: this page tries again every 20 s.`;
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
 *  site) is left out when that site's own list has it (`atSites`, "site:name"); one the site does not list is shown here,
 *  or it would be nowhere (the site can file the same person under another username). Until the sites answer (`atSites`
 *  null) all of them are left out. A box made outside SSH (the API, MCP) has no ssh name;
 *  it is listed under its id with no connect command. `user` = the lum.id username (null while unknown). `known` = what
 *  this browser kept from create answers (sbx's list carries no `auto_pause` / `mounted`), by sbx id. */
export function sbxShells(list: SbxSandbox[], user: string | null, known: Record<string, Partial<SbxSandbox>> = {}, atSites: Set<string> | null = null): ComputeShell[] {
	return list.filter((s) => !s.ssh || (atSites != null && !atSites.has(`${s.ssh.site}:${s.ssh.name}`))).map((s) => {
		const old = s.ssh;
		const md = s.metadata ?? {};
		const sshName = md["lumid.ssh.name"] ?? "";
		const viaGateway = !!sshName && (!user || md["lumid.ssh.user"] === user);
		const state = sbxStateWord(s.state);
		const size = s.vcpu ? `${s.vcpu} vCPU${s.mem_mib ? ` · ${Math.round(s.mem_mib / 1024)} GiB` : ""}` : s.size ?? "";
		const life = lifeOf({ ...known[s.id], ...s, auto_pause: s.auto_pause ?? known[s.id]?.auto_pause, mounted: s.mounted ?? known[s.id]?.mounted });
		return {
			key: `${SBX_SITE}:${s.id}`,
			site: old?.site ?? SBX_SITE,
			kind: "sbx" as const,
			name: old?.name ?? (sshName || md.name || s.id),
			state,
			connect: viaGateway ? sbxConnect(sshName) : null,
			expiresAt: epochMs(s.end_at),
			owner: null,
			detail: old ? "not in this site's own list"
				: [size, state === "Paused" ? "paused, wakes when you connect" : "", viaGateway ? "" : "made through the API"].filter(Boolean).join(" · ") || null,
			gpu: null,
			gpuKind: old || s.kind === "gpu" || life.gpu ? "gpu" as const : "cpu" as const,
			node: null,
			sbxId: s.id,
			sbxLife: life,
		};
	});
}
