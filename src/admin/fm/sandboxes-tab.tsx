// Sandboxes — a shell on the fleet, with your files still there next time.
//
// Not admin-gated, and the tab is the same shape as ssh-tab/fleet-tab for that
// reason: `home` is the site anyone may use, so a non-admin sees home and only
// home, while an admin fans out across every site. sandbox-control scopes
// everything to the caller's own identity (own namespace, own quota, own keys,
// own home), so this needs no gate of its own — hiding the tab would only hide a
// user's own work from them.
//
// ---------------------------------------------------------------------------
// TWO SOURCES, ONE LIST.
// ---------------------------------------------------------------------------
// A shell on home/office/NUS is a k8s pod from sandbox-control. A shell on
// `vast` is a FlowMesh SSH task read from `latest_update.ssh` — vast rents boxes
// by the hour and runs no k8s sandbox-control at all. Those are two mechanisms
// and one concept, so both normalise to ComputeShell (api/sandboxes.ts) and land
// in the same table. A user should not have to learn which plumbing produced
// their shell.
//
// Only `vast` is polled for SSH tasks, deliberately. `/fm/<site>/api/v1/tasks`
// is the ONLY tasks path and it has no server-side filter — office's list alone
// is 13.8 MB because every row embeds its full raw_yaml. Polling that here every
// 20s to find shells that are not there would be the most expensive request in
// the app. The sites that serve shells through FlowMesh are the sites listed
// below; everywhere else a shell is a sandbox.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { gpuUseLine } from "../../lib/gpu-rental";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import GpusTab from "./gpus-tab";
import { toast } from "sonner";
import { KeyRound, TerminalSquare } from "lucide-react";
import { sandboxSitesWords } from "../../lib/fleet-view";
import {
	PUBLIC_SANDBOX_SITE,
	SANDBOX_SITES,
	USER_SANDBOX_SITES,
	createDataset,
	deleteDataset,
	deleteSandbox,
	createSbxSandbox,
	deleteSbxSandbox,
	listSbxSandboxes,
	SbxError,
	endedForSite,
	extendSandbox,
	getSandboxWhy,
	listMyImages,
	getDockerCache,
	clearDockerCache,
	deleteMyImage,
	saveSandbox,
	type MyImages,
	type WhyReport,
	datasetsForSite,
	datasetsWritableForSite,
	listDatasets,
	portPoolForSite,
	ttlForSite,
	dockerForSite,
	storesForSite,
	gpuProfileForSite,
	isSshTaskActive,
	listSandboxesForSite,
	listAllSandboxesForSite,
	idleWorkerShells,
	sandboxToShell,
	sshCommandForSite,
	sshTaskToShell,
	syncKeys,
	uploadDatasetFile,
	type ComputeShell,
	type DatasetEntry,
	type DatasetLimits,
	type Sandbox,
	type AdminSandbox,
} from "../../api/sandboxes";
import { fanoutForSites, listTasksForSite, listWorkersForSite, type FmFanout, type FmTask, type FmWorker } from "../../api/fm";

// Filtered server-side: an unfiltered task list is refused (see listTasksForSite).
const SSH_TASKS = { task_type: "ssh" } as const;
import { deleteSshKey, listSshKeys, uploadSshKey, type SshKey } from "../../api/ssh-keys";
import { SiteBadge, SiteStrip, TabShell, useFanout } from "./shared";
import UsernameCard from "./username-card";
import PortsEditor from "./ports-editor";
import { portNote } from "../../lib/username";
import { machineName } from "../../lib/fleet-view";
import { containerLine, endedLine, extendChoices, imageLine, saveDefaults } from "../../lib/sandbox-life";
import { cacheLine, cacheRules, clearBlock, type DockerCacheInfo } from "../../lib/docker-cache";
import { httpsUrl, inUseLine, poolLine, portsButtonLabel, portsNextStep } from "../../lib/ports";
import { PUBLIC_SITE } from "./fleet-tab";
import { AMD_SITE } from "./amd-notice";
import { LEGACY_GPU_RATES, LEGACY_MAX_HOURS, LEGACY_OPTIONS_NOTE, createBodyFor, errorWords, isSbxBox, legacyGpuRate, legacyPriceWords, sbxIdFor, sshCommandOf, type SbxSandbox } from "../../lib/legacy-gpu";
import {
	SBX_FOLDERS, SBX_GPU_CHOICES, SBX_IDLE_HOURS, SBX_SIZES, sbxConnect, sbxCreateBody, sbxIsLive, sbxNameProblem, sbxShells, sbxSummary,
	skippedWords, type SbxGpu, type SbxSize,
} from "../../lib/sbx-create";
import { getMyUsername } from "../../api/username";

/** Sites whose shells come from FlowMesh rather than sandbox-control. Admin-only:
 *  vast bills by the hour, which is exactly why it is not on the public tier. */
const SSH_TASK_SITES = ["vast", AMD_SITE];

const EMPTY: FmFanout<FmTask> = { items: [], sites: [] };


/** Live first — a running shell is the only row anyone is looking for. */
/** A titled step of the New sandbox form. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<section>
			<h4 className="eyebrow mb-1.5 text-ink-600">{title}</h4>
			{children}
		</section>
	);
}

/** A row of choice cards (radio semantics): what a card is, and the one fact that decides it. */
function Choices({ children, "aria-label": label }: { children: React.ReactNode; "aria-label": string }) {
	return <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">{children}</div>;
}
function Choice({ selected, onClick, title, detail, disabled }: {
	selected: boolean; onClick: () => void; title: string; detail?: string; disabled?: boolean;
}) {
	return (
		<button type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={onClick}
			className={cn("min-w-[8.5rem] rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
				selected ? "border-plum-400 bg-plum-50 ring-1 ring-plum-300" : "border-ink-200 bg-card hover:border-ink-300 hover:bg-ink-50")}>
			<span className={cn("block text-meta font-medium", selected ? "text-plum-700" : "text-ink-900")}>{title}</span>
			{detail && <span className="block text-caption text-ink-600">{detail}</span>}
		</button>
	);
}

function isLive(r: ComputeShell): boolean {
	if (r.kind === "sandbox") return r.state === "Running" || r.state === "Queued" || r.state === "Pending";
	if (r.kind === "sbx") return sbxIsLive(r.state);
	return ["RUNNING", "DISPATCHED", "PENDING", "QUEUED"].includes(r.state);
}

function StatePill({ r }: { r: ComputeShell }) {
	const s = r.state;
	const tone =
		s === "Running" || s === "RUNNING" || s === "DISPATCHED" ? "bg-gold-50 text-gold-700 border-gold-200"
		// A free box is a POSITIVE state — this is the row you can rent — so it gets
		// the "available" tone, not the grey unknown fallback it would otherwise hit.
		: s === "IDLE" ? "bg-lagoon-50 text-lagoon-700 border-lagoon-200"
		: s === "Queued" || s === "QUEUED" || s === "Pending" || s === "PENDING" ? "bg-ember-50 text-ember-700 border-ember-200"
		: s === "Failed" || s === "FAILED" ? "bg-brick-50 text-brick-700 border-brick-200"
		// Terminating is its own state, not a failure: the user asked for this and
		// it takes ~30s. Muted rather than red so it does not read as an error.
		: s === "Terminating" ? "bg-ink-100 text-ink-600 border-ink-200"
		: "bg-ink-50 text-ink-600 border-ink-200";
	return (
		<span className={`rounded border px-1.5 py-0.5 text-xs ${tone}`} title={r.detail ?? undefined}>
			{s}
		</span>
	);
}

function FailureNote({ s }: { s: Sandbox }) {
	const failed = s.phase === "Failed";
	return (
		<div className={`mt-1 max-w-sm text-xs ${failed ? "text-brick-700" : "text-ember-700"}`}>
			<div>
				<span className="font-medium">{s.reason}</span>
				{s.hint ? ` - ${s.hint}` : ""}
			</div>
			{(s.message || s.events?.length) && (
				<details className="mt-0.5 text-ink-600">
					<summary className="cursor-pointer select-none">technical details</summary>
					{s.message && <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-micro">{s.message}</pre>}
					{s.container && (
						<div className="mt-1 font-mono text-micro">
							container {s.container.container}: {s.container.state} {s.container.reason}
							{s.container.exit_code != null ? ` (exit ${s.container.exit_code})` : ""}
						</div>
					)}
					{s.events?.map((e, i) => (
						<div key={i} className="mt-1 font-mono text-micro">
							{e.at.slice(11, 19)}Z {e.reason}{e.count > 1 ? ` x${e.count}` : ""}: {e.message}
						</div>
					))}
				</details>
			)}
		</div>
	);
}

function fmtBytes(n?: number): string {
	if (!n) return "—";
	const u = ["B", "KB", "MB", "GB", "TB"];
	let i = 0, v = n;
	while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
	return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}

/** "idle 22m" / "reclaim in 8m" / "" when idle is not tracked for this row.
 *
 *  A GPU nobody is using is the most expensive idle thing in the fleet, so an
 *  unused GPU sandbox becomes reclaimable after `idleEvictSec` of observed
 *  inactivity. `lastActive` is refreshed by sandbox-control on every sweep in
 *  which the box was busy OR could not be observed -- so an unreachable box
 *  looks permanently active here, which is deliberate: it is never reclaimed on
 *  a reading we did not get.
 *
 *  When the rule is not being enforced this says so. Showing a countdown for a
 *  reclaim that will not happen would be worse than showing nothing.
 *
 *  Every label carries `hint`, because a countdown the reader cannot act on is
 *  only half the message: it says the box will go without saying what would
 *  keep it. The four signals below are the ones sandbox-control actually ORs,
 *  kept in step with `_pod_is_active` -- an open session is detected as a
 *  process holding a controlling TTY, NOT as a connection to port 22, because
 *  the gateway bridges in with `kubectl exec -it` and no sandbox pod runs an
 *  sshd for a socket to land on. */
function idleLabel(r: ComputeShell): { text: string; warn: boolean; hint: string } | null {
	if (!r.gpu || r.lastActive == null || !r.idleEvictSec) return null;
	const idleSecs = Math.floor((Date.now() - r.lastActive) / 1000);
	if (idleSecs < 60) return null;
	const mins = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}h` : `${n}m`);
	const left = r.idleEvictSec - idleSecs;
	const keeps =
		"Counts as in use: an open shell session, a tmux or screen session (even detached), " +
		"GPU activity, or CPU activity. Checked every couple of minutes; a box we cannot read " +
		"always counts as in use and is never reclaimed on a missing reading.";
	if (!r.idleEvictEnabled) {
		return {
			text: `idle ${mins(Math.floor(idleSecs / 60))} · not enforced`,
			warn: false,
			hint: `Idle reclaim is not enforced at this site, so nothing will be reclaimed. ${keeps}`,
		};
	}
	const after = `Unused GPU sandboxes are reclaimed after ${mins(Math.floor(r.idleEvictSec / 60))} idle. ${keeps}`;
	if (left <= 0) return { text: "idle — reclaimable now", warn: true, hint: after };
	return {
		text: `idle ${mins(Math.floor(idleSecs / 60))} · reclaim in ${mins(Math.ceil(left / 60))}`,
		warn: left < 600,
		hint: after,
	};
}

function expiresIn(ms: number | null): string {
	if (ms === null) return "—";
	const secs = Math.floor((ms - Date.now()) / 1000);
	if (secs <= 0) return "expired";
	const h = Math.floor(secs / 3600);
	return h >= 1 ? `${h}h` : `${Math.max(1, Math.floor(secs / 60))}m`;
}

/** What New sandbox makes. "sbx" = a sandbox on the sandbox service (the only kind at home, office and NUS since
 *  2026-12-22); the other two are whole machines sbx rents through an old site (lib/legacy-gpu.ts). */
type CreateKind = "sbx" | "gb10" | "amd395";

/** The person's own sbx sandboxes (identity /me/sbx/sandboxes), re-read every 20 s and after a create or delete. */
function useSbxList() {
	const [list, setList] = useState<SbxSandbox[]>([]);
	const [error, setError] = useState<string | null>(null);
	const load = useCallback(async () => {
		try { setList(await listSbxSandboxes()); setError(null); }
		catch (e) { setError(e instanceof SbxError ? errorWords(e.status, e.body) : "the sandbox service did not answer"); }
	}, []);
	useEffect(() => {
		void load();
		const t = setInterval(() => { void load(); }, 20_000);
		return () => clearInterval(t);
	}, [load]);
	return { list, error, refresh: load };
}

/** New sandbox on the sandbox service: the same box `ctl new sbx/NAME` makes (lib/sbx-create.ts), so it is entered the
 *  same way. Size, folders, how long it may sit idle, a name; a GPU for admins (sbx rents GPUs to internal accounts). */
function SbxCreateForm({ isAdmin, onCreated }: { isAdmin: boolean; onCreated: () => void }) {
	const [user, setUser] = useState<string | null | undefined>(undefined);
	const [name, setName] = useState("dev");
	const [size, setSize] = useState<SbxSize>("c2m4");
	const [idle, setIdle] = useState<number>(SBX_IDLE_HOURS[0]);
	const [gpu, setGpu] = useState<SbxGpu>("none");
	const [folders, setFolders] = useState(true);
	const [busy, setBusy] = useState(false);
	const [made, setMade] = useState<{ name: string; connect: string; skipped: string[]; homeDir: string | null } | null>(null);
	useEffect(() => {
		let alive = true;
		getMyUsername().then((u) => { if (alive) setUser(u.username ?? null); }).catch(() => { if (alive) setUser(null); });
		return () => { alive = false; };
	}, []);
	const problem = sbxNameProblem(name);
	async function create() {
		if (!user || problem) return;
		setBusy(true); setMade(null);
		try {
			const res = await createSbxSandbox(sbxCreateBody({ user, name, size, idleHours: idle, gpu, folders }));
			const n = name.trim();
			setMade({ name: n, connect: sbxConnect(n), skipped: skippedWords(res.skipped_mounts), homeDir: res.home_dir || null });
			toast.success(`creating ${n}`);
			onCreated();
		} catch (e: any) {
			toast.error(e instanceof SbxError ? errorWords(e.status, e.body) : "the sandbox service did not answer; try again");
		} finally { setBusy(false); }
	}
	return (
		<div className="space-y-4" data-testid="sbx-create">
			<Section title="Size">
				<Choices aria-label="sandbox size">
					{SBX_SIZES.map((z) => (
						<Choice key={z.size} selected={size === z.size} onClick={() => setSize(z.size)}
							title={`${z.vcpu} vCPU`} detail={`${z.memGi} GiB memory`} />
					))}
				</Choices>
			</Section>
			{isAdmin && (
				<Section title="GPU">
					<Choices aria-label="GPU">
						{SBX_GPU_CHOICES.map((g) => (
							<Choice key={g.value} selected={gpu === g.value} onClick={() => setGpu(g.value)} title={g.label} detail={g.detail} />
						))}
					</Choices>
				</Section>
			)}
			<Section title="Folders">
				<label className="flex max-w-2xl items-start gap-2 text-xs text-ink-700">
					<input type="checkbox" className="mt-0.5" checked={folders} onChange={(e) => setFolders(e.target.checked)} data-testid="sbx-folders" />
					<span>
						{SBX_FOLDERS.map((f, i) => (
							<Fragment key={f.volume}>{i > 0 && " · "}<code className="rounded bg-ink-50 px-1">{f.path}</code> {f.words}</Fragment>
						))}
						<span className="block text-ink-600">A folder your account may not have yet is left out, and you are told which.</span>
					</span>
				</label>
			</Section>
			<Section title="Access">
				<div className="flex flex-wrap items-end gap-3">
					<label className="text-xs text-ink-600">
						Name
						<input value={name} onChange={(e) => setName(e.target.value)} data-testid="sbx-name"
							className="mt-1 block w-36 rounded-md border border-ink-300 px-2 py-1 text-sm font-mono" />
					</label>
					<label className="text-xs text-ink-600">
						{gpu === "none" ? "Pauses after" : "Stops after"}
						<select value={idle} onChange={(e) => setIdle(Number(e.target.value))}
							className="mt-1 block rounded-md border border-ink-300 px-2 py-1 text-sm">
							{SBX_IDLE_HOURS.map((h) => <option key={h} value={h}>{gpu === "none" ? `${h} h idle` : `${h} h`}</option>)}
						</select>
					</label>
					<span className="self-center font-mono text-xs text-ink-700">{problem ? "" : sbxConnect(name.trim())}</span>
				</div>
				{name && problem && <p className="mt-1 text-caption text-brick-700" role="alert">{problem}</p>}
				{user === null && (
					<p className="mt-2 text-caption text-ember-700" data-testid="sbx-no-username">
						Choose your username first (Your username, above): the sandbox service names your boxes by it.
					</p>
				)}
			</Section>
			<div className="flex flex-wrap items-end justify-between gap-3 border-t border-ink-200 pt-3">
				<p className="min-w-0 max-w-md text-meta text-ink-800" data-testid="create-summary">{sbxSummary({ size, idleHours: idle, gpu, folders })}</p>
				<Button onClick={() => void create()} disabled={busy || !user || !!problem} data-testid="sbx-create-button">
					{busy ? "creating…" : "Create sandbox"}
				</Button>
				{made && (
					<div className="mt-2 w-full space-y-1 rounded-md border border-gold-200 bg-gold-50 px-3 py-2 text-xs text-ink-800" role="status" data-testid="sbx-made">
						<div className="flex flex-wrap items-center gap-2">
							<span className="min-w-0 flex-1">
								{made.name} is being created. Connect with <code className="break-all rounded bg-card px-1 font-mono">{made.connect}</code>
							</span>
							<Button size="sm" variant="secondary" onClick={async () => {
								try { await navigator.clipboard.writeText(made.connect); toast.success("Copied"); }
								catch { toast.error("Clipboard failed"); }
							}}>Copy</Button>
						</div>
						{made.homeDir && <div>Your old home is at <code className="rounded bg-card px-1">{made.homeDir}</code>.</div>}
						{made.skipped.map((w) => <div key={w} className="text-ember-700">Not mounted: {w}</div>)}
					</div>
				)}
			</div>
			<p className="text-xs text-ink-600" data-testid="sbx-old-boxes-note">
				New boxes come from the sandbox service only. Old SSH boxes at home, office and NUS keep running until they expire;
				copy what you need from them to your home or a new box (<code className="rounded bg-ink-50 px-1">rsync -e &apos;ssh -p 8443&apos;</code> through gw@lum.id).
			</p>
		</div>
	);
}

export default function SandboxesTab({ isAdmin }: { isAdmin: boolean }) {
	// office is user-tier now; the GPU reservation is enforced in sandbox-control,
	// not by hiding the site. NUS stays admin-only.
	const sites = isAdmin ? SANDBOX_SITES : USER_SANDBOX_SITES;
	const [target, setTarget] = useState(PUBLIC_SANDBOX_SITE);
	const [busy, setBusy] = useState(false);
	// A GB10 / AMD 395 box just rented through sbx: its name and the ssh command to type.
	const [sbxMade, setSbxMade] = useState<{ name: string; command: string | null } | null>(null);
	// The create form lives in a dialog. It has grown to eight controls, and as a
	// permanently-open panel it pushed the thing people actually come here for --
	// the list of their running sandboxes -- below the fold. Creating is
	// occasional; looking is constant.
	const [createOpen, setCreateOpen] = useState(false);
	const [createKind, setCreateKind] = useState<CreateKind>("sbx");
	// Which running sandbox's ports are being edited ("site/name"), if any.
	const [editingPorts, setEditingPorts] = useState<string | null>(null);
	// B5 (2026-11-29): the "Why?" report under a row, keyed site/name.
	const [whyOpen, setWhyOpen] = useState<string | null>(null);
	const [why, setWhy] = useState<WhyReport | null>(null);
	const [whyErr, setWhyErr] = useState<string | null>(null);
	const [name, setName] = useState("dev");
	const [ttl, setTtl] = useState(8);
	// SSH keys live here, not only in account settings. Without a key the whole
	// tab is decorative: you can create a sandbox and then cannot get into it,
	// which is exactly the dead end it produced in practice -- the gateway
	// answers, offers its host key, and refuses with `Permission denied
	// (publickey)`, which reads like a broken gateway rather than a missing key.
	const [keys, setKeys] = useState<SshKey[] | null>(null);
	const [keysOpen, setKeysOpen] = useState(false);
	const [newKey, setNewKey] = useState("");
	const [newKeyTitle, setNewKeyTitle] = useState("");
	const [keyBusy, setKeyBusy] = useState(false);

	// DATASETS ARE MANAGEABLE HERE, not only listable. `/datasets` is mounted
	// read-only inside every sandbox and stays that way -- one `rm -rf` in one box
	// must not be able to destroy a corpus every other box depends on -- so the
	// write path goes through sandbox-control, which holds the only writable
	// handle to the shared tier. Before this, publishing meant having NAS root,
	// and the documented route was "ask an operator".
	const [dsOpen, setDsOpen] = useState(false);
	// "Public ports" sits in the toolbar so it is findable with no sandbox running — before 2026-11-28 it lived only
	// inside the create form and on a running row, and a user with neither open saw no port control at all.
	const [portsOpen, setPortsOpen] = useState(false);
	// B1 (2026-11-29): saved images. One registry serves home and office, so ask home (office if home is down).
	const [imagesOpen, setImagesOpen] = useState(false);
	const [myImages, setMyImages] = useState<MyImages | null>(null);
	const [imagesErr, setImagesErr] = useState<string | null>(null);
	const IMAGE_SITES = ["home", "office"];
	async function loadImages() {
		setImagesErr(null);
		for (const site of IMAGE_SITES) {
			try { setMyImages(await listMyImages(site)); return; } catch (e: any) { setImagesErr(e?.response?.data?.detail ?? "the registry did not answer"); }
		}
	}
	// NUS persistent Docker (2026-11-30): the user's kept /var/lib/docker per machine. Only where the site offers it.
	const [dcOpen, setDcOpen] = useState(false);
	const [dockerCache, setDockerCache] = useState<DockerCacheInfo | null>(null);
	const [dcErr, setDcErr] = useState<string | null>(null);
	const dcSite = sites.find((x) => dockerForSite(x)?.cache);
	async function loadDockerCache() {
		if (!dcSite) return;
		setDcErr(null);
		try { setDockerCache(await getDockerCache(dcSite)); }
		catch (e: any) { setDcErr(e?.response?.data?.detail ?? "the site did not answer"); }
	}
	const [dsBusy, setDsBusy] = useState(false);
	const [dsName, setDsName] = useState("");
	const [dsNote, setDsNote] = useState("");
	// Which dataset a file picker is currently aimed at. One ref for the whole
	// list: a hidden input per row is a lot of DOM for a button most rows never
	// get.
	const [dsUploadTo, setDsUploadTo] = useState("");
	const [dsLimits, setDsLimits] = useState<DatasetLimits | null>(null);
	const dsFileRef = useRef<HTMLInputElement | null>(null);
	// Bumped after every mutation so the render reads the refreshed module cache.
	// The 20 s sandbox poll also refills it, but waiting out a poll to see the
	// thing you just uploaded reads as a failed upload.
	const [dsTick, setDsTick] = useState(0);

	const reloadDatasets = useCallback(async () => {
		try {
			const r = await listDatasets(target);
			setDsLimits(r.limits ?? null);
		} catch {
			// A site with no dataset tier answers 404/501 here. Not an error worth
			// showing: the panel simply has nothing to manage.
		}
		setDsTick((v) => v + 1);
	}, [target]);

	// Re-read when the site changes: datasets are per-site and NOT replicated, so
	// office's list is a different shelf from home's.
	useEffect(() => { if (dsOpen) void reloadDatasets(); }, [dsOpen, reloadDatasets]);

	async function onCreateDataset() {
		const n = dsName.trim().toLowerCase();
		if (!n) return;
		setDsBusy(true);
		try {
			await createDataset(target, n, dsNote.trim());
			setDsName(""); setDsNote("");
			await reloadDatasets();
			toast.success(`published ${n} on ${target}`);
		} catch (e: any) {
			toast.error(e?.response?.data?.detail ?? `could not publish ${n}`);
		} finally {
			setDsBusy(false);
		}
	}

	async function onUploadDatasetFiles(files: FileList | null) {
		if (!files?.length || !dsUploadTo) return;
		const into = dsUploadTo;
		setDsBusy(true);
		try {
			// Sequential, not parallel: these go to one NFS export through one pod,
			// and a fan-out of large PUTs buys nothing but a less legible failure.
			for (const f of Array.from(files)) {
				await uploadDatasetFile(target, into, f.name, f);
			}
			await reloadDatasets();
			toast.success(`uploaded ${files.length} file(s) to ${into}`);
		} catch (e: any) {
			// A partial batch is possible and the message must not imply otherwise.
			toast.error(e?.response?.data?.detail ?? `upload to ${into} failed — some files may have landed`);
		} finally {
			setDsBusy(false);
			setDsUploadTo("");
			if (dsFileRef.current) dsFileRef.current.value = "";
		}
	}

	async function onDeleteDataset(d: DatasetEntry) {
		// Type-the-name, not a yes/no. This deletes files on a SHARED export that
		// has no snapshot and no undo, and the cost of a misclick is somebody
		// else's corpus.
		const typed = window.prompt(
			`Delete dataset "${d.name}" and its ${d.files ?? 0} file(s) from ${target}? `
			+ "This cannot be undone. Type the name to confirm:");
		if (typed?.trim() !== d.name) return;
		setDsBusy(true);
		try {
			await deleteDataset(target, d.name);
			await reloadDatasets();
			toast.success(`deleted ${d.name}`);
		} catch (e: any) {
			toast.error(e?.response?.data?.detail ?? `could not delete ${d.name}`);
		} finally {
			setDsBusy(false);
		}
	}

	const loadKeys = useCallback(async () => {
		try { setKeys(await listSshKeys()); } catch { setKeys([]); }
	}, []);
	useEffect(() => { void loadKeys(); }, [loadKeys]);

	async function onAddKey() {
		const pub = newKey.trim();
		// Validate here rather than letting identity 400: the paste is usually
		// either a private key by mistake or a path, and both deserve a specific
		// message instead of "bad request".
		if (pub.startsWith("-----BEGIN")) {
			toast.error("That is a PRIVATE key. Paste the .pub file instead — it starts with ssh-ed25519 or ssh-rsa.");
			return;
		}
		if (!/^(ssh-(rsa|ed25519|dss)|ecdsa-[a-z0-9-]+)\s+\S+/.test(pub)) {
			toast.error("Not a public key. Run: cat ~/.ssh/id_ed25519.pub");
			return;
		}
		setKeyBusy(true);
		try {
			// Default the title to the key's own trailing comment (user@host),
			// which is what people recognise, before falling back to a date.
			const comment = pub.split(/\s+/)[2] ?? "";
			await uploadSshKey({ title: newKeyTitle.trim() || comment || `key-${new Date().toISOString().slice(0, 10)}`, public_key: pub });
			setNewKey(""); setNewKeyTitle("");
			await loadKeys();
			// Upload alone does NOT let you in -- the key still has to reach this
			// site's gateway. Syncing here makes "added" mean "works".
			await syncKeys(target);
			toast.success(`Key added and synced to ${target} — try your ssh command now`);
		} catch (e: any) {
			toast.error(e?.response?.data?.message ?? "could not add that key");
		} finally { setKeyBusy(false); }
	}

	async function onDeleteKey(k: SshKey) {
		if (!confirm(`Delete SSH key "${k.title}"?\n\nAny machine using it loses access to your sandboxes.`)) return;
		try {
			await deleteSshKey(k.id);
			await loadKeys();
			await syncKeys(target);
			toast.success("key removed");
		} catch { toast.error("could not remove that key"); }
	}

	const boxes = useFanout<Sandbox>(() => fanoutForSites(sites, listSandboxesForSite), 20_000);
	// EVERYONE'S sandboxes, admin+ only. The list above is per-caller by design (a user sees their
	// own); an operator deciding who holds which GPU needs the whole site, renter included.
	const everyone = useFanout<AdminSandbox>(
		() => (isAdmin ? fanoutForSites(sites, listAllSandboxesForSite) : Promise.resolve({ items: [], sites: [] })),
		30_000,
	);
	const shells = useFanout<FmTask>(
		() => (isAdmin ? fanoutForSites(SSH_TASK_SITES, (site) => listTasksForSite(site, SSH_TASKS)) : Promise.resolve(EMPTY)),
		20_000,
	);
	// The boxes themselves, so an idle machine is still visible. A sandbox site
	// gets this for free (the pod exists); an SSH-only site does not — see
	// idleWorkerShells. Admin-only, same reason as the task list above.
	const boxRoster = useFanout<FmWorker>(
		() => (isAdmin ? fanoutForSites(SSH_TASK_SITES, listWorkersForSite) : Promise.resolve({ items: [], sites: [] })),
		20_000,
	);

	const sbxList = useSbxList();
	const [lumidUser, setLumidUser] = useState<string | null>(null);
	useEffect(() => { getMyUsername().then((u) => setLumidUser(u.username ?? null)).catch(() => {}); }, []);

	const refresh = useCallback(() => {
		boxes.refresh();
		void sbxList.refresh();
		shells.refresh();
		// The roster too: finishing a session frees a box, and that box's row comes
		// from here — leave it out and a just-released machine stays hidden until
		// the next poll, which is the exact gap this feature closes.
		boxRoster.refresh();
		// The admin table too: after a create or delete it would otherwise trail the list above by
		// up to its 30s poll, showing a sandbox that is gone (or missing one that exists).
		everyone.refresh();
	}, [boxes, shells, everyone, boxRoster, sbxList.refresh]); // eslint-disable-line react-hooks/exhaustive-deps

	const rows = useMemo(() => {
		// A task list is history as well as state, so filter BEFORE mapping: only
		// sessions that could still be connected to belong beside a live sandbox.
		const live = (shells.data?.items ?? []).filter((t) => t.task_type === "ssh" && isSshTaskActive(t));
		const merged = [
			// The sandbox service's own boxes first: since 2026-12-22 every new box is one.
			...sbxShells(sbxList.list, lumidUser),
			...(boxes.data?.items ?? []).map(sandboxToShell),
			...live.map(sshTaskToShell),
			// Idle machines last: a live session is what someone is looking for, and
			// a box already carrying one is dropped here rather than shown twice.
			...idleWorkerShells(boxRoster.data?.items ?? [], live),
		];
		return merged.sort((a, b) => {
			const d = Number(isLive(b)) - Number(isLive(a));
			if (d !== 0) return d;
			return (a.site + a.name).localeCompare(b.site + b.name);
		});
	}, [boxes.data, shells.data, boxRoster.data, sbxList.list, lumidUser]);

	// One strip over both sources: a site that did not answer must be VISIBLE as
	// unanswered, or an empty table and a 403 look identical.
	const siteStatus = useMemo(
		() => [...(boxes.data?.sites ?? []), ...(shells.data?.sites ?? []), ...(boxRoster.data?.sites ?? [])],
		[boxes.data, shells.data, boxRoster.data],
	);

	// Read from the site envelope, NOT from a row: someone with no sandboxes is exactly the
	// person choosing what to rent, and rows are empty for them.
	const gpuInfo = gpuProfileForSite(target);
	const gpusFree = gpuInfo?.gpus_free
		|| ((boxes.data?.items ?? []).find((s) => s.site === target)?.gpus_free ?? "");

	// Lifetime menu: whatever of 2/8/24/48h the site's ceiling for THIS kind of box allows. A server
	// that publishes no ceilings is the old single 24h cap. Offering more than the server accepts
	// would be the GPU-selector bug again in a different field.
	// Old /research-fleet/gpus links land on #gpus; scroll there once the section exists.
	useEffect(() => {
		if (window.location.hash !== "#gpus") return;
		// The create panel above fills in as its data arrives: first too short to scroll at all, then pushing the
		// section down. So keep re-aiming until the section has sat at the top for three ticks (or 15 s pass).
		// Any scroll of the user's own ends it at once.
		let n = 0, still = 0, last = NaN;
		const stop = () => { clearInterval(t); for (const e of ["wheel", "touchstart", "keydown"]) window.removeEventListener(e, stop); };
		for (const e of ["wheel", "touchstart", "keydown"]) window.addEventListener(e, stop, { passive: true });
		const t = setInterval(() => {
			const el = document.getElementById("gpus");
			if (el) {
				const top = Math.round(el.getBoundingClientRect().top);
				// "At the top" leaves room for the shell's sticky strip (the section lands ~72 px down).
				still = top < 120 && Math.abs(top - last) < 2 ? still + 1 : 0;
				last = top;
				if (top >= 120) el.scrollIntoView({ block: "start" });
				if (still >= 3) return stop();
			}
			if (++n > 75) stop();
		}, 200);
		return stop;
	}, []);
	const ttlInfo = ttlForSite(target);
	// A whole GB10 / AMD 395: the site's GPU ceiling, never past what sbx rents (LEGACY_MAX_HOURS).
	const ttlMax = Math.min(ttlInfo?.gpu_max_hours ?? LEGACY_MAX_HOURS, LEGACY_MAX_HOURS);
	const ttlOptions = [2, 8, 24, 48].filter((h) => h <= ttlMax);
	useEffect(() => {
		if (ttl > ttlMax) setTtl(ttlOptions[ttlOptions.length - 1] ?? 8);
	}, [ttl, ttlMax]); // eslint-disable-line react-hooks/exhaustive-deps
	const siteDatasets = datasetsForSite(target);
	// GB10 and AMD 395 are whole-machine rentals made through the sbx front door (lib/legacy-gpu.ts).
	// New boxes: the sandbox service, or one of these two whole machines (nothing else at home, office or NUS since 2026-12-22).
	const legacyKinds = ([["gb10", "office"], ["amd395", AMD_SITE]] as const).filter(([, site]) => sites.includes(site));
	useEffect(() => {
		if (createKind === "gb10") setTarget("office");
		else if (createKind === "amd395") setTarget(AMD_SITE);
	}, [createKind]);
	const pickedProduct = createKind === "sbx" ? "" : LEGACY_GPU_RATES[createKind].product;
	const legacyRate = createKind === "sbx" ? null : legacyGpuRate(target, pickedProduct);
	// New boxes at an old site are only the two whole machines sbx rents (GB10, AMD 395); the sandbox service's own boxes
	// are made by SbxCreateForm. sandbox-control's per-site create is frozen (CREATE_FREEZE, 2026-12-22) and not offered.
	async function onCreate() {
		const sbxBody = legacyRate ? createBodyFor({ site: target, product: pickedProduct, name, ttlHours: ttl }) : null;
		if (!sbxBody) return;
		setBusy(true);
		setSbxMade(null);
		try {
			const made = await createSbxSandbox(sbxBody);
			toast.success(`creating ${name} on ${target}`);
			setSbxMade({ name, command: sshCommandOf(made) });
			boxes.refresh();
		} catch (e: any) {
			if (e instanceof SbxError) { toast.error(errorWords(e.status, e.body)); return; }
			toast.error(e?.response?.data?.detail ?? `could not create the sandbox on ${target}`);
		} finally { setBusy(false); }
	}
	useEffect(() => { if (!createOpen) setSbxMade(null); }, [createOpen]);

	async function onWhy(r: ComputeShell) {
		const k = `${r.site}/${r.name}`;
		if (whyOpen === k) { setWhyOpen(null); return; }
		setWhyOpen(k); setWhy(null); setWhyErr(null);
		try { setWhy(await getSandboxWhy(r.site, r.name)); }
		catch (e: any) { setWhyErr(e?.response?.data?.detail ?? "this site did not answer"); }
	}
	async function onExtend(r: ComputeShell, hours: number) {
		try {
			const res = await extendSandbox(r.site, r.name, hours);
			const until = new Date(Number(res.expires_at) * 1000);
			toast.success(`${r.name} now runs until ${until.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}`);
			boxes.refresh();
		} catch (e: any) {
			toast.error(e?.response?.data?.detail ?? "could not extend");
		}
	}

	async function onDelete(r: ComputeShell) {
		// Say what is NOT destroyed. Deleting a container people have files in is
		// exactly where a confirmation should state the blast radius.
		if (!confirm(r.kind === "sbx"
			? `Delete sandbox "${r.name}"?\n\nWhat is in its own disk goes with it; your home folder (/home/sandbox) is kept.`
			: `Delete sandbox "${r.name}" on ${r.site}?\n\nYour /home is kept — only the container goes.`)) return;
		try {
			if (r.kind === "sbx" && r.sbxId) {
				await deleteSbxSandbox(r.sbxId);
				toast.success(`deleted ${r.name}`);
				void sbxList.refresh();
				return;
			}
			if (isSbxBox(r.name)) {
				// An sbx box is killed through sbx, by its sbx id: matched on the account's live sbx list, never guessed.
				const id = sbxIdFor(r.name, await listSbxSandboxes());
				if (!id) { toast.error(`could not find ${r.name} among your sbx sandboxes, so it was not deleted`); return; }
				await deleteSbxSandbox(id);
			} else {
				await deleteSandbox(r.site, r.name);
			}
			toast.success(`deleted ${r.name} — your home is kept`);
			boxes.refresh();
		} catch (e: any) {
			if (e instanceof SbxError) { toast.error(errorWords(e.status, e.body)); return; }
			toast.error(e?.response?.data?.detail ?? "could not delete");
		}
	}


	const connectHint = sshCommandForSite(target);

	// The GPU reclaim rule, stated on the page rather than only in the per-row
	// tooltip. The tooltip needs a row that is ALREADY idle before it says
	// anything, so the one moment you could still act on the rule is the one
	// moment it is invisible.
	//
	// Read off the rows rather than hardcoded, because the policy is per-site
	// and the sites genuinely differ: home enforces, office reports only. A
	// fixed sentence would be a lie on one of them. No GPU row on this site
	// means we have not been told the policy, and we say nothing rather than
	// guess.
	const idlePolicy = (() => {
		const row = rows.find(
			(r) => r.site === target && r.gpu && r.idleEvictSec,
		);
		if (!row?.idleEvictSec) return null;
		const mins = Math.round(row.idleEvictSec / 60);
		return {
			enforced: !!row.idleEvictEnabled,
			text: row.idleEvictEnabled
				? `Unused GPU sandboxes here are reclaimed after ${mins}m idle.`
				: `Idle GPU sandboxes here are reported after ${mins}m but not reclaimed.`,
		};
	})();

	return (
		<TabShell
			subtitle={`A shell with a home directory that outlives the container. ${sandboxSitesWords(isAdmin, sites)}${gpusFree ? ` ${gpusFree} GPUs free on ${target}.` : ""}${
				// State the ceiling wherever it is below the site total, because "4 free" and
				// "at most 1 per sandbox" are both true at home and only the pair is useful.
				gpuInfo && gpuInfo.max_per_sandbox < gpuInfo.total
					? ` Up to ${gpuInfo.max_per_sandbox} per sandbox — they sit one per machine.`
					: ""
			} Refreshes every 20s.`}
			loading={boxes.loading || shells.loading}
			error={boxes.error ?? shells.error}
			onRefresh={refresh}
		>
			<SiteStrip sites={siteStatus} />
			<UsernameCard sites={sites} />

			{idlePolicy ? (
				<p className="mb-3 text-xs text-ink-600">
					{idlePolicy.text}{" "}
					<span className="text-ink-600">
						An open shell session, a tmux or screen session (even detached), GPU
						activity or CPU activity all count as in use — and a box we cannot
						read is never reclaimed.
					</span>
				</p>
			) : null}

			<div className="mb-4 rounded-lg border border-ink-200 bg-ink-50 p-3">
				{/* Toolbar. SSH keys and Datasets deliberately stay OUT of the create
				    dialog: you need a key BEFORE creating anything, and a user with no
				    key is exactly who must not have that control hidden behind a
				    button labelled "New sandbox". */}
				<div className="flex flex-wrap items-center gap-2">
					<button onClick={() => setCreateOpen(true)}
						className="rounded-md border border-plum-300 bg-plum-50 px-3 py-1.5 text-sm font-medium text-plum-700 hover:bg-plum-100">
						New sandbox
					</button>
					<button onClick={() => setPortsOpen((v) => !v)} data-testid="ports-toggle"
						title="Give a service in a sandbox (a notebook, web app or database) an address anyone on the internet can reach"
						className={`rounded-md border px-3 py-1.5 text-sm ${portsOpen ? "border-plum-300 bg-plum-50 text-plum-700" : "border-ink-300 bg-card text-ink-700 hover:bg-ink-50"}`}>
						{portsButtonLabel(target, portPoolForSite(target))}
					</button>
					<button onClick={() => { const v = !imagesOpen; setImagesOpen(v); if (v) void loadImages(); }} data-testid="images-toggle"
						title="Images you saved from your sandboxes: start a new box from one, or delete it"
						className={`rounded-md border px-3 py-1.5 text-sm ${imagesOpen ? "border-plum-300 bg-plum-50 text-plum-700" : "border-ink-300 bg-card text-ink-700 hover:bg-ink-50"}`}>
						My images{myImages ? ` · ${myImages.images.length}` : ""}
					</button>
					{dcSite && (
						<button onClick={() => { const v = !dcOpen; setDcOpen(v); if (v) void loadDockerCache(); }} data-testid="docker-cache-toggle"
							title="The Docker images, containers and build cache your Docker boxes keep between boxes"
							className={`rounded-md border px-3 py-1.5 text-sm ${dcOpen ? "border-plum-300 bg-plum-50 text-plum-700" : "border-ink-300 bg-card text-ink-700 hover:bg-ink-50"}`}>
							Docker cache
						</button>
					)}
					<button onClick={() => setDsOpen((v) => !v)}
						title={`Publish, add to or remove file datasets on ${target} — mounted read-only at /datasets in every sandbox there`}
						className="ml-auto rounded-md border border-ink-300 bg-card px-3 py-1.5 text-sm text-ink-700 hover:bg-ink-50">
						{siteDatasets.length ? `Datasets · ${siteDatasets.length}` : "Datasets"}
					</button>
					{/* No key yet is a next step, not an error (it was a red "No SSH keys —
					    add one"): a neutral button that says what to do. */}
					<button onClick={() => setKeysOpen((v) => !v)}
						aria-expanded={keysOpen}
						title="Add or remove the SSH keys that let you into your sandboxes"
						className="inline-flex items-center gap-1.5 rounded-md border border-ink-300 bg-card px-3 py-1.5 text-sm text-ink-700 hover:bg-ink-50">
						<KeyRound className="h-3.5 w-3.5 text-ink-500" aria-hidden />
						{keys === null ? "SSH keys" : keys.length === 0 ? "Add an SSH key" : `SSH keys · ${keys.length}`}
					</button>
				</div>

				{createOpen && (
				<div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 sm:p-8"
					onClick={() => setCreateOpen(false)}>
				<div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-ink-200 bg-card p-5 shadow-xl"
					onClick={(e) => e.stopPropagation()}>
				<div className="mb-3 flex items-center justify-between">
					<h3 className="text-title font-medium text-ink-900">New sandbox</h3>
					<button onClick={() => setCreateOpen(false)}
						className="text-ink-600 hover:text-ink-700" aria-label="Close">✕</button>
				</div>
				{/* WHAT TO MAKE (2026-12-22, operator: "all our mini, luyao, and s0 machines will only use new sandbox
				    service"): a sandbox on the sandbox service, or a whole GB10 / AMD 395 that sbx rents through its old site.
				    The old per-site form (CPU sizes, MIG / KAI slices, Docker, images, ports, host homes) is gone with the
				    freeze: sandbox-control refuses those creates now (410 retired). */}
				<div className="space-y-4">
					{legacyKinds.length > 0 && (
						<Section title="What to make">
							<Segmented aria-label="what to make" value={createKind} onChange={(v) => setCreateKind(v)}
								options={[
									{ value: "sbx" as CreateKind, label: "Sandbox", title: "On the sandbox service: CPU (and GPU slices for admins), pauses when idle" },
									...legacyKinds.map(([k]) => ({ value: k as CreateKind, label: `Whole ${LEGACY_GPU_RATES[k].label}`, title: "The whole machine, rented by the hour" })),
								]} />
						</Section>
					)}

					{createKind === "sbx" ? (
						<SbxCreateForm isAdmin={isAdmin} onCreated={() => void sbxList.refresh()} />
					) : (<>
						<Section title="The machine">
							<div className="space-y-2" data-testid="gpu-whole">
								<p className="max-w-xl text-xs text-ink-700" data-testid="legacy-options-note">{LEGACY_OPTIONS_NOTE}</p>
								{target === AMD_SITE && (
									<p className="max-w-xl text-xs text-ink-600" data-testid="amd-whole-note">
										You rent the whole machine: its Radeon 8060S with a 96 GB GPU pool, about 20 GiB of CPU memory, 30 cores and a 50 GiB home
										that stays when you delete the box. The GPU and CPU share the machine's memory. Only port 443 leaves the lab (no Docker
										Hub, no huggingface.co; Hugging Face goes through a mirror). A FlowMesh job running on that machine is stopped when your
										box starts; the job can be run again elsewhere. The price is shown below the form.
									</p>
								)}
							</div>
						</Section>

						<Section title="Access">
							<label className="text-xs text-ink-600">
								Name
								<input value={name} onChange={(e) => setName(e.target.value)}
									className="mt-1 block w-32 rounded-md border border-ink-300 px-2 py-1 text-sm" />
							</label>
						</Section>

						<div className="flex flex-wrap items-end justify-between gap-3 border-t border-ink-200 pt-3">
							<p className="min-w-0 max-w-md text-meta text-ink-800" data-testid="create-summary">
								{legacyRate ? legacyPriceWords(legacyRate, ttl) : ""}
							</p>
							<div className="flex items-end gap-3">
								<label className="text-xs text-ink-600">
									Expires after
									<select value={ttl} onChange={(e) => setTtl(Number(e.target.value))}
										className="mt-1 block rounded-md border border-ink-300 px-2 py-1 text-sm">
										{ttlOptions.map((h) => <option key={h} value={h}>{h}h</option>)}
									</select>
								</label>
								<Button onClick={onCreate} disabled={busy || !name || !legacyRate}>
									{busy ? "creating…" : "Create sandbox"}
								</Button>
							</div>
							{sbxMade && (
								<div className="mt-2 flex w-full flex-wrap items-center gap-2 rounded-md border border-gold-200 bg-gold-50 px-3 py-2 text-xs text-ink-800"
									role="status" data-testid="sbx-made">
									<span className="min-w-0 flex-1">
										{sbxMade.command
											? <>{sbxMade.name} is being created. Connect with <code className="break-all rounded bg-card px-1 font-mono">{sbxMade.command}</code></>
											: <>{sbxMade.name} is being created. It appears in the list below with its connect command.</>}
									</span>
									{sbxMade.command && (
										<Button size="sm" variant="secondary" onClick={async () => {
											try { await navigator.clipboard.writeText(sbxMade.command!); toast.success("Copied"); }
											catch { toast.error("Clipboard failed"); }
										}}>Copy</Button>
									)}
								</div>
							)}
						</div>
						{/* WHERE YOUR FILES GO (operator 2026-11-30: "30 days scratch cleanup. make it clear on the sandbox page"). */}
						<div className="mt-3 rounded-md border border-ink-200 bg-ink-50/60 px-3 py-2 text-xs text-ink-700" data-testid="files-note">
							<span className="font-medium text-ink-800">Where your files go. </span>
							<code className="rounded bg-card px-1">/home/&lt;you&gt;</code> is kept when the box ends.{" "}
							<code className="rounded bg-card px-1">/scratch</code> is the machine's fast local disk (50 GiB per person): it stays on that
							machine after the box ends, but <strong>a /scratch folder with no box of yours on that machine for 30 days is deleted</strong>.
						</div>
					</>)}
				</div>
				</div>
				</div>
				)}

				{imagesOpen && (
					<div className="mt-3 rounded-md border border-ink-200 bg-card p-3" data-testid="images-panel">
						<div className="text-sm font-medium text-ink-800">My images</div>
						<p className="mt-1 max-w-3xl text-xs text-ink-600">
							Save a running sandbox with <strong>Save image</strong> on its row (home and office, up to {myImages?.max_gb ?? 20} GB):
							everything you installed comes back the next time you start a box from it. Images are private to you and
							run at home and office; NUS cannot use them yet.
						</p>
						{imagesErr && !myImages && <p className="mt-2 text-xs text-brick-700">{imagesErr}</p>}
						{myImages && !myImages.images.length && <p className="mt-2 text-xs text-ink-600">No saved images yet.</p>}
						{!!myImages?.images.length && (
							<ul className="mt-2 divide-y divide-ink-100 text-xs">
								{myImages.images.map((im) => (
									<li key={`${im.repo}@${im.digest}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
										<span className="min-w-0 font-mono text-ink-800" title={im.ref}>{imageLine(im)}</span>
										<span className="flex gap-1.5">
											<button className="rounded-md border border-ink-200 px-2 py-0.5 text-ink-600 hover:bg-brick-50 hover:text-brick-700"
												onClick={async () => {
													const ref = im.tags[0] ?? im.digest ?? "";
													if (!ref || !confirm(`Delete the image ${im.repo}:${ref}? Boxes already running from it keep running.`)) return;
													try { await deleteMyImage("home", im.repo, ref); toast.success(`deleted ${im.repo}:${ref}`); void loadImages(); }
													catch (e: any) { toast.error(e?.response?.data?.detail ?? "could not delete"); }
												}}>
												Delete
											</button>
										</span>
									</li>
								))}
							</ul>
						)}
					</div>
				)}
				{dcOpen && dcSite && (
					<div className="mt-3 rounded-md border border-ink-200 bg-card p-3" data-testid="docker-cache-panel">
						<div className="text-sm font-medium text-ink-800">Docker cache · {dcSite.toUpperCase()}</div>
						<p className="mt-1 max-w-3xl text-xs text-ink-600">
							{cacheRules(dockerCache ?? dockerForSite(dcSite)?.cache)}{" "}
							{dockerForSite(dcSite)?.mirror && <>Pulls from Docker Hub, nvcr.io, ghcr.io and quay.io go through the {dcSite.toUpperCase()} mirror,
								so a base image anyone fetched before comes over the local network.</>}
						</p>
						{dcErr && !dockerCache && <p className="mt-2 text-xs text-brick-700">{dcErr}</p>}
						{dockerCache?.in_use_by && (
							<p className="mt-2 text-xs text-ink-700">In use by your box <span className="font-mono">{dockerCache.in_use_by}</span>.</p>
						)}
						{dockerCache && !dockerCache.caches.length && (
							<p className="mt-2 text-xs text-ink-600">No cache yet — your first Docker box here makes one. Sizes update every 10 minutes.</p>
						)}
						{!!dockerCache?.caches.length && (
							<ul className="mt-2 divide-y divide-ink-100 text-xs">
								{dockerCache.caches.map((c) => {
									const why = clearBlock(dockerCache, c.machine);
									return (
										<li key={c.machine} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
											<span className="min-w-0 text-ink-800">{cacheLine(c)}</span>
											<button disabled={!!why} title={why ?? "Delete every image, container and build cache kept on this machine"}
												className="rounded-md border border-ink-200 px-2 py-0.5 text-ink-600 hover:bg-brick-50 hover:text-brick-700 disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-ink-600"
												onClick={async () => {
													if (!confirm(`Delete your Docker cache on ${machineName(c.machine)}? Every image, container and build cache kept there goes; the next Docker box there starts empty.`)) return;
													try { const r = await clearDockerCache(dcSite, c.machine); toast.success(r.note); void loadDockerCache(); }
													catch (e: any) { toast.error(e?.response?.data?.detail ?? "could not clear"); }
												}}>
												{why === "being cleared" ? "Clearing…" : "Clear"}
											</button>
										</li>
									);
								})}
							</ul>
						)}
					</div>
				)}
				{portsOpen && (() => {
					const live = rows.filter((r) => r.kind === "sandbox" && r.state === "Running" && portPoolForSite(r.site).enabled);
					return (
						<div className="mt-3 rounded-md border border-ink-200 bg-card p-3" data-testid="ports-panel">
							<div className="text-sm font-medium text-ink-800">Public ports</div>
							<p className="mt-1 max-w-3xl text-xs text-ink-600">
								A public port gives a service inside your sandbox an address on the internet, like{" "}
								<code className="rounded bg-ink-50 px-1">lum.id:31234</code>. Anyone can reach it — put a password
								or token on the service. Up to {portPoolForSite(target).max_per_sandbox ?? 2} per sandbox; ports are
								one pool shared by every site (home, office and NUS). <strong>Not for SSH</strong> — every sandbox is already reachable
								through the site's SSH gateway, so port 22 is refused.
							</p>
							<p className="mt-1 max-w-3xl text-xs text-ink-700" data-testid="https-howto-panel">
								<strong>HTTPS for web apps and notebooks:</strong> the same port is{" "}
								<code className="rounded bg-ink-50 px-1">https://31234.sbx.lum.id</code> — a trusted certificate, WebSockets,
								uploads up to 1 GB; your service stays plain HTTP inside the box. Your lum.id login is never sent to it,
								and cookies your service sets stay on its own address. For Jupyter: start it on the published port with a
								token or password, then open the https address shown next to the port below.
							</p>
							<p className="mt-1 text-xs text-ink-700">{sites.map((s) => poolLine(s, portPoolForSite(s))).join(" · ")}</p>
							{/* Which numbers are taken right now, per site (operator 2026-11-29). */}
							{sites.some((s) => (portPoolForSite(s).in_use ?? []).length > 0) && (
								<div className="mt-2 space-y-1 text-xs" data-testid="ports-in-use">
									{sites.filter((s) => (portPoolForSite(s).in_use ?? []).length > 0).map((s) => (
										<div key={s}>
											<span className="font-medium text-ink-700">In use at {s}:</span>
											<ul className="mt-0.5 ml-3 font-mono text-ink-700">
												{(portPoolForSite(s).in_use ?? []).map((p) => (
													<li key={p.node_port} className={p.mine ? "text-plum-700" : ""}>{inUseLine(p)}</li>
												))}
											</ul>
										</div>
									))}
								</div>
							)}
							<p className="mt-2 text-xs text-ink-600">{portsNextStep(live.length)}</p>
							{live.length === 0 ? null : (
								<ul className="mt-2 space-y-3">
									{live.map((r) => (
										<li key={r.key} className="text-xs">
											<div>
												<span className="font-medium text-ink-900">{r.name}</span>
												<span className="text-ink-600"> on {r.site}</span>
												{r.ports?.map((p) => (
													<span key={p.node_port} className="ml-2 font-mono text-ink-700">
														{p.connect ?? `:${p.node_port}`} → {p.container_port}{p.label ? ` · ${p.label}` : ""}
														{httpsUrl(p.node_port) && (
															<a href={httpsUrl(p.node_port)!} target="_blank" rel="noopener noreferrer"
																className="ml-1.5 text-plum-700 underline">{httpsUrl(p.node_port)!.replace(/\/$/, "")}</a>
														)}
													</span>
												))}
											</div>
											<PortsEditor site={r.site} name={r.name} ports={r.ports ?? []}
												max={portPoolForSite(r.site).max_per_sandbox ?? 2} onDone={() => refresh()} />
										</li>
									))}
								</ul>
							)}
						</div>
					);
				})()}

				{dsOpen && (
					<div className="mt-3 rounded-md border border-ink-200 bg-card p-3">
						<div className="mb-2 text-xs text-ink-600">
							Files for every sandbox on <strong>{target}</strong>, mounted read-only at{" "}
							<code className="rounded bg-ink-50 px-1">/datasets</code>. Publishing happens here
							because that mount stays read-only inside the sandboxes — so one careless{" "}
							<code className="rounded bg-ink-50 px-1">rm</code> cannot take out a corpus
							everyone else is using. Per site, not replicated.
							{(storesForSite(target)?.paths.length ?? 0) > 0 && (
								<span className="mt-1 block">
									The site's big stores are in every box too, at the same paths as on a machine login (read-only):{" "}
									{storesForSite(target)!.paths.map((x, i) => (
										<Fragment key={x}>{i > 0 && ", "}<code className="rounded bg-ink-50 px-1">{x}</code></Fragment>
									))}
									{(storesForSite(target)?.writable_own?.length ?? 0) > 0 && <>; you can write your own folder in{" "}
										{storesForSite(target)!.writable_own!.map((x, i) => (
											<Fragment key={x}>{i > 0 && ", "}<code className="rounded bg-ink-50 px-1">{x}/&lt;you&gt;</code></Fragment>
										))}</>}
									{storesForSite(target)?.hf_endpoint && <>; Hugging Face downloads go through the site mirror (<code className="rounded bg-ink-50 px-1">HF_ENDPOINT</code> is set)</>}.
								</span>
							)}
						</div>
						{siteDatasets.length > 0 ? (
							<ul className="mb-3 divide-y divide-ink-100">
								{siteDatasets.map((d) => (
									<li key={d.name} className="flex items-center gap-2 py-1 text-xs">
										<span className="font-medium text-ink-800">{d.name}</span>
										<span className="text-ink-600">
											{d.files ?? 0} file(s) · {fmtBytes(d.bytes)}
										</span>
										{d.note && <span className="truncate text-ink-600">{d.note}</span>}
										{/* Ownership is WHY a row has buttons or not, so it is shown
										    rather than left to be inferred from their absence. */}
										<span className="ml-auto shrink-0 text-ink-600">
											{d.owner ?? "operator"}
										</span>
										{d.can_edit ? (
											<>
												<button disabled={dsBusy}
													onClick={() => { setDsUploadTo(d.name); dsFileRef.current?.click(); }}
													className="shrink-0 text-plum-600 hover:text-plum-800 disabled:opacity-50">
													add files
												</button>
												<button disabled={dsBusy} onClick={() => void onDeleteDataset(d)}
													className="shrink-0 text-ink-600 hover:text-brick-600 disabled:opacity-50">
													delete
												</button>
											</>
										) : (
											<span className="shrink-0 text-ink-600" title="Published by an operator — ask an operator to change it">
												read-only
											</span>
										)}
									</li>
								))}
							</ul>
						) : (
							<p className="mb-3 text-xs text-ink-600">
								Nothing published on {target} yet. <code className="rounded bg-ink-50 px-1">ls /datasets</code>{" "}
								in a sandbox there shows the same thing.
							</p>
						)}
						{/* One input for the whole list, aimed by dsUploadTo. */}
						<input ref={dsFileRef} type="file" multiple className="hidden"
							onChange={(e) => void onUploadDatasetFiles(e.target.files)} />
						{datasetsWritableForSite(target) ? (
							<div className="flex flex-wrap items-end gap-2">
								<label className="text-xs text-ink-600">
									New dataset
									<input value={dsName}
										onChange={(e) => setDsName(e.target.value.toLowerCase())}
										placeholder="my-corpus"
										className="mt-1 block w-44 rounded-md border border-ink-300 px-2 py-1 font-mono text-xs" />
								</label>
								<label className="text-xs text-ink-600">
									Description <span className="text-ink-600">(optional)</span>
									<input value={dsNote} onChange={(e) => setDsNote(e.target.value)}
										placeholder="what this holds"
										className="mt-1 block w-64 max-w-full rounded-md border border-ink-300 px-2 py-1 text-sm" />
								</label>
								<button onClick={() => void onCreateDataset()} disabled={dsBusy || !dsName.trim()}
									className="rounded-md border border-plum-300 bg-plum-50 px-3 py-1.5 text-sm font-medium text-plum-700 hover:bg-plum-100 disabled:opacity-50">
									{dsBusy ? "working…" : "Publish"}
								</button>
							</div>
						) : (
							<p className="text-xs text-ink-600">
								<strong>{target}</strong> has no writable dataset tier — the list above is
								read-only here. Datasets are per-site, so publish on a site that has one.
							</p>
						)}
						<p className="mt-2 text-xs text-ink-600">
							Lowercase name: letters, digits, dot, dash, underscore.
							{dsLimits && (
								<> Limits: {dsLimits.max_file_mb >= 1024 ? `${Math.round(dsLimits.max_file_mb / 1024)} GB` : `${dsLimits.max_file_mb} MB`} per file,{" "}
								{dsLimits.max_size_gb ? `${dsLimits.max_size_gb} GB per dataset` : "no size limit per dataset"},{" "}
								{dsLimits.max_per_user} datasets each.</>
							)}{" "}
							For a bulk corpus, <code className="rounded bg-ink-50 px-1">scp</code> to the NAS
							instead — this path goes through one pod.
						</p>
					</div>
				)}

				{keysOpen && (
					<div className="mt-3 rounded-md border border-ink-200 bg-card p-3">
						{keys?.length ? (
							<ul className="mb-3 space-y-1">
								{keys.map((k) => (
									<li key={k.id} className="flex items-center gap-2 text-xs">
										<span className="font-medium text-ink-800">{k.title}</span>
										<span className="font-mono text-ink-600">{k.fingerprint}</span>
										<button onClick={() => void onDeleteKey(k)}
											className="ml-auto text-ink-600 hover:text-brick-600">remove</button>
									</li>
								))}
							</ul>
						) : (
							<p className="mb-3 text-xs text-ember-700">
								You have no SSH keys, so every connection will be refused with
								<code className="mx-1 rounded bg-ember-50 px-1">Permission denied (publickey)</code>
								even when the sandbox is running.
							</p>
						)}
						<div className="flex flex-wrap items-end gap-2">
							<label className="text-xs text-ink-600">
								Public key
								<input value={newKey} onChange={(e) => setNewKey(e.target.value)}
									placeholder="ssh-ed25519 AAAAC3... you@laptop"
									className="mt-1 block w-[26rem] max-w-full rounded-md border border-ink-300 px-2 py-1 font-mono text-xs" />
							</label>
							<label className="text-xs text-ink-600">
								Label <span className="text-ink-600">(optional)</span>
								<input value={newKeyTitle} onChange={(e) => setNewKeyTitle(e.target.value)}
									placeholder="laptop"
									className="mt-1 block w-28 rounded-md border border-ink-300 px-2 py-1 text-sm" />
							</label>
							<button onClick={() => void onAddKey()} disabled={keyBusy || !newKey.trim()}
								className="rounded-md border border-plum-300 bg-plum-50 px-3 py-1.5 text-sm font-medium text-plum-700 hover:bg-plum-100 disabled:opacity-50">
								{keyBusy ? "adding…" : "Add key"}
							</button>
						</div>
						<p className="mt-2 text-xs text-ink-600">
							Get it with <code className="rounded bg-ink-50 px-1">cat ~/.ssh/id_ed25519.pub</code>.
							Adding a key also syncs it to <strong>{target}</strong>, so it works immediately.
						</p>
					</div>
				)}
				<p className="mt-2 text-xs text-ink-600">
					{connectHint ? (
						<>
							Connect with <code className="rounded bg-card px-1">{connectHint}</code> — NAME is the
							sandbox (<code className="rounded bg-card px-1">SITE/NAME</code> if two sites share a name); <code className="rounded bg-card px-1">ctl ls</code> lists yours.{" "}
						</>
					) : (
						<>
							<strong>{target}</strong> has no SSH gateway yet — sandboxes there are reachable with{" "}
							<code className="rounded bg-card px-1">kubectl exec</code> only.{" "}
						</>
					)}
					Files under <code className="rounded bg-card px-1">/home</code> survive deleting a
					sandbox (per site).{" "}
					<a className="text-plum-600 hover:underline" href="/studio/docs/sandboxes">Sandbox guide</a>
					{" · "}
					<a className="text-plum-600 hover:underline" href="/studio/docs/flowmesh-ssh">Build &amp; push your own image</a>
				</p>
			</div>

			{/* No sandboxes: say what one is and how to get one, instead of a bare
			    table header cut off at 390 px (2026-11-28 sweep). */}
			{!rows.length && !boxes.loading ? (
				<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-ink-300 bg-card px-4 py-3"
					data-testid="sandboxes-empty">
					<p className="min-w-0 max-w-2xl text-meta text-ink-700">
						<TerminalSquare className="mr-1.5 inline h-4 w-4 align-text-bottom text-ink-600" aria-hidden />
						<span className="font-medium text-ink-900">No sandboxes yet.</span>{" "}
						{keys && keys.length === 0
							? "Add an SSH key first — it is how you log in — then press New sandbox."
							: "Your own Linux machine on the fleet, with a /home that is kept when you delete it."}
					</p>
					<Button size="sm" variant="secondary"
						onClick={keys && keys.length === 0 ? () => setKeysOpen(true) : () => setCreateOpen(true)}>
						{keys && keys.length === 0 ? "Add an SSH key" : "New sandbox"}
					</Button>
				</div>
			) : (
			<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
				<table className="w-full text-sm">
					<thead className="bg-ink-50 text-left text-xs uppercase text-ink-600">
						<tr>
							<th className="px-3 py-2">Site</th>
							<th className="px-3 py-2">Shell</th>
							<th className="px-3 py-2">State</th>
							<th className="px-3 py-2">Connect</th>
							<th className="px-3 py-2">Owner</th>
							<th className="px-3 py-2">Expires in</th>
							<th className="px-3 py-2"></th>
						</tr>
					</thead>
					<tbody className="divide-y divide-ink-100">
						{rows.map((r) => (
							<Fragment key={r.key}>
							<tr className={`hover:bg-ink-50 ${isLive(r) ? "" : "opacity-60"}`}>
								<td className="px-3 py-2"><SiteBadge site={r.site} /></td>
								<td className="px-3 py-2">
									<div className="font-medium text-ink-900">{r.name}</div>
									<div className="font-mono text-xs text-ink-600">
										{r.kind === "sandbox" ? r.sandbox?.pod : r.kind === "sbx" ? r.detail : "flowmesh ssh task"}
										{r.sandbox?.gpu_slice
											? ` · ${r.sandbox.gpu_slice_label ?? `GPU slice ${r.sandbox.gpu_slice}`}`
											: r.gpu ? ` · ${r.gpu} dedicated GPU${r.gpu > 1 ? "s" : ""}` : ""}
										{r.node ? ` · ${machineName(r.node)}` : ""}
									</div>
									{r.kind === "sandbox" && !isSbxBox(r.name) && (
										<div className="text-micro text-ember-700" data-testid="old-box-note">Old SSH box (being retired): it runs until it expires; new boxes come from the sandbox service</div>
									)}
								</td>
								<td className="px-3 py-2">
									<StatePill r={r} />
									{/* A queued sandbox says what it is waiting for. Leaving it as a
									    bare "Pending" with no reason is the thing this avoids. */}
									{(r.state === "Queued" || r.state === "Pending") && r.detail && (
										<div className="mt-0.5 max-w-xs text-xs text-ember-700">{r.detail}</div>
									)}
									{/* A sandbox that is not working says WHY. Without this a Failed
									    one was a red pill and nothing else (reported 2026-10-12). The
									    raw kubelet message sits in a disclosure: it is evidence, and
									    long. */}
									{r.kind === "sandbox" && r.sandbox?.reason && <FailureNote s={r.sandbox} />}
									{/* A dedicated box says how busy its card was over the last hour and, while it is under the
									    line, when it will be stopped -- the rule is never a surprise. */}
									{r.kind === "sandbox" && r.sandbox?.gpu_use && (
										<div className={`mt-0.5 max-w-xs text-xs ${r.sandbox.gpu_use.stop_at && r.sandbox.gpu_use.enforced !== false ? "text-ember-700" : "text-ink-600"}`}
											data-testid="gpu-use">
											{gpuUseLine(r.sandbox.gpu_use)}
										</div>
									)}
								</td>
								<td className="px-3 py-2 font-mono text-xs text-ink-700">
									{r.connect ?? "—"}
									{/* The assigned port is the ONLY way to reach a published
									    service, and it is chosen by the server from a shared
									    pool — so it has to be readable here, not just at create
									    time in a response the user has already dismissed. */}
									{r.ports?.map((p) => (
										<span key={p.node_port} className="mt-0.5 block text-ink-600"
											title={portNote(p.connect ?? `:${p.node_port}`, p.container_port)}>
											{p.connect ?? `:${p.node_port}`}
											<span className="text-ink-600"> → {p.container_port}</span>
											{p.label && <span className="ml-1 font-sans text-ink-700">· {p.label}</span>}
											{httpsUrl(p.node_port) && (
												<a href={httpsUrl(p.node_port)!} target="_blank" rel="noopener noreferrer" data-testid="port-https"
													className="block font-sans text-plum-700 underline"
													title="The same service over HTTPS (web apps and notebooks). Your lum.id login is never sent to it.">
													{httpsUrl(p.node_port)!.replace(/\/$/, "")}
												</a>
											)}
										</span>
									))}
									{r.kind === "sandbox" && r.state === "Running" && portPoolForSite(r.site).enabled && (
										editingPorts === `${r.site}/${r.name}` ? (
											<PortsEditor site={r.site} name={r.name} ports={r.ports ?? []}
												max={portPoolForSite(r.site).max_per_sandbox ?? 2}
												onDone={() => { setEditingPorts(null); refresh(); }} />
										) : (
											<button type="button" onClick={() => setEditingPorts(`${r.site}/${r.name}`)}
												className="mt-1 block font-sans text-xs text-plum-700 hover:underline">
												{r.ports?.length ? "Edit ports" : "+ Publish a port"}
											</button>
										)
									)}
								</td>
								<td className="px-3 py-2 text-xs text-ink-600">{r.owner ?? "you"}</td>
								<td className="px-3 py-2 text-xs text-ink-600">
									{expiresIn(r.expiresAt)}
									{(() => {
										const idle = idleLabel(r);
										return idle ? (
											<div
												className={`mt-0.5 cursor-help text-micro ${idle.warn ? "text-ember-600" : "text-ink-600"}`}
												title={idle.hint}>
												{idle.text}
											</div>
										) : null;
									})()}
								</td>
								<td className="px-3 py-2 text-right">
									{r.kind === "sbx" ? (
										/* A sandbox-service box: Delete kills it through sbx. It pauses on its own when idle and wakes on
										   `ctl enter`, so there is no Extend; Why? is sandbox-control's and does not apply. */
										<button onClick={() => onDelete(r)} disabled={r.state === "Terminating"} data-testid="sbx-delete"
											className="rounded-md border border-ink-200 px-2 py-1 text-xs text-ink-600 enabled:hover:bg-brick-50 enabled:hover:text-brick-700 disabled:cursor-not-allowed disabled:opacity-40">
											{r.state === "Terminating" ? "Deleting…" : "Delete"}
										</button>
									) : r.kind === "sandbox" ? (
										/* Deleting twice is the natural thing to do when the row is still
										   there after the first click, and the second one 404s. The row
										   stays visible (so the shutdown is legible) but is not clickable. */
										<div className="flex flex-wrap items-center justify-end gap-1.5">
										{r.state !== "Terminating" && (() => {
											const hasGpu = !!(r.sandbox?.gpu || r.sandbox?.gpu_slice);
											const choices = extendChoices(hasGpu, ttlForSite(r.site), r.expiresAt);
											return choices.length ? (
												<select aria-label={`extend ${r.name}`} value="" data-testid="extend-select"
													onChange={(e) => { const h = Number(e.target.value); if (h) void onExtend(r, h); }}
													title={hasGpu ? "Keep it longer. A GPU box cannot be extended while someone else is waiting for a GPU." : "Keep it longer"}
													className="rounded-md border border-ink-200 bg-card px-1.5 py-1 text-xs text-ink-700 hover:bg-ink-50">
													<option value="">Extend…</option>
													{choices.map((h) => <option key={h} value={h}>{h} h from now</option>)}
												</select>
											) : null;
										})()}
										{r.state === "Running" && IMAGE_SITES.includes(r.site) && (
											<button data-testid="save-image" title="Save this box as an image you can start new boxes from"
												onClick={async () => {
													const d = saveDefaults(r.name);
													const name = prompt(`Save ${r.name} as an image. Name (lowercase letters, digits, dashes):`, d.image);
													if (!name) return;
													const tag = prompt("Tag:", d.tag);
													if (!tag) return;
													try {
														await saveSandbox(r.site, r.name, name.trim(), tag.trim());
														toast.success(`saving ${r.name} as ${name}:${tag} — it takes a few minutes, then it is under My images`);
													} catch (e: any) { toast.error(e?.response?.data?.detail ?? "could not save"); }
												}}
												className="rounded-md border border-ink-200 px-2 py-1 text-xs text-ink-600 hover:bg-ink-50">
												Save image
											</button>
										)}
										<button onClick={() => void onWhy(r)} data-testid="why-button"
											title="Why is it stuck, failing or slow? State, events, crashes and the last log lines."
											className={`rounded-md border px-2 py-1 text-xs ${r.sandbox?.reason ? "border-ember-300 text-ember-700 hover:bg-ember-50" : "border-ink-200 text-ink-600 hover:bg-ink-50"}`}>
											{whyOpen === `${r.site}/${r.name}` ? "Hide" : "Why?"}
										</button>
										<button onClick={() => onDelete(r)}
											disabled={r.state === "Terminating"}
											title={r.state === "Terminating" ? "shutting down — this takes about 30s" : undefined}
											className="rounded-md border border-ink-200 px-2 py-1 text-xs text-ink-600 enabled:hover:bg-brick-50 enabled:hover:text-brick-700 disabled:cursor-not-allowed disabled:opacity-40">
											{r.state === "Terminating" ? "Deleting…" : "Delete"}
										</button>
										</div>
									) : (
										/* A vast shell is a FlowMesh TASK. Cancelling it is a job action
										   and lives on Jobs; offering a Delete here that did something
										   subtly different would be worse than offering none. */
										<a className="text-xs text-plum-600 hover:underline" href="/studio/compute/jobs">
											manage in Jobs
										</a>
									)}
								</td>
							</tr>
							{whyOpen === `${r.site}/${r.name}` && (
								<tr data-testid="why-panel">
									<td colSpan={99} className="bg-ink-50/60 px-4 py-3 text-xs text-ink-800">
										{whyErr && <p className="text-brick-700">{whyErr}</p>}
										{!why && !whyErr && <p className="text-ink-600">Asking {r.site}…</p>}
										{why && (
											<div className="space-y-2">
												<p className="text-meta"><span className="font-medium">{why.name}:</span> {why.summary}</p>
												{why.failure?.hint && why.failure.hint !== why.summary && <p className="text-ember-700">{why.failure.hint}</p>}
												{!!why.containers?.length && (
													<ul className="space-y-0.5 font-mono">{why.containers.map((c) => <li key={c.name}>{containerLine(c)}</li>)}</ul>
												)}
												{!!why.events?.length && (
													<div>
														<p className="font-medium text-ink-700">What Kubernetes said</p>
														<ul className="space-y-0.5">
															{why.events.slice(-10).map((e, i) => (
																<li key={i} className={e.type === "Warning" ? "text-ember-700" : "text-ink-700"}>
																	{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {e.reason}{e.count > 1 ? ` ×${e.count}` : ""}: {e.message}
																</li>
															))}
														</ul>
													</div>
												)}
												{Object.entries(why.logs ?? {}).map(([name, txt]) => (
													<details key={name}>
														<summary className="cursor-pointer text-ink-700">Last lines of {name}</summary>
														<pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-card p-2 font-mono text-micro text-ink-800">{txt}</pre>
													</details>
												))}
												{!!why.ended?.length && (
													<p className="text-ink-600">Earlier: {why.ended.map((e) => endedLine(e)).join(" · ")}</p>
												)}
											</div>
										)}
									</td>
								</tr>
							)}
							</Fragment>
						))}
					</tbody>
				</table>
			</div>
			)}

			{/* B5 (2026-11-29): boxes that ended, and why -- the reaper leaves no trace otherwise. */}
			{(() => {
				const ended = sites.flatMap((site) => endedForSite(site).map((e) => ({ ...e, site })))
					.sort((a, b) => b.ended_at - a.ended_at).slice(0, 6);
				return ended.length ? (
					<div className="mt-3 rounded-lg border border-ink-200 bg-card px-4 py-2.5 text-xs" data-testid="recently-ended">
						<p className="mb-1 font-medium text-ink-800">Recently ended</p>
						<ul className="space-y-0.5 text-ink-700">
							{ended.map((e) => (
								<li key={`${e.site}/${e.name}/${e.ended_at}`}>
									<span className="text-ink-600">{e.site}</span> · {endedLine(e)}
									{e.last_state?.hint && <span className="text-ink-600"> — {e.last_state.hint}</span>}
								</li>
							))}
						</ul>
					</div>
				) : null;
			})()}

			{/* GPUs AT EVERY SITE (2026-11-29, operator: "research-fleet/gpus merge into research-fleet/sandboxes"): every
			    card, how it is split (whole / MIG slices / shares) and who has it -- for everyone, where renting happens. */}
			<section id="gpus" className="mt-8 scroll-mt-4" data-testid="sandboxes-gpus">
				<GpusTab admin={isAdmin ? { items: everyone.data?.items ?? [], sites: everyone.data?.sites ?? [] } : null} />
			</section>

		</TabShell>
	);
}
