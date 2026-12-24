// Client for sandbox-control — SSH sandboxes, now on every k8s sandbox site.
//
// Reuses the SAME flowmesh session-bearer fm.ts already mints: lum.id's
// /oauth/userinfo does not check the audience, and sandbox-control introspects
// there. Verified before building this, because the alternative — teaching
// identity a new audience — would have been a much larger change for no gain.
//
// sandbox-control must SEE the caller's own token: it reads that user's SSH keys
// AS them, so there is no service credential anywhere in this path and no way for
// one user's request to touch another's keys. That is also why the office/nus
// routes go through mesh-federator rather than lumid_cluster's ClusterProxy —
// the latter deliberately deletes the caller's Authorization and substitutes a
// per-cluster operator key, which would provision as somebody else.
//
// ---------------------------------------------------------------------------
// HOME IS `/sbx`, NOT `/sbx/home`. THIS IS NOT AN INCONSISTENCY TO TIDY.
// ---------------------------------------------------------------------------
// nginx serves the bare `/sbx/` location straight to home's sandbox-control with
// NO auth_request, because home is the site any signed-in user may use and
// sandbox-control authenticates every request itself. `^/sbx/(office|nus)/` is a
// separate, admin-gated regex location that proxies to mesh-federator. So the
// two shapes are two different access boundaries wearing one prefix — and
// `/sbx/home/...` is NOT a route: it would fall through to the bare location and
// reach home's service as the path `/home/api/...`, which 404s. Always build the
// URL with sbxUrl().

import type { HwServer } from "../lib/sbx-hardware";
import axios, { AxiosError, type AxiosInstance } from "axios";
import { getFlowmeshBearer } from "./flowmesh";
import type { FmSshInfo, FmTask, FmWorker } from "./fm";
import type { SbxCreateBody, SbxSandbox } from "../lib/legacy-gpu";

const SBX_BASE = "/sbx";

/** The site whose sandboxes every signed-in user may use. */
export const PUBLIC_SANDBOX_SITE = "home";

/** Sites that run a sandbox-control. `vast` is deliberately absent — see ComputeShell.
 *  `amd` (2026-12-15): the AMD lab's Radeon 8060S boxes, each rented whole, reached through the amd-tunnel. */
export const SANDBOX_SITES = ["home", "office", "nus", "amd"];

/** Sites with GPU boxes only: sandbox-control keeps CPU sandboxes off the AMD APUs (their RAM is the GPU's), so a CPU
 *  request there would sit Queued with "didn't match node affinity". The form offers Whole GPU only. */
export const GPU_ONLY_SANDBOX_SITES = ["amd"];

/**
 * Sites a NON-ADMIN may use.
 *
 * office joined home on 2026-09-13. It was admin-only because the site gate was
 * the only protection it had: with no per-GPU tier enforcement, opening office
 * would have handed every signed-in account the two 47 GB RTX 6000 Adas the plan
 * reserves for admin+. sandbox-control now enforces that tier itself — a user
 * sees only the RTX 5080s and a non-admin's GPU pod carries a nodeAffinity that
 * excludes reserved products — so the site gate is no longer carrying a
 * capability grant.
 *
 * amd joined 2026-12-15 (operator: "any lum.id user"): every box there is one whole AMD APU.
 *
 * NUS stays admin-only: its GPU quota is deliberately shut (USER_GPU_QUOTA=0),
 * and it has no public SSH entry point, so listing it for a user would offer a
 * site they cannot actually use.
 */
export const USER_SANDBOX_SITES = ["home", "office", "amd"];

/**
 * Request path for a site.
 *
 * home -> `/sbx/...` (public location), everything else -> `/sbx/<site>/...`
 * (admin-gated, via mesh-federator).
 */
export function sbxUrl(site: string, path: string): string {
	return site === PUBLIC_SANDBOX_SITE ? `${SBX_BASE}${path}` : `${SBX_BASE}/${site}${path}`;
}

export interface Sandbox {
	name: string;
	pod: string;
	/** Running | Pending | Queued | Terminating | Succeeded | Failed */
	phase: string;
	node?: string | null;
	image?: string | null;
	/** "host:<alias>" = the owner's real /home on that host; "volume" = the sandbox volume. */
	home?: string | null;
	gpu: number;
	/** The MIG slice ("2g.24gb") or KAI share id ("share8@nvidia-geforce-rtx-5090") this box holds, if not whole cards. */
	gpu_slice?: string | null;
	/** Readable name of `gpu_slice` ("GeForce RTX 5090 share · ~8 GB"). */
	gpu_slice_label?: string | null;
	/** Whole cards, yours alone — the only boxes stopped for low GPU use (sandbox-control 2026-11-29+). */
	gpu_dedicated?: boolean;
	/** A dedicated box's last-hour GPU use and when it will be stopped if it stays under the line. */
	gpu_use?: import("../lib/gpu-rental").GpuUse | null;
	/** Epoch seconds, as a string — it is a pod annotation. */
	expires_at?: string | null;
	/** Epoch seconds (as a string), stamped by sandbox-control each sweep in which
	 *  the box was seen working OR could not be observed. Absent = never probed
	 *  (CPU sandboxes are not). */
	last_active?: string | null;
	idle_evict_sec?: number | null;
	idle_evict_enabled?: boolean | null;
	created?: string | null;
	/** Set when phase is Queued — what the scheduler is waiting for. */
	waiting_for?: string;
	/** "free/total" across sandbox-capable nodes, when the site reports one. */
	gpus_free?: string;
	/** Injected by this client so a merged list stays actionable. */
	site?: string;
	/** Public TCP ports this sandbox holds. Absent when it claimed none. */
	ports?: SandboxPort[];
	/** WHY the sandbox is not working -- present only when it is not (Failed, a
	 *  stuck Pending, a node that stopped answering). Kubernetes' own words:
	 *  `StartError`, `ImagePullBackOff`, `OOMKilled`, `Evicted`, `NodeLost`,
	 *  `NodeUnreachable`. `phase` is unchanged; these are additive. */
	reason?: string;
	/** NUS: this box's /var/lib/docker is the user's kept Docker cache. */
	docker_cache?: boolean;
	/** The verbatim kubelet/runtime message behind `reason`. */
	message?: string;
	/** A plain-language reading of `reason`/`message`, when the cause is recognised.
	 *  Never a replacement for `message` -- show both. */
	hint?: string;
	/** The container whose state explains it. */
	container?: SandboxContainerState;
	/** Newest Warning events for the pod (about an hour of history at most). */
	events?: SandboxEvent[];
}

export interface SandboxContainerState {
	container: string;
	state: "waiting" | "terminated";
	reason: string;
	message: string;
	exit_code?: number;
}

export interface SandboxEvent {
	reason: string;
	message: string;
	count: number;
	/** ISO timestamp. */
	at: string;
}

/**
 * What GPU a site actually has, and how many ONE sandbox may have.
 *
 * `max_per_sandbox` is the field that matters and the one `gpus_free` could never express.
 * A sandbox is a single Pod, and a Pod runs on a single node — so the ceiling for one
 * sandbox is `max(per-node GPUs)`, not the site total. Home has FOUR GPUs and a ceiling of
 * ONE, because they sit one-per-machine in four separate minis. Rendering "4 free" next to a
 * selector offering "2" told users they could have something that can never be scheduled.
 *
 * `model`/`memory_gb`/`driver` come from gpu-feature-discovery and are OPTIONAL: a site that
 * does not run GFD reports counts only. Treat every one of them as possibly absent.
 * `models`/`drivers` (plural) appear instead when the pool is NOT uniform — a mixed pool must
 * not be described by one name.
 */
export interface GpuProfile {
	total: number;
	max_per_sandbox: number;
	nodes: number;
	model?: string;
	models?: string[];
	memory_gb?: number;
	driver?: string;
	drivers?: string[];
	/** One entry per card the CALLER may rent. Absent on a site not yet serving it. */
	products?: GpuProduct[];
	/** MIG slices (hardware-isolated parts of a card) the site offers, with free counts. */
	slices?: GpuSlice[];
}

export interface GpuSlice {
	slice: string;          // MIG profile ("2g.24gb") or KAI share id ("share8@nvidia-geforce-rtx-5090")
	label: string;
	total: number;
	free: number;
	memory_gb?: number | null;
	/** "share" = a KAI share (memory-capped piece, compute shared); absent = a MIG slice (hardware-isolated). */
	kind?: "share" | "mig";
	/** The card model, as a label value ("NVIDIA-GeForce-RTX-5090"). */
	product?: string | null;
	per_card?: number;
}

/** "NVIDIA-H100-NVL slice · 24 GB" -> "H100 NVL slice · 24 GB"; "NVIDIA GeForce RTX 5090 share · 8 GB" -> "RTX 5090 share · 8 GB". */
export function sliceLabel(s: GpuSlice): string {
	return s.label.replace(/^NVIDIA[- ]/, "").replace(/-/g, " ").replace(/^GeForce /, "");
}

/**
 * One GPU model the caller may rent, and how many of it fit in ONE sandbox.
 *
 * `max_per_sandbox` is per PRODUCT and that is the point. The profile's site-wide ceiling is
 * `max()` across every card, so at office it reads 2 — true only of the RTX 6000 Ada, which sits
 * two-to-a-box. Offering 2 while a 5080 is selected promises a pod that can never be scheduled,
 * which is the same bug the site-wide ceiling already fixed once at the fleet level.
 *
 * `reserved` marks a card an admin can have and a plain user cannot. It is only ever true in an
 * admin's own answer — a user's list is FILTERED server-side, not marked — so it exists to tell
 * an admin which cards their users cannot see, not to advertise a locked door.
 */
export interface GpuProduct {
	/** Display name, e.g. "NVIDIA RTX 6000 Ada Generation". Send this back verbatim. */
	product: string;
	/** The raw `nvidia.com/gpu.product` label value. Informational; the server takes either. */
	label: string;
	nodes: number;
	total: number;
	max_per_sandbox: number;
	/** null when the nodes carrying this card disagree about their memory. */
	memory_gb?: number | null;
	reserved?: boolean;
}

/**
 * A data source a sandbox can be ATTACHED to — not a dataset to copy.
 *
 * Selecting one injects the env a client needs to reach a live store; it mounts
 * nothing and materialises nothing. FinData is a warehouse, so the useful thing
 * is to run the query there and bring back a result, not to drag a corpus into
 * the sandbox where it is stale on arrival and has lost its lineage.
 *
 * Served per-site: the address differs (home reaches the data primary on the
 * LAN, office over the tailnet), so this is never hardcoded here.
 */
export interface DataSource {
	id: string;
	label?: string;
	note?: string;
	hint?: string;
	/**
	 * How the caller authenticates to THIS source — and it genuinely differs.
	 *
	 * lumid-data takes the user's own PAT, so a query is attributable to a person.
	 * findata and lqt come through anon-read gateways that inject a shared service
	 * credential: no token needed, and the query is NOT attributable. That is a
	 * real trade-off between two sources on the same screen, so it is rendered
	 * rather than buried in a tooltip.
	 */
	auth?: string;
}

/**
 * A file dataset published to a site's shared tier.
 *
 * NOT selectable, and must not be rendered as a checkbox: `/datasets` is mounted
 * read-only into EVERY sandbox at the site, so there is nothing to opt into. The
 * value is knowing what is on the shelf BEFORE creating a box — the mount was
 * otherwise invisible until someone happened to `ls` it, which is how it sat
 * empty and unnoticed for weeks.
 *
 * It IS manageable, though, which is a different thing from selectable: a
 * dataset can be published, added to and deleted through sandbox-control (the
 * only holder of a writable handle to the tier). Sandboxes still mount it
 * read-only — that protection is the reason the write path lives in the service.
 */
export interface DatasetEntry {
	name: string;
	bytes?: number;
	files?: number;
	note?: string;
	/** Publisher's username. `null` means operator-published — admin-only to change. */
	owner?: string | null;
	/** Whether THIS caller may modify it. Per-caller, so never cache it across users. */
	can_edit?: boolean;
}

/**
 * A public TCP port a sandbox has claimed from its site's pool.
 *
 * `connect` is built server-side on purpose: the public host differs per site
 * and is NOT the in-cluster address, so a UI composing it from the node port
 * would invent a string that does not resolve.
 */
export interface SandboxPort {
	container_port: number;
	node_port: number;
	connect?: string;
	/** What the person called it ("jupyter"), set on the Sandboxes page. Empty when unlabelled. */
	label?: string;
}

/**
 * The site's public-port pool.
 *
 * `free` is FLEET-WIDE for the site, not per-user: every published port costs a
 * load-balancer frontend against a hard cap, so the pool is fixed and shared.
 * That is why this rides the envelope and is rendered before anyone picks ports
 * — a full pool has to be visible, not discovered at the refusal.
 */
export interface PortInUse {
	node_port: number;
	connect: string;
	/** Yours: then sandbox / container_port / label are present. */
	mine: boolean;
	sandbox?: string;
	container_port?: number;
	label?: string;
	/** Admins only: whose sandbox holds it. */
	user?: string;
}

export interface PortPool {
	enabled: boolean;
	pool_size?: number;
	free?: number;
	max_per_sandbox?: number;
	host?: string;
	/** Every claimed port at the site (sandbox-control 2026-11-29+); absent on older servers. */
	in_use?: PortInUse[];
}

export interface SandboxList {
	sandboxes: Sandbox[];
	gpus_free: string;
	/** The caller's newest box endings at this site, with why (sandbox-control 2026-11-29+). */
	ended?: EndedBox[];
	/** Absent on a site whose GPU gate is shut (NUS), and on any site not yet upgraded. */
	gpu?: GpuProfile;
	/** Absent on a site not yet running a build that serves a catalog. */
	images?: SiteImages;
	/** Absent on a site not yet running a build that serves sources. */
	data_sources?: DataSource[];
	datasets?: DatasetEntry[];
	/** False where the site has no writable dataset tier (office has none today). */
	datasets_writable?: boolean;
	/** Absent on a site not yet running a build that serves the pool. */
	ports?: PortPool;
	/** CPU-sandbox size menu; absent on older servers. See SiteCpuInfo. */
	cpu?: SiteCpuInfo;
	/** Absent on servers older than 2026-11-27. See SiteSizeDefaults. */
	size_defaults?: SiteSizeDefaults;
	/** Lifetime ceilings; absent on servers older than the 48h-CPU build. See SiteTtlInfo. */
	ttl?: SiteTtlInfo;
	/** Docker inside a sandbox; absent on servers without Docker mode. See SiteDockerInfo. */
	docker?: SiteDockerInfo;
	/** The site's bulk stores, read-only in every box at the machine-login paths, and its HF mirror (2026-11-30+). */
	stores?: SiteStores;
	/** The rule for dedicated cards; absent on servers older than 2026-11-29. */
	gpu_evict?: import("../lib/gpu-rental").GpuEvictPolicy;
	/** CREATE FREEZE (deploy_infra sandbox-control/deprecate): `frozen` = this site makes no new old-style box for this
	 *  caller (a create answers 410 retired); `use` = where new boxes come from; `end_at` = the end date of old boxes,
	 *  epoch seconds. Absent on a server without the freeze: the old create form stays. */
	create?: SiteCreateInfo;
}
export interface SiteCreateInfo { frozen: boolean; use?: string | null; end_at?: number | null }

// ---------------------------------------------------------------------------
// PER-SITE GPU FACTS MUST NOT RIDE ON A SANDBOX ROW.
// ---------------------------------------------------------------------------
// `gpus_free` used to be read back off whichever row happened to carry it, which meant a user
// with NO sandboxes saw nothing — precisely the person deciding what to rent. The envelope
// carries this, not the rows, so it is stashed here as the list is flattened and read by site.
// Refreshed by the same 20 s poll that drives the table; no extra request.
export type SiteGpuInfo = GpuProfile & { gpus_free: string };

const gpuProfiles = new Map<string, SiteGpuInfo>();

export function gpuProfileForSite(site: string): SiteGpuInfo | undefined {
	return gpuProfiles.get(site);
}

const siteGpuEvict = new Map<string, import("../lib/gpu-rental").GpuEvictPolicy>();
/** The site's rule for dedicated cards, from the list envelope; undefined until the site has answered. */
export function gpuEvictForSite(site: string): import("../lib/gpu-rental").GpuEvictPolicy | undefined {
	return siteGpuEvict.get(site);
}

/** Every GPU machine at a site, how its cards are split and every rental — readable by every signed-in user. */
export async function getGpuMap(site: string): Promise<import("../lib/gpu-rental").GpuMap> {
	const r = await sbx.get<import("../lib/gpu-rental").GpuMap>(sbxUrl(site, "/api/gpu-map"));
	return r.data;
}

/**
 * The images a site offers, served by that site rather than hardcoded here.
 *
 * A shortlist, NOT an allowlist — sandbox-control still accepts any reference, so the "custom"
 * escape hatch in the form is real. Sites answer for themselves because the right menu differs
 * per site (a site with an arm64 node in its sandbox pool cannot offer the amd64-only PyTorch
 * image), and because a table hardcoded in the UI is a table that silently goes stale.
 */
export interface ImageChoice {
	ref: string;
	label?: string;
	gpu?: boolean;
	note?: string;
}

export interface SiteImages {
	catalog: ImageChoice[];
	default_cpu: string;
	default_gpu: string;
}

const siteImages = new Map<string, SiteImages>();

export function imagesForSite(site: string): SiteImages | undefined {
	return siteImages.get(site);
}

const siteSources = new Map<string, DataSource[]>();

export function dataSourcesForSite(site: string): DataSource[] {
	return siteSources.get(site) ?? [];
}

const siteDatasets = new Map<string, DatasetEntry[]>();

export function datasetsForSite(site: string): DatasetEntry[] {
	return siteDatasets.get(site) ?? [];
}

const sitePortPools = new Map<string, PortPool>();

/** The site's port pool, or a disabled one. Unknown → disabled: offering a port
 *  field that the server would 501 is worse than not offering it. */
export function portPoolForSite(site: string): PortPool {
	return sitePortPools.get(site) ?? { enabled: false };
}

/**
 * The CPU-sandbox menu a site publishes (`cpu` on GET /api/sandboxes). `sizes` is the fixed set of
 * core counts a CPU sandbox may have there (1/2/4/8 since 2026-09-28); empty means any size up to
 * `max_cpu`. Absent entirely on an older sandbox-control — the form then sends no cpu at all and
 * the server's default applies, rather than guessing a menu the server might refuse.
 */
export interface SiteCpuInfo {
	sizes: number[];
	max_cpu: number;
	max_memory_gi: number;
	/** GiB of memory per core for a CPU box. Absent/null on a server that sets no ratio — the
	 *  form then keeps the historical 4 GiB per core. */
	mem_per_core_gi?: number | null;
}

/**
 * What a box gets for the cpu / memory_gi a client leaves out (sandbox-control SIZE DEFAULTS,
 * 2026-11-27). The form sends neither for a GPU box, so `gpu_*` is exactly what a GPU box gets.
 * Null fields = the server's old 2 CPU / 8 GiB default.
 */
export interface SiteSizeDefaults {
	cpu_mem_per_core_gi: number | null;
	gpu_cpu_per_gpu: number | null;
	gpu_mem_per_gpu_gi: number | null;
}

const siteCpu = new Map<string, SiteCpuInfo>();

export function cpuForSite(site: string): SiteCpuInfo | undefined {
	return siteCpu.get(site);
}

/**
 * How long a sandbox may run at a site (`ttl` on GET /api/sandboxes, 2026-11-27). CPU boxes may run
 * longer than GPU ones: the GPU ceiling protects exclusive cards, a CPU box holds only its own cores.
 * Absent on an older sandbox-control, whose single ceiling was 24h for both.
 */
export interface SiteTtlInfo {
	cpu_max_hours: number;
	gpu_max_hours: number;
}

/**
 * Docker inside a sandbox (`docker` on GET /api/sandboxes, 2026-11-27): an unprivileged box (sysbox, its own
 * user namespace) that runs dockerd. CPU only, sandbox home volume only, its own disk capped at `max_disk_gi`.
 * `enabled` false or absent = the site has no Docker-capable machines.
 */
export interface SiteDockerInfo {
	enabled: boolean;
	max_disk_gi: number;
	/** A GPU Docker box is offered: one whole card cut into these MIG slices (sandbox-control 2026-11-29+). */
	gpu: boolean;
	gpu_slices?: Record<string, number> | null;
	/** The cards a GPU Docker box can be (one per MIG machine), each with its slice shape. */
	gpu_cards?: { node: string | null; product: string | null; slices: Record<string, number> }[];
	/** NUS (sandbox-control 2026-11-30+): pulls go through this site mirror (docker.io, nvcr.io, ghcr.io, quay.io). */
	mirror?: string | null;
	mirror_registries?: string[];
	/** NUS: a Docker box keeps /var/lib/docker per user per machine. Absent/null = boxes start empty. */
	cache?: { cap_gb: number; idle_days: number; machines: string[] } | null;
}

export interface SiteStores { paths: string[]; /** stores where the box can write `<store>/<you>` (2026-11-30+) */ writable_own?: string[]; hf_endpoint: string | null }
const siteStores = new Map<string, SiteStores>();
/** `/mnt/datasets`, `/mnt/models`, `/mnt/images` (read-only in every box) and the HF mirror, when the site reports them. */
export function storesForSite(site: string): SiteStores | undefined {
	return siteStores.get(site);
}

const siteDocker = new Map<string, SiteDockerInfo>();

export function dockerForSite(site: string): SiteDockerInfo | undefined {
	return siteDocker.get(site);
}

const siteTtl = new Map<string, SiteTtlInfo>();

export function ttlForSite(site: string): SiteTtlInfo | undefined {
	return siteTtl.get(site);
}

const siteSizeDefaults = new Map<string, SiteSizeDefaults>();

export function sizeDefaultsForSite(site: string): SiteSizeDefaults | undefined {
	return siteSizeDefaults.get(site);
}

const siteDatasetsWritable = new Map<string, boolean>();

/** Whether this site can be published to at all. Unknown → false: offering a
 *  publish button that 501s is worse than not offering one. */
export function datasetsWritableForSite(site: string): boolean {
	return siteDatasetsWritable.get(site) ?? false;
}

// ---------------------------------------------------------------------------
// DATASET MUTATIONS
// ---------------------------------------------------------------------------
// The tier is SHARED by every sandbox at the site and mounted read-only inside
// them, so sandbox-control holds the only writable handle. These call it; there
// is deliberately no path that writes the export directly.

export interface DatasetLimits {
	max_file_mb: number;
	/** null = no per-dataset size cap (every site since 2026-11-30). */
	max_size_gb: number | null;
	max_per_user: number;
}

export interface DatasetList {
	datasets: DatasetEntry[];
	writable: boolean;
	limits: DatasetLimits;
	mounted_at: string;
}

/** Fetch the dataset list on its own, so a publish shows up without waiting out
 *  the 20 s sandbox poll. Also refreshes the per-site caches above. */
export async function listDatasets(site: string): Promise<DatasetList> {
	const r = await sbx.get<DatasetList>(sbxUrl(site, "/api/datasets"));
	if (r.data?.datasets) siteDatasets.set(site, r.data.datasets);
	if (typeof r.data?.writable === "boolean") siteDatasetsWritable.set(site, r.data.writable);
	return r.data;
}

export async function createDataset(site: string, name: string, note: string): Promise<DatasetEntry> {
	return (await sbx.post(sbxUrl(site, "/api/datasets"), { name, note })).data;
}

export async function deleteDataset(site: string, name: string): Promise<void> {
	await sbx.delete(sbxUrl(site, `/api/datasets/${encodeURIComponent(name)}`));
}

/**
 * Upload one file into a dataset.
 *
 * Raw body, NOT multipart: sandbox-control's image carries no `python-multipart`,
 * and the service streams the body to disk so a large file never sits in its
 * memory. `path` may contain slashes (a subdirectory); each segment is validated
 * server-side against escaping the dataset.
 *
 * The 180 s client timeout applies here as everywhere, so this is for datasets
 * assembled from ordinary files — not a bulk corpus transfer, which still wants
 * `scp` to the NAS.
 */
export async function uploadDatasetFile(
	site: string, name: string, path: string, file: Blob,
): Promise<{ bytes: number }> {
	const url = sbxUrl(site, `/api/datasets/${encodeURIComponent(name)}/files/`)
		// Each SEGMENT is encoded, so a subdirectory survives as a path rather than
		// arriving as one escaped filename containing %2F.
		+ path.split("/").map(encodeURIComponent).join("/");
	return (await sbx.put(url, file, {
		headers: { "Content-Type": "application/octet-stream" },
	})).data;
}

export async function deleteDatasetFile(site: string, name: string, path: string): Promise<void> {
	const url = sbxUrl(site, `/api/datasets/${encodeURIComponent(name)}/files/`)
		+ path.split("/").map(encodeURIComponent).join("/");
	await sbx.delete(url);
}

export interface CreateSandboxRequest {
	name: string;
	/** Wait in the site's GPU line (identity Phase 5): a create that is not admitted yet comes back
	 *  202 {status: "waiting"} instead of a refusal, and is sent again (lib/sandbox-line). */
	wait_in_line?: boolean;
	/** Ids from dataSourcesForSite(). Attaching injects env only — no mount. */
	data_sources?: string[];
	/** Container ports to publish publicly. At most `max_per_sandbox` from the pool. */
	ports?: number[];
	image?: string;
	cpu?: number;
	memory_gi?: number;
	gpu?: number;
	/**
	 * WHICH card, from `GpuProfile.products[].product`. Omit for "any card I may have".
	 *
	 * Omit rather than sending "" — the server reads absent as "no preference", and an empty
	 * string would be a product name that matches nothing.
	 */
	gpu_product?: string;
	/** One MIG slice (e.g. "2g.24gb") instead of whole cards. */
	gpu_slice?: string;
	ttl_hours?: number;
	/** Docker inside the box (sysbox). Only where dockerForSite(site)?.enabled; CPU only, volume home. */
	docker?: boolean;
	/**
	 * Where /home comes from. "host" = your real /home on an s0/h0 host (only when your login
	 * there is linked to your account; see UsernameInfo.host_homes), "volume" = the sandbox
	 * volume. Omit for the server's default: the host home when you have one, else the volume.
	 */
	home?: "auto" | "host" | "volume";
	/** Which host's /home, by alias ("h0", "s0"). Different directories on different machines. */
	host?: string;
}

/**
 * Your sandbox username at a site, and what you can still do about it.
 *
 * `source`: mapped (the operator linked it) | claimed (you proved an s0/h0 login) | chosen |
 * derived (from your email) | new (nothing created yet — you may still choose).
 */
export interface UsernameInfo {
	user: string;
	source: string;
	can_choose: boolean;
	can_claim: boolean;
	/** Hosts whose real /home your boxes can mount. */
	host_homes: string[];
	hosts: string[];
	/** The lum.id username this site sees (phase 3+); absent on sites that predate it. */
	lumid_username?: string | null;
	/** Why the lum.id username is not in use here (taken, retired, …). */
	username_conflict?: string | null;
	/** A rename that started but has not finished (home still moving). */
	rename_pending?: string | null;
}

/** What one site did when asked to adopt your lum.id username. */
export interface RenameResult {
	from: string | null;
	to: string;
	stopped: string[];
	/** moved | unchanged | host | skipped:<why> | pending:<why> */
	home: string;
	note?: string;
}

/** Ask a site to adopt your lum.id username NOW (stops boxes under the old name, moves the home). */
export async function applyUsername(site: string): Promise<RenameResult> {
	return (await sbx.post<RenameResult>(sbxUrl(site, "/api/username/apply"))).data;
}

export interface ClaimStart {
	name: string;
	hosts: string[];
	file: string;
	command: string;
	next: string;
}

/** null when the site's sandbox-control predates usernames (404) — show nothing then. */
export async function getUsername(site: string): Promise<UsernameInfo | null> {
	try {
		return (await sbx.get<UsernameInfo>(sbxUrl(site, "/api/username"))).data;
	} catch (e: any) {
		if (e?.response?.status === 404) return null;
		throw e;
	}
}

/** Pick your username before your first sandbox. Fixed afterwards. */
export async function chooseUsername(site: string, name: string): Promise<{ user: string; source: string }> {
	return (await sbx.post(sbxUrl(site, "/api/username"), { name })).data;
}

/** Start claiming an existing host login: returns the command to run on the host as that login. */
export async function startClaim(site: string, name: string): Promise<ClaimStart> {
	return (await sbx.post(sbxUrl(site, "/api/username/claim"), { name })).data;
}

/** Finish a claim once the code is in ~<name>/.lumid-claim on one of the hosts. */
export async function verifyClaim(site: string, name: string): Promise<{ user: string; verified_on: string; hint: string }> {
	return (await sbx.post(sbxUrl(site, "/api/username/claim/verify"), { name })).data;
}

function makeClient(): AxiosInstance {
	// No baseURL: sbxUrl() builds the whole path, because the home/other split
	// above is not expressible as one prefix.
	const c = axios.create({ timeout: 180_000 });
	c.interceptors.request.use(async (cfg) => {
		const t = await getFlowmeshBearer();
		if (t) {
			cfg.headers = cfg.headers ?? {};
			(cfg.headers as Record<string, string>).Authorization = `Bearer ${t}`;
		}
		return cfg;
	});
	// Same single 401 retry fm.ts uses. A sandbox create can take tens of seconds
	// (it waits out the caller's own terminating pods), which is long enough for a
	// session bearer minted at page load to age out mid-request.
	c.interceptors.response.use(
		(res) => res,
		async (err: AxiosError) => {
			const cfg = err.config as (typeof err.config & { _retried?: boolean }) | undefined;
			if (err.response?.status === 401 && cfg && !cfg._retried) {
				cfg._retried = true;
				const fresh = await getFlowmeshBearer(true);
				if (fresh) {
					cfg.headers = cfg.headers ?? {};
					(cfg.headers as Record<string, string>).Authorization = `Bearer ${fresh}`;
					return c.request(cfg);
				}
			}
			return Promise.reject(err);
		},
	);
	return c;
}

const sbx = makeClient();

/** This site's storage: shared folders + mirror + registry (everyone), the caller's own usage rows, every
 *  user's rows for admins. Fed every 10 min by k8s-lift/storage-status; `public` is null until the first run. */
export async function getStorage(site: string): Promise<import("../lib/storage-status").StorageStatus> {
	return (await sbx.get(sbxUrl(site, "/api/storage"))).data;
}

export async function whoami(site = PUBLIC_SANDBOX_SITE): Promise<{ email: string; user: string; admin: boolean }> {
	return (await sbx.get(sbxUrl(site, "/api/whoami"))).data;
}

/**
 * One site's sandboxes, shaped for `fanoutForSites` (fm.ts).
 *
 * Returns the rows, not the envelope: the site's `gpus_free` is copied onto each
 * row so nothing is lost by flattening. Rows are tagged with `site`, which is
 * what makes a merged list actionable — a delete has to go back to the site it
 * came from.
 */
export async function listSandboxesForSite(site: string): Promise<Sandbox[]> {
	const r = await sbx.get<SandboxList>(sbxUrl(site, "/api/sandboxes"));
	const gpusFree = r.data?.gpus_free ?? "";
	// Envelope-level, so it survives a site with zero sandboxes. See gpuProfiles above.
	if (r.data?.gpu && typeof r.data.gpu.max_per_sandbox === "number") {
		gpuProfiles.set(site, { ...r.data.gpu, gpus_free: gpusFree });
	}
	if (r.data?.images?.catalog?.length) siteImages.set(site, r.data.images);
	if (r.data?.data_sources) siteSources.set(site, r.data.data_sources);
	if (r.data?.datasets) siteDatasets.set(site, r.data.datasets);
	if (typeof r.data?.datasets_writable === "boolean") {
		siteDatasetsWritable.set(site, r.data.datasets_writable);
	}
	if (r.data?.ports) sitePortPools.set(site, r.data.ports);
	if (r.data?.cpu && Array.isArray(r.data.cpu.sizes)) siteCpu.set(site, r.data.cpu);
	if (r.data?.size_defaults) siteSizeDefaults.set(site, r.data.size_defaults);
	if (r.data?.ttl && typeof r.data.ttl.cpu_max_hours === "number") siteTtl.set(site, r.data.ttl);
	if (r.data?.docker && typeof r.data.docker.enabled === "boolean") siteDocker.set(site, r.data.docker);
	if (r.data?.stores && Array.isArray(r.data.stores.paths)) siteStores.set(site, r.data.stores);
	if (r.data?.gpu_evict && typeof r.data.gpu_evict.enabled === "boolean") siteGpuEvict.set(site, r.data.gpu_evict);
	if (Array.isArray(r.data?.ended)) siteEnded.set(site, r.data.ended);
	if (r.data?.create && typeof r.data.create.frozen === "boolean") siteCreate.set(site, r.data.create);
	return (r.data?.sandboxes ?? []).map((s) => ({ ...s, site, gpus_free: s.gpus_free ?? gpusFree }));
}

/** A sandbox row as the ADMIN view returns it: every renter's, with who and how big. */
export interface AdminSandbox extends Sandbox {
	namespace: string;
	/** Unix-style user the sandbox belongs to (the namespace suffix). */
	user: string;
	/** The renter's lum.id email; null when the site cannot say (never a guess). */
	email: string | null;
	/** Kubernetes quantities as requested, e.g. "4" and "16Gi". */
	cpu: string | null;
	memory: string | null;
}

/**
 * Every sandbox at a site, and who rented it — admin+ only (`GET /api/admin/sandboxes`).
 * A non-admin gets 403 from the service itself; the tab only calls this for admins.
 */
export async function listAllSandboxesForSite(site: string): Promise<AdminSandbox[]> {
	const r = await sbx.get<{ sandboxes: AdminSandbox[] }>(sbxUrl(site, "/api/admin/sandboxes"));
	return (r.data?.sandboxes ?? []).map((b) => ({ ...b, site }));
}

export async function createSandbox(site: string, req: CreateSandboxRequest): Promise<(Sandbox & { gpu_note?: string; docker_note?: string }) | import("../lib/sandbox-line").SandboxWaiting> {
	return (await sbx.post(sbxUrl(site, "/api/sandboxes"), req)).data;
}

// ---------------------------------------------------------------------------
// THE SBX FRONT DOOR (GB10 and AMD 395 rentals, lib/legacy-gpu.ts)
// ---------------------------------------------------------------------------
// Identity serves /api/v1/me/sbx/sandboxes on the same origin as every other /me call, with the
// session cookie (credentials: include). The body is sbx's native JSON, and answers are the sbx
// sandbox JSON, plain or inside the usual {ret_code, message, data} envelope: both are read.

/** An sbx refusal: the HTTP status and the answer's JSON, for lib/legacy-gpu errorWords(). */
export class SbxError extends Error {
	status: number;
	body: unknown;
	constructor(status: number, body: unknown) {
		super(`sbx ${status}`);
		this.name = "SbxError";
		this.status = status;
		this.body = body;
	}
}

// Same origin rule as api/me.ts ME_BASE (not imported: me.ts needs vite's env, which the node tests lack).
const SBX_FRONT_BASE = ((import.meta as any).env?.VITE_ME_API_BASE as string | undefined) || "https://lum.id";

async function sbxFront<T>(method: string, path: string, body?: unknown, what = "sandboxes"): Promise<T> {
	const r = await fetch(`${SBX_FRONT_BASE}/api/v1/me/sbx/${what}${path}`, {
		method,
		headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
		body: body !== undefined ? JSON.stringify(body) : undefined,
		credentials: "include",
	});
	let json: any = {};
	try { json = await r.json(); } catch { /* empty / non-JSON body */ }
	const enveloped = json && typeof json === "object" && "ret_code" in json;
	if (!r.ok || (enveloped && json.ret_code !== 0)) {
		const detail = enveloped && json.data && typeof json.data === "object" ? { ...json.data, ...json } : json;
		throw new SbxError(r.ok ? 400 : r.status, detail);
	}
	return (enveloped ? json.data ?? {} : json) as T;
}

/** Make an sbx sandbox: a whole GB10 / AMD 395 machine (lib/legacy-gpu createBodyFor), or a sandbox on the sandbox
 *  service's own servers (lib/sbx-create sbxCreateBody). */
export function createSbxSandbox(body: SbxCreateBody | Record<string, unknown>): Promise<SbxSandbox> {
	return sbxFront<SbxSandbox>("POST", "", body);
}

/** This account's live sbx sandboxes. */
export async function listSbxSandboxes(): Promise<SbxSandbox[]> {
	const r = await sbxFront<{ sandboxes?: SbxSandbox[] }>("GET", "?state=live");
	return r.sandboxes ?? [];
}

/** The servers this account's sandboxes may run on now, and what is free on each. */
export async function listSbxHardware(): Promise<HwServer[]> {
	const r = await sbxFront<{ servers?: HwServer[] }>("GET", "", undefined, "hardware");
	return r.servers ?? [];
}

/** Kill an sbx sandbox by its sbx id. */
export async function deleteSbxSandbox(id: string): Promise<void> {
	await sbxFront<unknown>("DELETE", `/${encodeURIComponent(id)}`);
}

export async function deleteSandbox(site: string, name: string): Promise<void> {
	await sbx.delete(sbxUrl(site, `/api/sandboxes/${encodeURIComponent(name)}`));
}

/** Re-mirror the caller's lum.id SSH keys into that site's gateway. Per-site: each
 *  site's gateway holds its own authorized_keys Secret. */
/** Publish exactly these container ports on a RUNNING sandbox (empty = none). Kept ports keep their public number. */
export async function setSandboxPorts(site: string, name: string, ports: { port: number; label?: string }[]): Promise<SandboxPort[]> {
	return (await sbx.put(sbxUrl(site, `/api/sandboxes/${encodeURIComponent(name)}/ports`), { ports })).data?.ports ?? [];
}

export async function syncKeys(site: string): Promise<{ user: string; keys_authorized: number; hint?: string | null }> {
	return (await sbx.post(sbxUrl(site, "/api/keys/sync"))).data;
}

/**
 * What a user types to get in, per site. One port per site for everyone; the key
 * decides whose pod.
 *
 * `null` means the site has no published SSH entry point and the only way in is
 * `kubectl exec` — saying so is better than printing a command that cannot work.
 *
 * KEEP THIS IN STEP WITH ts-egress-sites.yaml. Every entry here is a socat
 * sidecar plus a nodePort on the cloud `site-sshfwd` Service; if a port moves
 * there and not here, the UI hands users a command that silently fails.
 */
/** The one login for every site (SSH front door, 2026-12-16): the key names the person, NAME (or SITE/NAME) the sandbox.
 *  8443 is open from networks that block the old per-site ports (home 31223, office 31226), which still work as a fallback; NUS has no other port (2222/31222 retired 2026-12-16). */
const FRONT_DOOR = "ssh -t -p 8443 gw@lum.id 'ctl enter NAME'";

const SITE_SSH: Record<string, string | null> = {
	// site-sshfwd nodePort 31223 -> socat -> home k3s 31223 -> sandbox-gateway sshd.
	home: FRONT_DOOR,
	// NUS is reached only through the front door on :8443 (LB frontend nus-ssh-8443 -> front-door-be). The direct
	// gateway ports 2222/31222 were retired 2026-12-16; the NUS campus network lets only 22/80/443/993/8080/8443 out anyway.
	nus: FRONT_DOOR,
	// CORRECTED 2026-09-13. This was `null`, with a comment claiming office had
	// "a sandbox-control but no gateway of its own". That has not been true
	// since office's gateway went in: lumid-sandboxes/sandbox-gateway-ssh is a
	// nodePort 31226, relayed by socat-office-sbxssh (ts-egress-sites.yaml) to
	// lum.id:31226, and verified end to end — `ssh-keyscan -p 31226 lum.id`
	// answers, and the e2e suite runs its whole office matrix through it
	// (deploy_infra k8s-lift/sandbox-control/e2e).
	//
	// The stale `null` told every office user their only option was kubectl,
	// for a working SSH path. A wrong "this is impossible" is worse than a
	// missing entry: nobody tries again.
	//
	// 31226 and not 31223: each socat here shares ONE pod, so two sites cannot
	// both bind the same listener port. office is 31225/31226 (control/ssh),
	// clear of home's 31223/31224.
	office: FRONT_DOOR,
	// The AMD lab (2026-12-15) can't be dialled, so its gateway rides the amd-tunnel: lum.id:31227 (LB frontend
	// sbxssh-31227) -> cloud NodePort amd-tunnel-ssh -> wss tunnel -> amd-205 NodePort 31227 -> sandbox-gateway.
	amd: FRONT_DOOR,
};

export function sshCommandForSite(site?: string): string | null {
	return SITE_SSH[site ?? PUBLIC_SANDBOX_SITE] ?? null;
}

/** Back-compat: home's command, which is what every existing caller meant. */
export const SSH_COMMAND = SITE_SSH.home as string;

// ---------------------------------------------------------------------------
// ONE ROW SHAPE FOR TWO SOURCES
// ---------------------------------------------------------------------------
// A shell on home/office/NUS is a k8s pod from sandbox-control. A shell on vast
// is a FlowMesh SSH task — there is no sessions API, so its connection details
// are published through the task's own `latest_update.ssh` by the worker
// (worker/executors/ssh_executor.py: emit_update(task_id, {"ssh": …})).
//
// Those are two mechanisms and ONE user-facing concept. Rendering them as two
// lists would make the user learn our plumbing, so both normalise to this.

export type ShellKind = "sandbox" | "flowmesh-ssh" | "sbx";

export interface ComputeShell {
	/** Stable across polls and unique across sites. */
	key: string;
	site: string;
	kind: ShellKind;
	name: string;
	/** Lowercased-vocabulary-free: whatever the source calls it. Render via a pill. */
	state: string;
	/** The command to type, or null when the source published none. */
	connect: string | null;
	/** Epoch MILLISECONDS, normalised from a pod annotation (epoch seconds, as a
	 *  string) or a task's ISO timestamp. */
	expiresAt: number | null;
	/** null means "you" — the sandbox API only ever returns the caller's own. */
	owner: string | null;
	/** One line of context: why it is queued, which worker, which pod. */
	detail: string | null;
	gpu: number | null;
	node: string | null;
	/** What it runs on, where the source says so without the GPU fields above (sbx rows, idle machines). */
	gpuKind?: "cpu" | "gpu";
	/** The card model of an idle machine ("" / null = not said). */
	gpuModel?: string | null;
	/** Public TCP ports, sandbox-only — a FlowMesh SSH task publishes none. */
	ports?: SandboxPort[] | null;
	/** Epoch MILLISECONDS of the last sweep that saw this box busy, or could not
	 *  tell. null when idle is not tracked for this row (CPU boxes, SSH tasks). */
	lastActive?: number | null;
	/** Seconds of observed inactivity after which a GPU box may be reclaimed. */
	idleEvictSec?: number | null;
	/** False means the rule is being REPORTED but not enforced — the UI must say
	 *  so, or it promises a reclaim that will not happen. */
	idleEvictEnabled?: boolean | null;
	/** Only set for kind "sandbox"; the delete button needs it. */
	sandbox?: Sandbox;
	/** Only set for kind "sbx": its sbx id, which Delete kills. */
	sbxId?: string;
	/** Only set for kind "sbx": what happens when it sits idle, and whether its home folder outlives it (lib/sbx-create SbxLife). */
	sbxLife?: { gpu: boolean; pauses: boolean | null; homeKept: boolean | null };
}

function epochFromSeconds(v?: string | null): number | null {
	if (!v) return null;
	const n = Number(v);
	return Number.isFinite(n) ? n * 1000 : null;
}

function epochFromIso(v?: string | null): number | null {
	if (!v) return null;
	const t = Date.parse(v);
	return Number.isNaN(t) ? null : t;
}

/**
 * The one-line context under a sandbox's state pill.
 *
 * A Failed (or unreachable) sandbox used to show a bare red pill and the pod name, because the
 * API returned nothing more. It now says what Kubernetes recorded, so the person is not left to
 * guess whether to retry, resize or ask an operator.
 */
export function sandboxDetail(s: Sandbox): string | null {
	if (s.phase === "Queued") {
		return [s.gpus_free && `${s.gpus_free} GPUs free.`, s.waiting_for].filter(Boolean).join(" ") || null;
	}
	if (s.reason) {
		return [s.reason, s.hint ?? s.message].filter(Boolean).join(" - ");
	}
	return s.pod;
}

export function sandboxToShell(s: Sandbox): ComputeShell {
	const site = s.site ?? PUBLIC_SANDBOX_SITE;
	return {
		key: `${site}:${s.pod}`,
		site,
		kind: "sandbox",
		name: s.name,
		state: s.phase,
		connect: sshCommandForSite(site),
		expiresAt: epochFromSeconds(s.expires_at),
		lastActive: epochFromSeconds(s.last_active),
		idleEvictSec: s.idle_evict_sec ?? null,
		idleEvictEnabled: s.idle_evict_enabled ?? null,
		owner: null,
		detail: sandboxDetail(s),
		gpu: s.gpu || null,
		node: s.node ?? null,
		ports: s.ports ?? null,
		sandbox: s,
	};
}

/** A FlowMesh SSH session is usable only while its task is live AND its lease has
 *  not expired — the same test ssh-tab applies. */
export function isSshTaskActive(t: FmTask): boolean {
	if (!["RUNNING", "DISPATCHED", "PENDING", "QUEUED"].includes(String(t.status))) return false;
	const exp = t.latest_update?.ssh?.expires_at;
	if (!exp) return true;
	const ms = Date.parse(exp);
	return Number.isNaN(ms) ? true : ms > Date.now();
}

/** The AMD boxes accept no inbound connection: the advertised host:port is not reachable, only the
 *  session's address on the box's container network, through the AMD jump host and the box itself. */
function sshConnectFor(site: string, s: FmSshInfo): string {
	if (site === "amd") {
		return `ssh -J luyao@aup-sha.amd.com,luyao@${s.host} -p ${s.port} appuser@172.17.0.2`;
	}
	return `ssh -p ${s.port} ${s.username ?? "flowmesh"}@${s.host}`;
}

export function sshTaskToShell(t: FmTask): ComputeShell {
	const s: FmSshInfo = t.latest_update?.ssh ?? {};
	const site = t.site ?? "vast";
	return {
		key: `${site}:${t.task_id}`,
		site,
		kind: "flowmesh-ssh",
		name: t.task_id.slice(0, 12),
		state: String(t.status),
		connect: s.host && s.port ? sshConnectFor(site, s) : null,
		expiresAt: epochFromIso(s.expires_at),
		owner: t.owner_id ?? null,
		detail: [t.assigned_worker, s.mode].filter(Boolean).join(" · ") || null,
		gpu: null,
		node: t.assigned_worker ?? null,
	};
}

/** Only SSH tasks, only the ones this view should show. */
export function sshTasksToShells(tasks: FmTask[]): ComputeShell[] {
	return tasks.filter((t) => t.task_type === "ssh").map(sshTaskToShell);
}

// ---- Idle boxes (amd, 2026-12-12) ------------------------------------------
// A sandbox site shows a box whether or not anyone is using it: the box is a
// persistent object (a pod). An SSH-only site has no such object — a FlowMesh
// SSH site is three machines and a task queue — so filtered to live tasks the
// page showed NOTHING until someone opened a session and hid the boxes again
// when it expired. This renders the machines themselves, from the worker
// registry, and marks them free/busy.

/** Worker states in which the box is up and taking no task. Anything else
 *  (BUSY, OFFLINE, DRAINING…) is reported as-is rather than folded into "free",
 *  which is the difference between "rent me" and "renting now". */
const IDLE_WORKER_STATES = new Set(["IDLE"]);

/** A box that is up but holding no session. `connect` is null on purpose: there
 *  is no port to hand out until a session exists, and printing a command that
 *  cannot work is worse than saying so (see the ssh-tab note on stale `null`). */
export function workerToShell(w: FmWorker): ComputeShell {
	const site = w.site ?? "vast";
	const alias = w.alias || w.node_alias || w.id;
	const gpuName = w.hardware?.gpu?.devices?.[0]?.name ?? null;
	const cores = w.hardware?.cpu?.logical_cores ?? null;
	const memGb = w.hardware?.memory?.total_bytes
		? Math.round(w.hardware.memory.total_bytes / 1024 ** 3)
		: null;
	return {
		key: `${site}:worker:${w.id}`,
		site,
		kind: "flowmesh-ssh",
		name: alias,
		// "IDLE" already reads as free next to a DISPATCHED session, and the pill
		// gets its own muted tone. Do not invent a synonym the API does not use.
		state: String(w.status),
		connect: null,
		expiresAt: null,
		owner: null,
		detail: [
			IDLE_WORKER_STATES.has(String(w.status)) ? "free — no session open" : String(w.status).toLowerCase(),
			gpuName,
			cores ? `${cores} cores` : null,
			memGb ? `${memGb} GiB` : null,
		].filter(Boolean).join(" · "),
		gpu: w.hardware?.gpu?.devices?.length || null,
		gpuKind: w.hardware?.gpu?.devices?.length ? "gpu" : w.hardware?.cpu ? "cpu" : undefined,
		gpuModel: gpuName,
		node: alias,
	};
}

/** Boxes with no live session, so the machine is still visible while unused.
 *  A box already carrying a live SSH task is dropped: that task's own row is the
 *  truth about it, and two rows for one machine is exactly the "two rows for one
 *  fault" shape the scorecard notes warn about. */
export function idleWorkerShells(workers: FmWorker[], liveTasks: FmTask[]): ComputeShell[] {
	const busy = new Set(
		liveTasks.filter(isSshTaskActive).map((t) => t.assigned_worker).filter(Boolean) as string[],
	);
	return workers
		.filter((w) => !busy.has(w.id) && !busy.has(w.alias ?? "") && !busy.has(w.node_alias ?? ""))
		.map(workerToShell);
}

// ---- Why a box is stuck or ended, and keeping one longer (sandbox-control 2026-11-29: B3 + B5) ----------------

/** One ended box, as the site recorded it the moment it was deleted. */
export interface EndedBox {
	name: string;
	/** epoch seconds */
	ended_at: number;
	/** "reached its time limit", "stopped for low GPU use: …", "stopped after 30 min idle", "you deleted it", … */
	why: string;
	by: "owner" | "expiry" | "gpu-evict" | "idle-evict" | string;
	node?: string | null;
	created_at?: string | null;
	expires_at?: string | null;
	gpu?: string | null;
	last_state?: { reason?: string; message?: string; hint?: string } | null;
}
const siteCreate = new Map<string, SiteCreateInfo>();
/** The site's create freeze as its last list answer said it; null = not said (the old form stays). */
export function createForSite(site: string): SiteCreateInfo | null {
	return siteCreate.get(site) ?? null;
}
const siteEnded = new Map<string, EndedBox[]>();
export function endedForSite(site: string): EndedBox[] {
	return siteEnded.get(site) ?? [];
}

export interface WhyContainerState {
	state: "waiting" | "running" | "ended";
	reason?: string | null;
	message?: string | null;
	exit_code?: number | null;
	at?: string | null;
	since?: string | null;
}
export interface WhyContainer {
	name: string;
	/** a setup step that runs before the sandbox (home, scratch, user) */
	init: boolean;
	ready: boolean;
	restarts: number;
	now?: WhyContainerState;
	before?: WhyContainerState;
}
export interface WhyReport {
	name: string;
	exists: boolean;
	phase?: string;
	node?: string | null;
	summary: string;
	failure?: { reason?: string; message?: string; hint?: string } | null;
	waiting_for?: string | null;
	containers?: WhyContainer[];
	events?: { type: string; reason: string; message: string; count: number; at: string }[];
	/** container name (or "<name> (before the last restart)") -> its last lines */
	logs?: Record<string, string>;
	expires_at?: string | null;
	ended: EndedBox[];
}

/** Everything the site knows about why a box is stuck, failing or gone. */
export async function getSandboxWhy(site: string, name: string): Promise<WhyReport> {
	return (await sbx.get<WhyReport>(sbxUrl(site, `/api/sandboxes/${encodeURIComponent(name)}/why`))).data;
}

/** Keep a box `hours` more hours from now (never shortens; a GPU box not while others queue for a GPU). */
export async function extendSandbox(site: string, name: string, hours: number): Promise<{ expires_at: string; extended_by_h: number }> {
	return (await sbx.post(sbxUrl(site, `/api/sandboxes/${encodeURIComponent(name)}/extend`), { hours })).data;
}

// ---- Saved images (sandbox-control 2026-11-29: B1) ---------------------------------------------------------
export interface SavedImage {
	repo: string;
	tags: string[];
	digest: string | null;
	size: number | null;
	pushed_at: string | null;
	pulled_at: string | null;
	/** What to put in "image" to start a box from it. */
	ref: string;
}
export interface MyImages { project: string; images: SavedImage[]; runs_at: string[]; max_gb: number }

/** Your saved images (the same registry serves home and office; NUS answers 501). */
export async function listMyImages(site: string): Promise<MyImages> {
	return (await sbx.get<MyImages>(sbxUrl(site, "/api/images"))).data;
}
export async function deleteMyImage(site: string, repo: string, reference: string): Promise<void> {
	await sbx.delete(sbxUrl(site, `/api/images/${encodeURIComponent(repo)}/${encodeURIComponent(reference)}`));
}
/** Commit a running box and push it to your registry project (home and office; up to the site's size cap). */
export async function saveSandbox(site: string, name: string, image: string, tag: string): Promise<{ job?: string; ref?: string }> {
	return (await sbx.post(sbxUrl(site, `/api/sandboxes/${encodeURIComponent(name)}/save`), { image, tag })).data;
}

/** NUS persistent Docker: your cache per machine, who is using it, the rules (`GET /api/docker-cache`). */
export async function getDockerCache(site: string): Promise<import("../lib/docker-cache").DockerCacheInfo> {
	return (await sbx.get(sbxUrl(site, "/api/docker-cache"))).data;
}

/** Delete your Docker cache on one machine (`DELETE /api/docker-cache/{machine}`); refused while a box uses it. */
export async function clearDockerCache(site: string, machine: string): Promise<{ clearing: string; note: string }> {
	return (await sbx.delete(sbxUrl(site, `/api/docker-cache/${encodeURIComponent(machine)}`))).data;
}
