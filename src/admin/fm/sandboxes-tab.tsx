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
import { dedicatedRule, dockerSlices, gpuDockerLine, gpuUseLine, rentalSummary, sharedRule } from "../../lib/gpu-rental";
import { OFFICE_GPU_MOVED_NOTE } from "../../lib/fleet-api";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import GpusTab from "./gpus-tab";
import { toast } from "sonner";
import { CircleAlert, KeyRound, TerminalSquare } from "lucide-react";
import { useModalFocus } from "@/hooks/useModalFocus";
import { Link } from "react-router-dom";
import {
	PUBLIC_SANDBOX_SITE,
	SANDBOX_SITES,
	GPU_ONLY_SANDBOX_SITES,
	USER_SANDBOX_SITES,
	createDataset,
	createSandbox,
	chooseUsername,
	getUsername,
	startClaim,
	verifyClaim,
	type ClaimStart,
	type UsernameInfo,
	deleteDataset,
	deleteSandbox,
	createSbxSandbox,
	listSbxHardware,
	deleteSbxSandbox,
	listSbxSandboxes,
	SbxError,
	createForSite,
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
	dataSourcesForSite,
	datasetsForSite,
	datasetsWritableForSite,
	listDatasets,
	portPoolForSite,
	sliceLabel,
	cpuForSite,
	ttlForSite,
	dockerForSite,
	storesForSite,
	sizeDefaultsForSite,
	gpuProfileForSite,
	gpuEvictForSite,
	imagesForSite,
	isSshTaskActive,
	listSandboxesForSite,
	idleWorkerShells,
	workerToShell,
	sandboxToShell,
	sshCommandForSite,
	sshTaskToShell,
	syncKeys,
	uploadDatasetFile,
	type ComputeShell,
	type DatasetEntry,
	type DatasetLimits,
	type Sandbox,
} from "../../api/sandboxes";
import { fanoutForSites, listTasksForSite, listWorkersForSite, type FmFanout, type FmTask, type FmWorker } from "../../api/fm";

// Filtered server-side: an unfiltered task list is refused (see listTasksForSite).
const SSH_TASKS = { task_type: "ssh" } as const;
import { deleteSshKey, listSshKeys, uploadSshKey, type SshKey } from "../../api/ssh-keys";
import { SiteBadge, SiteStrip, TabShell, shortGpu, useFanout } from "./shared";
import UsernameCard from "./username-card";
import PortsEditor from "./ports-editor";
import { portNote } from "../../lib/username";
import { machineName } from "../../lib/fleet-view";
import { retryDelayMs, sandboxWaiting, sandboxWaitingWords, type SandboxWaiting } from "../../lib/sandbox-line";
import { me } from "../../api/me";
import { containerLine, endedLine, extendChoices, imageLine, saveDefaults } from "../../lib/sandbox-life";
import { cacheLine, cacheRules, clearBlock, createHint, type DockerCacheInfo } from "../../lib/docker-cache";
import { httpsUrl, inUseLine, poolLine, portsButtonLabel, portsNextStep, portsProblem } from "../../lib/ports";
import { PUBLIC_SITE } from "./fleet-tab";
import { AMD_SITE } from "./amd-notice";
import { LEGACY_GPU_RATES, LEGACY_MAX_HOURS, LEGACY_OPTIONS_NOTE, createBodyFor, errorWords, isSbxBox, legacyGpuRate, legacyPriceWords, sbxIdFor, sshCommandOf, type SbxSandbox } from "../../lib/legacy-gpu";
import {
	SBX_FOLDERS, SBX_GPU_CHOICES, SBX_IDLE_HOURS, SBX_SIZES, foldersNote, gpuParts, gpuPriceWords, lifeOf, lifeWords, matchedWords, newNonce, sizeNeeds, sbxCardTypes, sbxConnect,
	sbxCreateBody, sbxDeleteWords, sbxDueWords, sbxErrorWords, sbxIsLive, sbxRefusalAction, sbxKeyReused, sbxListErrorWords, sbxNameProblem, sbxNameTaken, sbxShells,
	sbxStateWord, sbxSummary, skippedWords, SBX_KEY_REUSED_WORDS,
	type SbxGpu, type SbxLife, type SbxSize,
	SBX_DOCKER_DISK_GB,
	SBX_DOCKER_DISKS,
} from "../../lib/sbx-create";
import { ANY_HW, cpuName, hwBody, hwCardTypes, hwMost, hwOptions, hwRoomWords, serverName, shortModel, siteName, type HwPick, type HwServer } from "../../lib/sbx-hardware";
import { getMyUsername } from "../../api/username";
import { currentMySbx, reloadAdminBoxes, reloadMySbx, useGpuMaps, useMySbx, useSbxRoster } from "./sbx-data";
import { fetchSandboxRuns } from "@/api/super-admin";
import { ariaSort, SortButton } from "@/components/ui/sort-head";
import { cardWords, listView, nextSort, NO_QUERY, type ListQuery, type ListSort, type ShellType } from "../../lib/sandbox-list";

/** Sites whose shells come from FlowMesh rather than sandbox-control. Admin-only:
 *  vast bills by the hour, which is exactly why it is not on the public tier. */
const SSH_TASK_SITES = ["vast", AMD_SITE];

const EMPTY: FmFanout<FmTask> = { items: [], sites: [] };

/** Sentinel for "I'll type my own" -- a real ref can never collide with it. */
const CUSTOM_IMAGE = "__custom__";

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
	if (r.kind === "sbx") return sbxIsLive(r.state);
	if (r.kind === "sandbox") return r.state === "Running" || r.state === "Queued" || r.state === "Pending";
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

// What sbx said about the boxes made in this browser (its list carries no `auto_pause` / `mounted`): kept per browser
// so a row and its Delete confirmation say whether the home folder outlives the box. A convenience only: without it
// the row says "kept only if mounted".
// Kept per lum.id username (`sbx-made-v1:<user>`), so a second person in this browser never reads the first one's.
const MADE_KEY = "sbx-made-v1";
type Made = Record<string, Pick<SbxSandbox, "auto_pause" | "mounted" | "template">>;
function readMade(user: string | null | undefined): Made {
	if (!user) return {};
	try { return JSON.parse(localStorage.getItem(`${MADE_KEY}:${user}`) ?? "{}") as Made; } catch { return {}; }
}
function rememberMade(user: string, s: SbxSandbox) {
	try {
		const all = readMade(user);
		all[s.id] = { auto_pause: s.auto_pause, mounted: s.mounted ?? [], template: s.template };
		const keep = Object.keys(all).slice(-50);
		localStorage.setItem(`${MADE_KEY}:${user}`, JSON.stringify(Object.fromEntries(keep.map((k) => [k, all[k]]))));
	} catch { /* storage unavailable: rows say "kept only if mounted" */ }
}

/** What New sandbox makes. "sbx" = a sandbox on the sandbox service; "site" = the old per-site form (sandbox-control),
 *  offered while any site's list does not say `create.frozen: true`; "gb10" / "amd395" = a whole machine sbx rents
 *  through an old site, offered on its own when that site's old form is frozen (lib/legacy-gpu.ts). */
type CreateKind = "sbx" | "site" | "gb10" | "amd395";

/** New sandbox on the sandbox service: the same box `ctl new sbx/NAME` makes (lib/sbx-create.ts), entered the same way.
 *  Size, folders, how long it may sit idle, a name, and a GPU (8 GB slices or a whole card) for every signed-in account
 *  (operator 2026-12-22, lumid-broker ADR 0068). The server decides: the wallet hold, the key's hourly cap and budget
 *  gate a GPU create, and a refusal is said in words (sbxErrorWords). */
function SbxCreateForm({ onCreated }: { onCreated: () => void }) {
	const [user, setUser] = useState<string | null | undefined>(undefined);
	const [name, setName] = useState("dev");
	const [size, setSize] = useState<SbxSize>("c2m4");
	const [idle, setIdle] = useState<number>(SBX_IDLE_HOURS[0]);
	const [gpu, setGpu] = useState<SbxGpu>("none");
	const [folders, setFolders] = useState(true);
	const [docker, setDocker] = useState(false);
	const [diskGb, setDiskGb] = useState<number>(SBX_DOCKER_DISK_GB);
	const [beside, setBeside] = useState(false);
	// Where it must run ("" = any). The servers this account may use, read again every 20 s; null = not known (yet).
	const [hw, setHw] = useState<HwServer[] | null>(null);
	const [pick, setPick] = useState<HwPick>(ANY_HW);
	useEffect(() => {
		let alive = true;
		const load = () => { listSbxHardware().then((l) => { if (alive) setHw(l); }).catch(() => undefined); };
		load();
		const t = setInterval(() => { if (!document.hidden) load(); }, 20_000);
		return () => { alive = false; clearInterval(t); };
	}, []);
	const most = useMemo(() => (hw?.length ? hwMost(hw, pick) : { cards: 1, slices: 2 }), [hw, pick]);
	const { kind: gpuKind, n: gpuN } = gpuParts(gpu);
	const gpuMost = gpuKind === "card" ? most.cards : most.slices;
	const box = sizeNeeds(size);
	const [busy, setBusy] = useState(false);
	const [made, setMade] = useState<{ name: string; connect: string; skipped: string[]; homeDir: string | null; life: SbxLife; hours: number } | null>(null);
	// One nonce per submit: a second press after a failed or unanswered one re-sends the SAME create (sbx answers with
	// the box it already made); any change to the form, or a success, makes the next press a new create.
	const nonce = useRef<string | null>(null);
	// The last refusal, said under the Create button until the form changes (a toast was gone before "top up" could be read).
	const [refused, setRefused] = useState<{ words: string; action: ReturnType<typeof sbxRefusalAction> } | null>(null);
	useEffect(() => { nonce.current = null; setRefused(null); }, [name, size, idle, gpu, folders, docker, diskGb, beside, pick]);
	const roster = useSbxRoster();
	// Prices come from the servers the choices leave; without that list, the roster (admins only), then the price book (null).
	const cardTypes = useMemo(() => (hw?.length ? hwCardTypes(hw, pick) : roster?.status === "ok" ? sbxCardTypes(roster.roster.nodes) : null), [hw, pick, roster]);
	// Your live boxes: a name one of them already has is refused here (the gateway enters a box by its name). sbx itself
	// does not check names, and the gateway's per-person box limit is its own setting, which no API reads.
	const mySbx = useMySbx();
	useEffect(() => {
		let alive = true;
		getMyUsername().then((u) => { if (alive) setUser(u.username ?? null); }).catch(() => { if (alive) setUser(null); });
		return () => { alive = false; };
	}, []);
	// A press that is a retry of an unanswered create (same nonce) may find its own box in the list: not "taken".
	const problem = sbxNameProblem(name) ?? (nonce.current ? null : sbxNameTaken(name, mySbx.data?.list));
	async function create() {
		if (!user || problem) return;
		setBusy(true); setMade(null); setRefused(null);
		if (!nonce.current) nonce.current = newNonce();
		try {
			const res = await createSbxSandbox(sbxCreateBody({ user, name, size, idleHours: idle, gpu, folders, docker, diskGb, beside, where: hwBody(pick), gpuModel: pick.gpuModel, nonce: nonce.current }));
			nonce.current = null;
			if (res?.id) rememberMade(user, res);
			const n = name.trim();
			setMade({ name: n, connect: sbxConnect(n), skipped: skippedWords(res.skipped_mounts), homeDir: res.home_dir || null,
				life: lifeOf({ ...res, gpu: gpu !== "none" }), hours: idle });
			toast.success(`creating ${n}`);
			onCreated();
		} catch (e: any) {
			const reused = e instanceof SbxError ? sbxKeyReused(e.status, e.body) : null;
			if (reused) {
				// The answer to an earlier press was lost and its box has ended since. Read the list again; if a live box
				// is there after all, it is the one this press made, else the next press is a new create.
				await reloadMySbx().catch(() => undefined);
				const n = name.trim();
				const box = (currentMySbx()?.list ?? []).find((b) => !!reused.id && b.id === reused.id && sbxIsLive(sbxStateWord(b.state)));
				if (box) {
					nonce.current = null;
					setMade({ name: n, connect: sbxConnect(n), skipped: [], homeDir: null, life: lifeOf(box), hours: idle });
					toast.success(`${n} was already made`);
					onCreated();
				} else {
					nonce.current = newNonce(); // a fresh key: the next press is a new create
					toast.error(SBX_KEY_REUSED_WORDS);
				}
			} else {
				setRefused(e instanceof SbxError
					? { words: sbxErrorWords(e.status, e.body), action: sbxRefusalAction(e.status, e.body) }
					: { words: "The sandbox service did not answer. Press Create again: it will not make a second box.", action: null });
			}
		} finally { setBusy(false); }
	}
	return (
		<div className="space-y-4" data-testid="sbx-create">
			<Section title="Size">
				<Choices aria-label="sandbox size">
					{gpu !== "none" && <Choice selected={size === "gpu"} onClick={() => setSize("gpu")} title="Matched to the GPU" detail={matchedWords(gpu)} />}
					{SBX_SIZES.map((z) => (
						<Choice key={z.size} selected={size === z.size} onClick={() => setSize(z.size)}
							title={`${z.vcpu} vCPU`} detail={`${z.memGi} GiB memory`} />
					))}
				</Choices>
			</Section>
			<Section title="GPU">
				<Choices aria-label="GPU">
					{SBX_GPU_CHOICES.map((g) => (
						<Choice key={g.kind} selected={gpuKind === g.kind} title={g.label} detail={g.detail}
							onClick={() => {
								// The size follows the GPU until you pick one: matched with a GPU, the smallest without.
								if (g.kind === "none") { if (size === "gpu") setSize("c2m4"); } else if (gpu === "none") setSize("gpu");
								setGpu(g.kind === "none" ? "none" : gpuKind === g.kind ? gpu : `${g.kind}1`);
							}} />
					))}
				</Choices>
				{gpuKind !== "none" && (
					<label className="mt-2 block text-xs text-ink-600">
						{gpuKind === "card" ? "How many cards" : "How much of a card"}
						<select value={gpuN} onChange={(e) => setGpu(`${gpuKind}${Number(e.target.value)}`)} data-testid="sbx-gpu-count"
							className="mt-1 block rounded-md border border-ink-300 px-2 py-1 text-sm">
							{Array.from({ length: Math.max(gpuMost, gpuN) }, (_, i) => i + 1).map((n) => (
								<option key={n} value={n}>{gpuKind === "card" ? `${n} card${n === 1 ? "" : "s"}` : `${n} slice${n === 1 ? "" : "s"}, ${n * 8} GB`}{n > gpuMost ? " (more than any matching server has)" : ""}</option>
							))}
						</select>
					</label>
				)}
				{gpu !== "none" && <p className="mt-1.5 max-w-2xl text-xs text-ink-700" data-testid="sbx-gpu-price">{gpuPriceWords(gpu, cardTypes)}</p>}
			</Section>
			{hw && hw.length > 0 && (
				<Section title="Where it runs">
					<div className="flex flex-wrap items-end gap-3" data-testid="sbx-where">
						{([
							["site", "Cluster", siteName], ["server", "Server", serverName],
							["cpu", "CPU model", cpuName], ...(gpuKind !== "none" ? [["gpuModel", "GPU model", shortModel] as const] : []),
						] as const).map(([key, label, words]) => {
							const opts = hwOptions(hw, pick, gpu, key, box.vcpu, box.memGi);
							return (
								<label key={key} className="min-w-0 text-xs text-ink-600">
									{label}
									<select value={pick[key]} onChange={(e) => setPick({ ...pick, [key]: e.target.value })} data-testid={`sbx-where-${key}`}
										className="mt-1 block max-w-[16rem] rounded-md border border-ink-300 px-2 py-1 text-sm">
										<option value="">Any</option>
										{pick[key] && !opts.some((o) => o.value === pick[key]) && <option value={pick[key]}>{words(pick[key])} (does not match)</option>}
										{opts.map((o) => <option key={o.value} value={o.value}>{words(o.value)}{o.room ? "" : " (no room now)"}</option>)}
									</select>
								</label>
							);
						})}
					</div>
					<p className="mt-1.5 max-w-2xl text-xs text-ink-700" data-testid="sbx-where-room">{hwRoomWords(hw, pick, gpu, box.vcpu, box.memGi)}</p>
				</Section>
			)}
			<Section title="Containers">
				<div className="max-w-2xl space-y-1.5 text-xs text-ink-700">
					<label className="flex items-start gap-2">
						<input type="checkbox" className="mt-0.5" checked={docker && gpu === "none"} disabled={gpu !== "none"} onChange={(e) => setDocker(e.target.checked)} data-testid="sbx-docker" />
						<span>
							Docker inside
							<span className="block text-ink-600">
								{gpu !== "none" ? "With a GPU this is on for test accounts only, until its security review. For CPU containers next to a GPU box, use the option below."
									: "A real Linux kernel and Docker with Compose. Start it with dockerd-start. No site folders in this kind of box yet."}
							</span>
						</span>
					</label>
					{docker && gpu === "none" && (
						<label className="ml-5 flex flex-wrap items-center gap-2">
							Disk for images and containers
							<select value={diskGb} onChange={(e) => setDiskGb(Number(e.target.value))} data-testid="sbx-disk"
								className="rounded-md border border-ink-300 px-2 py-1 text-sm">
								{SBX_DOCKER_DISKS.map((n) => <option key={n} value={n}>{n} GB</option>)}
							</select>
							<span className="text-ink-600">The server sets all of it aside, so a smaller one finds room more easily.</span>
						</label>
					)}
					<label className="flex items-start gap-2">
						<input type="checkbox" className="mt-0.5" checked={beside} onChange={(e) => setBeside(e.target.checked)} data-testid="sbx-beside" />
						<span>
							Let programs inside start CPU sandboxes beside it
							<span className="block text-ink-600">
								They run on the same server at normal CPU speed, reach this box by name and share its /shared folder. They end when it ends, and are billed like any sandbox.{" "}
								<Link to="/studio/research-fleet/api" className="text-plum-700 underline">How to start one</Link>
							</span>
						</span>
					</label>
					<p className="text-ink-600" data-testid="sbx-stacks-note">
						Several services that belong together (a Compose file, with a shared /scratch folder)? Start them as a stack from code:{" "}
						<Link to="/studio/research-fleet/api" className="text-plum-700 underline">see the API page</Link>.
					</p>
				</div>
			</Section>
			<Section title="Folders">
				<label className="flex max-w-2xl items-start gap-2 text-xs text-ink-700">
					<input type="checkbox" className="mt-0.5" checked={folders && !(docker && gpu === "none")} disabled={docker && gpu === "none"} onChange={(e) => setFolders(e.target.checked)} data-testid="sbx-folders" />
					<span>
						{SBX_FOLDERS.map((f, i) => (
							<Fragment key={f.path}>{i > 0 && " · "}<code className="rounded bg-ink-50 px-1">{f.path}</code> {f.words}</Fragment>
						))}
						<span className="block text-ink-600" data-testid="sbx-folders-note">{foldersNote()}</span>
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
						Idle time
						<select value={idle} onChange={(e) => setIdle(Number(e.target.value))}
							className="mt-1 block rounded-md border border-ink-300 px-2 py-1 text-sm">
							{SBX_IDLE_HOURS.map((h) => <option key={h} value={h}>{h} h with nobody connected</option>)}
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
				<p className="min-w-0 max-w-md text-meta text-ink-800" data-testid="create-summary">{sbxSummary({ size, idleHours: idle, gpu, folders, docker, diskGb, beside })}</p>
				<Button onClick={() => void create()} disabled={busy || !user || !!problem} data-testid="sbx-create-button">
					{busy ? "creating…" : "Create sandbox"}
				</Button>
				{refused && (
					<div className="mt-2 flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-brick-200 bg-brick-50 px-3 py-2 text-xs text-brick-700" role="alert" data-testid="sbx-refused">
						<CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
						<span className="min-w-0 flex-1">{refused.words}</span>
						{refused.action && (refused.action.external
							? <a href={refused.action.href} target="_blank" rel="noreferrer" className="font-medium underline" data-testid="sbx-refused-action">{refused.action.label}</a>
							: <Link to={refused.action.href} className="font-medium underline" data-testid="sbx-refused-action">{refused.action.label}</Link>)}
					</div>
				)}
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
						<div data-testid="sbx-made-life">{lifeWords(made.life, made.hours)}</div>
						{made.homeDir && <div>Your old home is at <code className="rounded bg-card px-1">{made.homeDir}</code>.</div>}
						{made.skipped.map((w) => <div key={w} className="text-ember-700">Not mounted: {w}</div>)}
					</div>
				)}
			</div>
		</div>
	);
}

export default function SandboxesTab({ isAdmin }: { isAdmin: boolean }) {
	// office is user-tier now; the GPU reservation is enforced in sandbox-control,
	// not by hiding the site. NUS stays admin-only.
	const sites = isAdmin ? SANDBOX_SITES : USER_SANDBOX_SITES;
	const [target, setTarget] = useState(PUBLIC_SANDBOX_SITE);
	const [busy, setBusy] = useState(false);
	// A GPU create waiting its turn (the site's line): what it said, and whether to stop asking.
	const [waiting, setWaiting] = useState<SandboxWaiting | null>(null);
	// A GB10 / AMD 395 box just rented through sbx: its name and the ssh command to type.
	const [sbxMade, setSbxMade] = useState<{ name: string; command: string | null } | null>(null);
	const stopWaiting = useRef(false);
	// The create form lives in a dialog. It has grown to eight controls, and as a
	// permanently-open panel it pushed the thing people actually come here for --
	// the list of their running sandboxes -- below the fold. Creating is
	// occasional; looking is constant.
	const [createOpen, setCreateOpen] = useState(false);
	const createRef = useModalFocus(createOpen, () => setCreateOpen(false));
	// What the dialog makes; null = not picked yet (the old form while any site still makes old boxes, else sbx).
	const [createKindPicked, setCreateKind] = useState<CreateKind | null>(null);
	// Which running sandbox's ports are being edited ("site/name"), if any.
	const [editingPorts, setEditingPorts] = useState<string | null>(null);
	// B5 (2026-11-29): the "Why?" report under a row, keyed site/name.
	const [whyOpen, setWhyOpen] = useState<string | null>(null);
	const [why, setWhy] = useState<WhyReport | null>(null);
	const [whyErr, setWhyErr] = useState<string | null>(null);
	// WHO YOU ARE AT THE TARGET SITE. Per site: home and NUS name the same person differently.
	// null = the site predates usernames (or has not answered), and nothing below renders.
	const [ident, setIdent] = useState<UsernameInfo | null>(null);
	// A username to pick before the first box (only offered while ident.can_choose).
	const [wantUser, setWantUser] = useState("");
	// Claiming an existing host login: the login typed, then the server's instructions.
	const [claimName, setClaimName] = useState("");
	const [claim, setClaim] = useState<ClaimStart | null>(null);
	const [claimBusy, setClaimBusy] = useState(false);
	// Which /home: "" = the server's default (your host home when you have one), a host alias,
	// or "volume" for the sandbox volume.
	const [homeChoice, setHomeChoice] = useState("");
	const [name, setName] = useState("dev");
	const [gpu, setGpu] = useState(0);
	const [docker, setDocker] = useState(false);
	// CPU cores for a CPU sandbox, from the site's published menu (cpuForSite). 2 matches the
	// server's own default, so an untouched form asks for what it always got.
	const [cpu, setCpu] = useState(2);
	// WHICH card, "" = any. Separate from the count because they are different questions and
	// only one of them had an answer before: a mixed site could say "give me 1 GPU" and got
	// whichever node the scheduler liked, which at office means a 5080 five times in seven.
	const [gpuProduct, setGpuProduct] = useState("");
	// A MIG slice (NUS: H100 2g.24gb) or a KAI share (office: ~8 GB of a card) instead of whole cards; "" = whole cards.
	const [gpuSlice, setGpuSlice] = useState("");
	// DEDICATED = whole card(s), yours alone, and the only kind stopped for low GPU use (operator 2026-11-29:
	// "put a checkbox for dedicated. only that applies the eviction"). Unticked = a shared piece (slice/share).
	const [dedicated, setDedicated] = useState(true);
	const [ttl, setTtl] = useState(8);
	// "" means "let the site choose". Kept distinct from a concrete ref so the default
	// stays the SERVER's to change -- baking today's default in here is how a UI starts
	// contradicting the service it talks to.
	// Attached data sources. NOT a dataset mount: selecting one injects the env a
	// client needs to reach a live store, so the sandbox queries in place and
	// copies nothing. Empty by default -- attaching is a deliberate act.
	const [sources, setSources] = useState<string[]>([]);
	// Container ports to publish on a real public TCP port. Empty by default:
	// every claim spends a shared, capped load-balancer frontend, so publishing
	// is a deliberate act rather than something a default turns on.
	const [ports, setPorts] = useState<string[]>([]);
	const [image, setImage] = useState("");
	const [customImage, setCustomImage] = useState("");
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
	// EVERYONE'S sandboxes (admins) and your own sbx sandboxes are the shared reads in sbx-data.ts: the usage section at the
	// bottom (GpusTab) counts from the very same answers, so this list and those numbers never disagree.
	const mySbx = useMySbx();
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

	const refresh = useCallback(() => {
		boxes.refresh();
		shells.refresh();
		// The roster too: finishing a session frees a box, and that box's row comes
		// from here — leave it out and a just-released machine stays hidden until
		// the next poll, which is the exact gap this feature closes.
		boxRoster.refresh();
		// The admin table too: after a create or delete it would otherwise trail the list above by
		// up to its 30s poll, showing a sandbox that is gone (or missing one that exists).
		if (isAdmin) void reloadAdminBoxes();
		void reloadMySbx();
	}, [boxes, shells, boxRoster, isAdmin]);

	const rows = useMemo(() => {
		// A task list is history as well as state, so filter BEFORE mapping: only
		// sessions that could still be connected to belong beside a live sandbox.
		const live = (shells.data?.items ?? []).filter((t) => t.task_type === "ssh" && isSshTaskActive(t));
		const merged = [
			// Your boxes on the sandbox service first: new boxes are made there.
			...sbxShells(mySbx.data?.list ?? [], mySbx.data?.me ?? null, readMade(mySbx.data?.me),
				boxes.data ? new Set(boxes.data.items.map((b) => `${b.site}:${b.name}`)) : null),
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
	}, [boxes.data, shells.data, boxRoster.data, mySbx.data]);
	const sbxListError = mySbx.data?.error ? sbxListErrorWords(mySbx.data.error.status) : null;

	// TYPE OF EACH ROW. A site's box says its card count; the model is its machine's, from the GPU map the section
	// below already reads. An sbx list says only cpu or gpu, so for a GPU one the count and model come from the runs view.
	const gpuMaps = useGpuMaps();
	const [sbxCards, setSbxCards] = useState<Map<string, { cards: number; model: string }>>(new Map());
	const sbxGpuIds = rows.filter((r) => r.kind === "sbx" && r.gpuKind === "gpu").map((r) => r.sbxId).sort().join(",");
	useEffect(() => {
		if (!sbxGpuIds) return;
		let gone = false;
		void fetchSandboxRuns("", 200, { type: "gpu", state: "running" })
			.then((p) => { if (!gone) setSbxCards(new Map(p.runs.map((x) => [x.id, { cards: x.gpu_cards, model: x.gpu_model ?? "" }]))); })
			.catch(() => {}); // the row then says GPU without the card
		return () => { gone = true; };
	}, [sbxGpuIds]);
	const hardware = useMemo(() => {
		const models = new Map<string, string>();
		for (const s of Object.values(gpuMaps.state)) for (const n of s.map?.nodes ?? []) if (n.product) models.set(machineName(n.node).toLowerCase(), n.product);
		return new Map(rows.map((r): [string, { type: ShellType | null; gpuText: string }] => {
			if (r.kind === "sandbox") {
				const b = r.sandbox;
				if (!b?.gpu && !b?.gpu_slice) return [r.key, { type: "CPU", gpuText: "" }];
				const model = models.get(machineName(r.node ?? "").toLowerCase()) ?? "";
				return [r.key, { type: "GPU", gpuText: b.gpu_slice ? b.gpu_slice_label ?? `slice ${b.gpu_slice}` : cardWords(b.gpu, model) }];
			}
			if (r.kind === "sbx") {
				const c = sbxCards.get(r.sbxId ?? "");
				return [r.key, r.gpuKind === "gpu" ? { type: "GPU", gpuText: c ? cardWords(c.cards, c.model) : "" } : { type: "CPU", gpuText: "" }];
			}
			// A FlowMesh session runs on the machine its worker names.
			const w = r.gpuKind ? undefined : boxRoster.data?.items.find((x) => [x.id, x.alias, x.node_alias].includes(r.node ?? ""));
			const box = w ? workerToShell(w) : r;
			return [r.key, { type: box.gpuKind === "gpu" ? "GPU" : box.gpuKind === "cpu" ? "CPU" : null,
				gpuText: box.gpuKind === "gpu" ? cardWords(box.gpu ?? 0, box.gpuModel ?? "") : "" }];
		}));
	}, [rows, gpuMaps.state, sbxCards, boxRoster.data]);

	const [listQuery, setListQuery] = useState<ListQuery>(NO_QUERY);
	const shown = listView(rows.map((r) => ({
		key: r.key, site: r.site, name: r.name, state: r.state, ...hardware.get(r.key)!, connect: r.connect, owner: r.owner,
		expiresAt: r.expiresAt,
		more: [r.sandbox?.pod, r.detail, r.node && machineName(r.node), ...(r.ports ?? []).flatMap((x) => [x.connect, x.label])],
	})), listQuery).map((i) => rows[i]);
	// A picked choice stays listed even when its last row has gone, so the filter never hides itself.
	const choices = (values: string[], picked: string) => [...new Set([...values, ...(picked ? [picked] : [])])].sort();
	// One column can hold two values, each with its own sort.
	const sortHead = (...keys: [ListSort, string][]) => {
		const on = keys.find(([k]) => listQuery.sort === k);
		return (
			<th className="px-2 py-2 align-bottom" aria-sort={ariaSort(on ? listQuery.dir : null)}>
				<span className="flex flex-wrap gap-x-2">
					{keys.map(([k, words]) => (
						<SortButton key={k} dir={listQuery.sort === k ? listQuery.dir : null} onClick={() => setListQuery(nextSort(listQuery, k))}>{words}</SortButton>
					))}
				</span>
			</th>
		);
	};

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

	// THE SELECTOR MUST NOT OFFER WHAT CANNOT BE SCHEDULED.
	// A sandbox is one Pod on one node, so the ceiling is max(per-node GPUs) — at home that is
	// 1, against a site total of 4. Offering "2" produced a pod that sat unschedulable forever
	// while the strip cheerfully read "4/4 GPUs free". Until a site answers with a profile we
	// fall back to 1, which is the only count every GPU site is known to satisfy.
	// Served per-site and per-CALLER: a non-admin's list is filtered server-side, so what is
	// here is already what this person may rent. Empty on a site not yet running a build that
	// serves it, which falls back to the site-wide ceiling exactly as before.
	const gpuProducts = gpuInfo?.products ?? [];
	const chosenProduct = gpuProducts.find((p) => p.product === gpuProduct);

	// THE CEILING FOLLOWS THE CARD, NOT THE SITE.
	// The site-wide number is max() across every product — at office that is 2, true only of the
	// RTX 6000 Ada, which sits two to a box. Leaving it site-wide while a 5080 is selected offers
	// a 2-GPU pod that can never be scheduled: the same bug the site-wide ceiling itself fixed at
	// the fleet level, one layer down. "Any" keeps the site-wide value, which is correct — with
	// no card named, the best any node can do is still the best any node can do.
	const gpuCeiling = chosenProduct ? chosenProduct.max_per_sandbox : (gpuInfo ? gpuInfo.max_per_sandbox : 1);

	// POWERS OF TWO, NOT EVERY INTEGER: 0/1/2/4 on the H200s, 0/1/2 on the RTX 6000 Ada.
	// Multi-GPU work in a sandbox is tensor-parallel, and a TP degree has to divide the model's
	// attention heads evenly — 3 divides almost nothing anyone actually runs, so offering it
	// offers a count that no framework here will load a model on. Same family of mistake as
	// offering a count the scheduler cannot place: the pod would start and the job would not.
	const gpuOptions = [0, ...[1, 2, 4, 8, 16].filter((n) => n <= gpuCeiling)];

	// The largest count actually OFFERED, which is not always the ceiling — a hypothetical 3-GPU
	// node offers 2. The clamp below has to snap to this, not to the ceiling, or it would set a
	// value that is not in the list and the select would render blank.
	const maxGpu = gpuOptions[gpuOptions.length - 1];

	// Clamp a stale selection when the user switches to a site with a lower ceiling, or the
	// request goes out asking for a GPU count this site can never place.
	useEffect(() => {
		if (gpu > maxGpu) setGpu(maxGpu);
	}, [maxGpu, gpu]);

	// Cards are per-site and the names do not overlap, so a selection carried across a site
	// switch names nothing and would be sent as a product the target site would 400. Drop it
	// whenever it stops matching something on offer — that covers the site switch and a card
	// that goes away mid-session (a node drained, a driver skew taking it out of the pool).
	// A GPU Docker box picks from its own list (one card model per MIG machine), which can name a card that is not
	// free as a whole one right now (all four H200s rented), so in Docker mode that list is what counts.
	useEffect(() => {
		const offered = docker ? (dockerForSite(target)?.gpu_cards ?? []).map((c) => c.product ?? "") : gpuProducts.map((p) => p.product);
		if (gpuProduct && !offered.includes(gpuProduct)) setGpuProduct("");
	}, [gpuProduct, gpuProducts, docker, target]);

	// The catalog is served per-site (see imagesForSite). Offer only entries matching the
	// CPU/GPU choice: a CUDA image on a CPU sandbox is several GB of pull for libraries that
	// cannot be used, and a slim CPU image on a GPU box has no CUDA runtime in it at all.
	const pool = portPoolForSite(target);
	// CPU SIZE — a CPU sandbox only. The menu is the SITE's answer, not a table in the UI:
	// sandbox-control refuses any other count (400), so offering one here would be a control
	// that can only produce an error. No menu published (older server) → no control, no cpu sent.
	const cpuInfo = cpuForSite(target);
	// Lifetime menu: whatever of 2/8/24/48h the site's ceiling for THIS kind of box allows. A server
	// that publishes no ceilings is the old single 24h cap. Offering more than the server accepts
	// would be the GPU-selector bug again in a different field.
	// Docker inside the box: offered only where the site has Docker-capable machines. CPU only, so ticking it
	// clears the GPU choice, and the GPU menu is locked while it is ticked.
	const dockerInfo = dockerForSite(target);
	const dockerAvailable = Boolean(dockerInfo?.enabled);
	// GPU Docker box: one card model per MIG machine (H100 on h0, H200 on s0); the chosen one rides in gpu_product.
	const dockerCards = dockerInfo?.gpu_cards ?? [];
	const dockerCard = dockerCards.find((c) => (c.product ?? "") === gpuProduct) ?? dockerCards[0];
	useEffect(() => {
		if (docker && dockerInfo?.cache && target === dcSite) void loadDockerCache();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [docker, target, Boolean(dockerInfo?.cache)]);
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
	useEffect(() => {
		if (docker && !dockerAvailable) setDocker(false);
	}, [docker, dockerAvailable]);
	const ttlInfo = ttlForSite(target);
	const ttlMax = gpu > 0 ? (ttlInfo?.gpu_max_hours ?? 24) : (ttlInfo?.cpu_max_hours ?? 24);
	const ttlOptions = [2, 8, 24, 48].filter((h) => h <= ttlMax);
	useEffect(() => {
		if (ttl > ttlMax) setTtl(ttlOptions[ttlOptions.length - 1] ?? 8);
	}, [ttl, ttlMax]); // eslint-disable-line react-hooks/exhaustive-deps
	const cpuOptions = cpuInfo?.sizes ?? [];
	useEffect(() => {
		if (cpuOptions.length && !cpuOptions.includes(cpu)) setCpu(cpuOptions.includes(2) ? 2 : cpuOptions[0]);
	}, [cpuOptions, cpu]);
	// Memory follows cores at the site's published ratio (NUS: 8 GiB per core since 2026-11-27),
	// else 4 GiB each — the 2-core / 8 GiB ratio every sandbox had before sizes existed — capped
	// at the site's ceiling. Sent explicitly, so the box is exactly what the menu says.
	const memPerCore = cpuInfo?.mem_per_core_gi || 4;
	const memFor = (n: number) => Math.min(n * memPerCore, cpuInfo?.max_memory_gi ?? n * memPerCore);
	const cpuMemoryGi = cpuInfo ? memFor(cpu) : undefined;
	// A GPU box sends no cpu/memory, so the server's per-GPU defaults ARE its size. Shown only
	// when the site publishes them; otherwise it is the old 2 CPU / 8 GiB and we say nothing.
	const sizeDefaults = sizeDefaultsForSite(target);
	const gpuBoxSize = gpu > 0 && sizeDefaults?.gpu_cpu_per_gpu && sizeDefaults?.gpu_mem_per_gpu_gi
		? `${Math.min(gpu * sizeDefaults.gpu_cpu_per_gpu, cpuInfo?.max_cpu ?? Infinity)} cores · ${
			Math.min(gpu * sizeDefaults.gpu_mem_per_gpu_gi, cpuInfo?.max_memory_gi ?? Infinity)} GiB RAM`
		: null;
	// Only real, in-range, de-duplicated numbers reach the request. sandbox-control
	// validates all of this again — it has to, since the pool is shared — but
	// refusing here keeps a typo from costing a create round-trip.
	const wantedPorts = Array.from(new Set(
		ports.map((p) => Number.parseInt(p, 10)).filter((n) => Number.isFinite(n) && n >= 1 && n <= 65535)));
	const siteSources = dataSourcesForSite(target);
	const siteDatasets = datasetsForSite(target);
	const siteImages = imagesForSite(target);
	const imageChoices = (siteImages?.catalog ?? []).filter((c) => Boolean(c.gpu) === gpu > 0);
	const siteDefaultImage = gpu > 0 ? siteImages?.default_gpu : siteImages?.default_cpu;

	// Switching between CPU and GPU invalidates the selection -- the chosen ref is, by the
	// filter above, the wrong kind now. Fall back to the site default rather than silently
	// sending a CUDA image to a CPU sandbox.
	useEffect(() => {
		if (image && image !== CUSTOM_IMAGE && !imageChoices.some((c) => c.ref === image)) setImage("");
	}, [gpu, image, imageChoices]);

	// Rendered beside the GPUs field and NOWHERE ELSE. It was also in the subtitle,
	// so the same 41-char model name appeared twice on one screen -- added here
	// earlier today, and the reason this tab read as cluttered.
	// With a card selected the label describes THAT card; with a uniform pool it describes the
	// only one there is. The old `${models.length} GPU types` branch is gone: it named a number
	// nobody could act on, and the selector below now answers the question it was dodging.
	const gpuLabel = chosenProduct
		? `${shortGpu(chosenProduct.product)}${chosenProduct.memory_gb ? ` · ${chosenProduct.memory_gb} GB` : ""}`
		: gpuInfo?.model
			? `${shortGpu(gpuInfo.model)}${gpuInfo.memory_gb ? ` · ${gpuInfo.memory_gb} GB` : ""}`
			: "";

	// Shared sizes on offer at this site: MIG slices (NUS) and KAI shares (office), each naming its card.
	const gpuSizes = gpuInfo?.slices ?? [];
	const evictPolicy = gpuEvictForSite(target);
	// ONE choice instead of three scattered controls (count, Dedicated, Docker): what the box runs on.
	const runMode: "cpu" | "whole" | "shared" = gpu === 0 ? "cpu" : dedicated ? "whole" : "shared";
	// GB10 and AMD 395 are whole-machine rentals made through the sbx front door (lib/legacy-gpu.ts). Every other box
	// keeps the site's own path. Docker boxes and shared sizes are never these.
	const pickedProduct = docker ? "" : gpuProduct || (gpuProducts.length === 1 ? gpuProducts[0].product : "");
	const legacyRate = runMode === "whole" && !docker ? legacyGpuRate(target, pickedProduct) : null;
	// A GPU-only site (amd) never shows CPU: a form that arrives with CPU chosen (the default, or the previous site)
	// moves to a whole GPU.
	useEffect(() => {
		if (GPU_ONLY_SANDBOX_SITES.includes(target) && gpu === 0) { setDedicated(true); setGpu(1); }
	}, [target, gpu]);
	const setRunMode = (m: "cpu" | "whole" | "shared") => {
		if (m === "cpu") { setGpu(0); setDedicated(true); return; }
		setDocker(false);
		if (m === "whole") { setDedicated(true); setGpu(Math.max(1, gpu)); }
		else { setDedicated(false); setGpu(1); }
	};
	// Leaving Dedicated picks the first size with room; returning to it drops the size. A size that vanished
	// (site switch, all taken) falls back the same way, so the request never names a size that is not offered.
	useEffect(() => {
		if (dedicated) { if (gpuSlice) setGpuSlice(""); return; }
		if (!gpuSizes.length) { setDedicated(true); return; }
		if (!gpuSizes.some((z) => z.slice === gpuSlice)) setGpuSlice((gpuSizes.find((z) => z.free > 0) ?? gpuSizes[0]).slice);
		if (gpu !== 1) setGpu(1);
	}, [dedicated, gpuSizes, gpuSlice, gpu]);

	// CREATE FREEZE (2026-12-22): a site whose list says `create.frozen: true` makes no old-style box for this person. The
	// old form, with every option it has, stays for every site that does not say so (absent = not frozen).
	const frozenSite = (s: string) => createForSite(s)?.frozen === true;
	const openSites = sites.filter((s) => !frozenSite(s));
	const oldFormOpen = openSites.length > 0;
	// Only the AMD lab left: the old form is then just its whole machine, so it says that and is not what opens first.
	const oldFormIsAmd = oldFormOpen && openSites.every((s) => s === AMD_SITE);
	// A whole GB10 / AMD 395 is offered on its own only when its site's old form is frozen (the old form offers it otherwise).
	const wholeKinds = ([["gb10", "office"], ["amd395", AMD_SITE]] as const).filter(([, s]) => sites.includes(s) && frozenSite(s));
	const createKind: CreateKind = createKindPicked && (createKindPicked !== "site" || oldFormOpen)
		&& (createKindPicked === "sbx" || createKindPicked === "site" || wholeKinds.some(([k]) => k === createKindPicked))
		? createKindPicked : openSites.some((s) => s !== AMD_SITE) ? "site" : "sbx";
	useEffect(() => {
		if (createKind === "site" && !openSites.includes(target)) setTarget(openSites[0] ?? target);
		else if (createKind === "gb10") setTarget("office");
		else if (createKind === "amd395") setTarget(AMD_SITE);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [createKind, openSites.join(","), target]);
	// Saved images start only at home and the office, and only where the old form still makes boxes.
	const imageSites = IMAGE_SITES.filter((s) => openSites.includes(s));
	const wholeRate = createKind === "gb10" || createKind === "amd395" ? LEGACY_GPU_RATES[createKind] : null;
	const wholeTtlMax = Math.min(ttlInfo?.gpu_max_hours ?? LEGACY_MAX_HOURS, LEGACY_MAX_HOURS);
	const wholeTtlOptions = [2, 8, 24, 48].filter((h) => h <= wholeTtlMax);

	const reloadIdent = useCallback(async () => {
		try { setIdent(await getUsername(target)); } catch { setIdent(null); }
	}, [target]);
	useEffect(() => {
		if (!createOpen) return;
		setClaim(null); setHomeChoice("");
		void reloadIdent();
	}, [createOpen, reloadIdent]);

	async function onStartClaim() {
		setClaimBusy(true);
		try {
			setClaim(await startClaim(target, claimName.trim().toLowerCase()));
		} catch (e: any) {
			toast.error(e?.response?.data?.detail ?? "could not start the claim");
		} finally { setClaimBusy(false); }
	}

	async function onVerifyClaim() {
		setClaimBusy(true);
		try {
			const r = await verifyClaim(target, claim?.name ?? claimName.trim().toLowerCase());
			toast.success(`you are now ${r.user} on ${target} (verified on ${r.verified_on})`);
			setClaim(null); setClaimName(""); setWantUser("");
			await reloadIdent();
		} catch (e: any) {
			toast.error(e?.response?.data?.detail ?? "claim not verified");
		} finally { setClaimBusy(false); }
	}

	async function onCreate() {
		setBusy(true);
		setSbxMade(null);
		try {
			// GB10 / AMD 395: sbx's native create through identity. None of the site-only options apply.
			const sbxBody = legacyRate ? createBodyFor({ site: target, product: pickedProduct, name, ttlHours: ttl }) : null;
			if (sbxBody) {
				const made = await createSbxSandbox(sbxBody);
				toast.success(`creating ${name} on ${target}`);
				setSbxMade({ name, command: sshCommandOf(made) });
				boxes.refresh();
				return;
			}
			// A chosen username is set FIRST, and only once: the create that follows then lands
			// in that name's namespace. A refusal here (taken, a host login) stops before any box.
			if (ident?.can_choose && wantUser.trim()) {
				await chooseUsername(target, wantUser.trim().toLowerCase());
				setWantUser("");
				await reloadIdent();
			}
			const chosen = image === CUSTOM_IMAGE ? customImage.trim() : image;
			// Omit the field entirely when empty: sandbox-control reads "absent" as
			// "use this site's default", and an empty string is not the same thing.
			const req = {
				name, gpu, ttl_hours: ttl,
				// A Docker box omits `image` so the server picks its Docker-enabled image (a plain image has no dockerd).
				image: docker ? undefined : chosen || undefined,
				...(docker ? { docker: true } : {}),
				// Only for a CPU sandbox, and only when the site published a menu: a GPU box keeps
				// the server's defaults, and an older server gets exactly the request it always did.
				...(gpu === 0 && cpuOptions.length ? { cpu, memory_gi: cpuMemoryGi } : {}),
				// Omitted when "any", same rule as `image`: the server reads absent as "no
				// preference", and "" would be a product name matching no node.
				// A site with ONE card model sends it too: sandbox-control gives an AMD card only to a box that NAMES it,
				// and the picker is not drawn for one model -- at the AMD lab "any" landed on a NVIDIA pool it lacks.
				gpu_product: gpu > 0 && dedicated ? (gpuProduct || (gpuProducts.length === 1 ? gpuProducts[0].product : "")) || undefined : undefined,
				gpu_slice: gpu > 0 && !dedicated && gpuSlice ? gpuSlice : undefined,
				data_sources: sources.length ? sources : undefined,
				// Omitted = the server's default (host home when you have one). "volume" opts out;
				// an alias picks which host's /home — they are different directories.
				// A Docker box always uses the sandbox home volume (the server refuses a host home for it).
				...(docker || homeChoice === "volume" ? { home: "volume" as const }
					: homeChoice ? { home: "host" as const, host: homeChoice } : {}),
				// Blank boxes are not zeros. Filtered here so an untouched second
				// field never becomes a request to publish port 0.
				ports: wantedPorts.length ? wantedPorts : undefined,
				// A GPU box waits in the site's line rather than being refused (the server ignores it elsewhere).
				...(gpu > 0 ? { wait_in_line: true } : {}),
			};
			stopWaiting.current = false;
			let created = await createSandbox(target, req);
			let w = sandboxWaiting(created);
			while (w && !stopWaiting.current) {
				setWaiting(w);
				await new Promise((ok) => setTimeout(ok, retryDelayMs(w!)));
				if (stopWaiting.current) break;
				created = await createSandbox(target, req);
				w = sandboxWaiting(created);
			}
			setWaiting(null);
			if (w) {
				// Stopped while waiting: leave the line now rather than in 90 s.
				if (w.key) { try { await me.cancelServiceItem(w.key); } catch { /* it leaves by itself */ } }
				toast(`stopped waiting for a GPU on ${target}`);
				return;
			}
			const made = created as Exclude<typeof created, SandboxWaiting>;
			toast.success(`creating ${name} on ${target}`);
			// NUS Docker box: whether it got the kept Docker cache, and if not why (in use by another box).
			if (made?.docker_note) toast(made.docker_note, { duration: 12000 });
			// Close only on SUCCESS. A failed create keeps the dialog open with the
			// values still in it -- the common failures here (name taken, pool full,
			// GPU refused) are ones you fix by changing one field, and dropping the
			// form would make the user retype everything to act on the message.
			setCreateOpen(false);
			boxes.refresh();
		} catch (e: any) {
			setWaiting(null);
			if (e instanceof SbxError) { toast.error(errorWords(e.status, e.body)); return; }
			toast.error(e?.response?.data?.detail ?? `could not create the sandbox on ${target}`);
		} finally { setBusy(false); }
	}
	async function onCreateWhole() {
		const body = wholeRate ? createBodyFor({ site: target, product: wholeRate.product, name, ttlHours: Math.min(ttl, wholeTtlMax) }) : null;
		if (!body) return;
		setBusy(true);
		setSbxMade(null);
		try {
			const made = await createSbxSandbox(body);
			toast.success(`creating ${name} on ${target}`);
			setSbxMade({ name, command: sshCommandOf(made) });
			boxes.refresh();
			void reloadMySbx();
		} catch (e: any) {
			if (e instanceof SbxError) { toast.error(errorWords(e.status, e.body)); return; }
			toast.error(`could not create the sandbox on ${target}`);
		} finally { setBusy(false); }
	}
	// Closing the dialog (or leaving the page) stops a waiting create.
	useEffect(() => { if (!createOpen) { stopWaiting.current = true; setSbxMade(null); } }, [createOpen]);
	useEffect(() => () => { stopWaiting.current = true; }, []);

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
		if (r.kind === "sbx") {
			// A sandbox-service box: whether its home outlives it depends on whether the home folder was mounted.
			if (!r.sbxId || !confirm(sbxDeleteWords(r.name, r.sbxLife ?? { gpu: false, pauses: null, homeKept: null }))) return;
			try {
				await deleteSbxSandbox(r.sbxId);
				toast.success(`deleted ${r.name}`);
				void reloadMySbx();
			} catch (e: any) {
				toast.error(e instanceof SbxError ? sbxErrorWords(e.status, e.body) : "could not delete: the sandbox service did not answer");
			}
			return;
		}
		if (!confirm(`Delete sandbox "${r.name}" on ${r.site}?\n\nYour /home is kept — only the container goes.`)) return;
		try {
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
			subtitle={`Your own Linux machine on the fleet, with or without a GPU. New ones run on the sandbox service; older boxes at the sites are listed until they end.${gpusFree && !frozenSite(target) ? ` ${gpusFree} GPUs free on ${target}.` : ""}${
				// State the ceiling wherever it is below the site total, because "4 free" and
				// "at most 1 per sandbox" are both true at home and only the pair is useful.
				gpuInfo && !frozenSite(target) && gpuInfo.max_per_sandbox < gpuInfo.total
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
						{keys?.length ? `SSH keys · ${keys.length}` : "SSH keys"}
					</button>
				</div>

				{createOpen && (
				<div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 sm:p-8"
					onClick={() => setCreateOpen(false)}>
				<div ref={createRef} role="dialog" aria-modal="true" aria-label="New sandbox" tabIndex={-1}
					className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-ink-200 bg-card p-5 shadow-xl outline-none"
					onClick={(e) => e.stopPropagation()}>
				<div className="mb-3 flex items-center justify-between">
					<h3 className="text-title font-medium text-ink-900">New sandbox</h3>
					<button onClick={() => setCreateOpen(false)}
						className="text-ink-600 hover:text-ink-700" aria-label="Close">✕</button>
				</div>
				{/* WHAT TO MAKE (2026-12-22): a sandbox on the sandbox service, or the old per-site box (every option it ever had)
				    while the site still makes them, or -- once its site is frozen -- a whole GB10 / AMD 395 rented through sbx. */}
				{/* What each site still makes comes with its first answer (a few seconds): opening on a guess swapped the whole
				    form under the person's hands. */}
				{boxes.loading ? (
					<div className="space-y-3 py-2" role="status" data-testid="create-loading">
						<p className="text-meta text-ink-700">Checking what you can start right now…</p>
						<div className="lumen-skeleton h-8 w-2/3 rounded-md" />
						<div className="lumen-skeleton h-24 w-full rounded-md" />
						<div className="lumen-skeleton h-24 w-full rounded-md" />
					</div>
				) : (<>
				<div className="mb-4">
					<Section title="What to make">
						<Segmented aria-label="what to make" value={createKind} onChange={(v) => setCreateKind(v)}
							options={[
								{ value: "sbx" as CreateKind, label: "Sandbox service", title: "A sandbox on the sandbox service, with or without a GPU, entered with ctl enter sbx/NAME" },
								...(oldFormOpen ? [oldFormIsAmd
									? { value: "site" as CreateKind, label: `Whole ${LEGACY_GPU_RATES.amd395.label}`, title: "The whole machine, rented by the hour" }
									: { value: "site" as CreateKind, label: "At a site", title: "A box at a site that still makes them, with Docker, images, ports, data and GPU options" }] : []),
								...wholeKinds.map(([k]) => ({ value: k as CreateKind, label: `Whole ${LEGACY_GPU_RATES[k].label}`, title: "The whole machine, rented by the hour" })),
							]} />
					</Section>
				</div>
				{createKind === "sbx" ? (
					<SbxCreateForm onCreated={() => void reloadMySbx()} />
				) : createKind !== "site" ? (
					<div className="space-y-4" data-testid="whole-machine-create">
						<Section title="The machine">
							<p className="max-w-xl text-xs text-ink-700" data-testid="legacy-options-note">{LEGACY_OPTIONS_NOTE}</p>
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
								{wholeRate ? legacyPriceWords(wholeRate, Math.min(ttl, wholeTtlMax)) : ""}
							</p>
							<div className="flex items-end gap-3">
								<label className="text-xs text-ink-600">
									Expires after
									<select value={Math.min(ttl, wholeTtlMax)} onChange={(e) => setTtl(Number(e.target.value))}
										className="mt-1 block rounded-md border border-ink-300 px-2 py-1 text-sm">
										{wholeTtlOptions.map((h) => <option key={h} value={h}>{h}h</option>)}
									</select>
								</label>
								<Button onClick={() => void onCreateWhole()} disabled={busy || !name || !wholeRate}>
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
								</div>
							)}
						</div>
					</div>
				) : (<>
				{/* THE FORM IN FOUR STEPS (2026-11-29, "improve the selection panel"): where, what it runs on, what it
				    runs, how you reach it -- then one line saying what you are about to rent, beside the button. Every
				    control and its state is unchanged; only the grouping is. */}
				<div className="space-y-4">
					{openSites.length > 1 && (
						<Section title="Site">
							<Segmented aria-label="site" value={target} onChange={(v) => setTarget(v)}
								options={openSites.map((x) => ({ value: x, label: x }))} />
						</Section>
					)}

					{target === "office" && (
						<p className="rounded-md border border-lagoon-200 bg-lagoon-50 px-3 py-2 text-caption text-ink-800" data-testid="office-gpu-moved">
							{OFFICE_GPU_MOVED_NOTE}{" "}
							<a className="text-plum-700 underline" href="/studio/research-fleet/api">How to create one</a>
						</p>
					)}

					<Section title="Runs on">
						<Segmented aria-label="runs on" value={runMode} onChange={setRunMode}
							options={[
								...(GPU_ONLY_SANDBOX_SITES.includes(target) ? [] : [{ value: "cpu" as const, label: "CPU" }]),
								...(gpuCeiling > 0 ? [{ value: "whole" as const, label: "Whole GPU", title: "Dedicated card(s), yours alone" }] : []),
								...(gpuSizes.length && target !== AMD_SITE ? [{ value: "shared" as const, label: "Shared GPU", title: "A piece of a card" }] : []),
							]} />
						{runMode === "cpu" && (
							<div className="mt-3 space-y-3">
								{cpuOptions.length > 0 && (
									<Choices aria-label="CPU size">
										{cpuOptions.map((n) => (
											<Choice key={n} selected={cpu === n} onClick={() => setCpu(n)}
												title={`${n} ${n === 1 ? "core" : "cores"}`} detail={`${memFor(n)} GiB memory`} />
										))}
									</Choices>
								)}
								{dockerAvailable && (
									<label className="flex items-start gap-2 text-xs text-ink-600">
										<input type="checkbox" checked={docker} className="mt-0.5"
											onChange={(e) => setDocker(e.target.checked)} />
										<span>
											<span className="font-medium text-ink-800">Docker inside</span>
											<span className="block">
												Run docker, build and compose in this box. CPU only, up to {dockerInfo?.max_disk_gi ?? 50} GiB for
												images and containers, uses the sandbox home.
												{dockerInfo?.gpu && " For GPUs in your containers, choose Whole GPU and tick Docker inside."}
											</span>
											{docker && dockerInfo?.cache && createHint(dockerCache) && (
												<span className="mt-0.5 block text-ink-700" data-testid="docker-cache-hint">{createHint(dockerCache)}</span>
											)}
										</span>
									</label>
								)}
							</div>
						)}
						{runMode === "whole" && (
							<div className="mt-3 space-y-3" data-testid="gpu-whole">
								{gpuProducts.length > 1 && !docker && (
									<Choices aria-label="GPU model">
										<Choice selected={!gpuProduct} onClick={() => setGpuProduct("")}
											title="Any card" detail="whichever is free" />
										{gpuProducts.map((p) => (
											<Choice key={p.product} selected={gpuProduct === p.product} onClick={() => setGpuProduct(p.product)}
												title={shortGpu(p.product)}
												detail={`${p.memory_gb ? `${p.memory_gb} GB · ` : ""}up to ${p.max_per_sandbox} per box${p.reserved ? " · admin" : ""}`} />
										))}
									</Choices>
								)}
								{legacyRate && (
									<p className="max-w-xl text-xs text-ink-700" data-testid="legacy-options-note">{LEGACY_OPTIONS_NOTE}</p>
								)}
								{!docker && !legacyRate && <div className="flex flex-wrap items-center gap-3">
									<span className="text-xs text-ink-600">Cards</span>
									<Segmented size="sm" aria-label="cards" value={String(Math.max(1, gpu))}
										onChange={(v) => setGpu(Number(v))}
										options={gpuOptions.filter((n) => n > 0).map((n) => ({ value: String(n), label: String(n) }))} />
									{gpuLabel && <span className="text-xs text-ink-600">{gpuLabel}</span>}
									{gpuBoxSize && <span className="text-xs text-ink-600">with {gpuBoxSize}</span>}
								</div>}
								{target === AMD_SITE && (
									<p className="max-w-xl text-xs text-ink-600" data-testid="amd-whole-note">
										You rent the whole machine: its Radeon 8060S with a 96 GB GPU pool, about 20 GiB of CPU memory, 30 cores and a 50 GiB home
										that stays when you delete the box. The GPU and CPU share the machine's memory. Only port 443 leaves the lab (no Docker
										Hub, no huggingface.co; Hugging Face goes through a mirror). A FlowMesh job running on that machine is stopped when your
										box starts; the job can be run again elsewhere. The price is shown below the form.
									</p>
								)}
								{/* GPU DOCKER BOX (2026-11-29): a whole card cut into MIG slices, one per inner container. Only where
								    the site offers it (NUS H100s); one card, so the model and count choices step aside. */}
								{dockerInfo?.gpu && (
									<label className="flex max-w-xl items-start gap-2 text-xs text-ink-600" data-testid="gpu-docker">
										<input type="checkbox" checked={docker} className="mt-0.5"
											onChange={(e) => { setDocker(e.target.checked); if (e.target.checked) { setGpu(1); setGpuProduct(dockerCards[0]?.product ?? ""); } }} />
										<span>
											<span className="font-medium text-ink-800">Docker inside, card cut into slices</span>
											<span className="block">{gpuDockerLine(dockerCard?.slices ?? dockerInfo.gpu_slices)}</span>
											{docker && dockerInfo?.cache && createHint(dockerCache) && (
												<span className="mt-0.5 block text-ink-700">{createHint(dockerCache)}</span>
											)}
										</span>
									</label>
								)}
								{docker && dockerCards.length > 1 && (
									<Choices aria-label="Docker GPU card">
										{dockerCards.map((c) => (
											<Choice key={c.product ?? c.node ?? ""} selected={gpuProduct === (c.product ?? "")}
												onClick={() => setGpuProduct(c.product ?? "")} title={shortGpu(c.product ?? "GPU")}
												detail={dockerSlices(c.slices).text} />
										))}
									</Choices>
								)}
								{!docker && !legacyRate && <p className="text-xs text-ink-700" data-testid="gpu-dedicated">{dedicatedRule(evictPolicy)}</p>}
							</div>
						)}
						{runMode === "shared" && (
							<div className="mt-3 space-y-2" data-testid="gpu-shared">
								<Choices aria-label="shared size">
									{gpuSizes.map((z) => (
										<Choice key={z.slice} selected={gpuSlice === z.slice} disabled={!z.free}
											onClick={() => setGpuSlice(z.slice)} title={sliceLabel(z)}
											detail={`${z.free} of ${z.total} free · ${z.kind === "share" ? "own memory, shared compute" : "own memory and compute (MIG)"}`} />
									))}
								</Choices>
								<p className="text-xs text-ink-700">{sharedRule()}</p>
							</div>
						)}
					</Section>

					{!legacyRate && <Section title="Software">
						<div className="flex flex-wrap items-end gap-3">
					<label className="text-xs text-ink-600">
						Image
						<select value={image} onChange={(e) => setImage(e.target.value)}
							className="mt-1 block max-w-[17rem] rounded-md border border-ink-300 px-2 py-1 text-sm">
							{/* Name the default rather than showing a blank: "site default" alone
							    tells the user nothing about what they are about to boot. */}
							<option value="">
								{siteDefaultImage ? `site default — ${siteDefaultImage}` : "site default"}
							</option>
							{imageChoices.map((c) => (
								<option key={c.ref} value={c.ref} title={c.note ?? c.ref}>
									{c.label ?? c.ref}
								</option>
							))}
							<option value={CUSTOM_IMAGE}>custom…</option>
						</select>
					</label>
					{image === CUSTOM_IMAGE && (
						<label className="text-xs text-ink-600">
							Image ref
							<input value={customImage} onChange={(e) => setCustomImage(e.target.value)}
								placeholder="harbor.lum.id/sandbox/name:tag"
								className="mt-1 block w-72 rounded-md border border-ink-300 px-2 py-1 text-sm font-mono" />
							{/* THE TWO THINGS THAT MAKE A CUSTOM REF FAIL, said before it does.
							    Both surface as ImagePullBackOff minutes later, where neither
							    cause is visible: a private Harbor project cannot be pulled at
							    all (sandbox pods carry no pull secret and node trust pulls
							    anonymously), and a wrong-arch image is a valid manifest that
							    fails at exec. */}
							<span className="mt-1 block max-w-xs font-normal leading-snug text-ink-600">
								Ours is <code className="rounded bg-ink-50 px-1">harbor.lum.id/&lt;project&gt;/&lt;name&gt;:&lt;tag&gt;</code>{" "}
								— the same ref at every site. The project must be{" "}
								<strong>public</strong> to be pullable here, and the image{" "}
								<strong>linux/amd64</strong>.{" "}
								<a href="/studio/docs/flowmesh-ssh"
									className="text-plum-600 hover:underline">How to build and push →</a>
							</span>
						</label>
					)}
					{siteSources.length > 0 && (
						<details className="text-xs text-ink-600">
							<summary className="cursor-pointer select-none rounded-md border border-ink-300 bg-card px-2 py-1.5 marker:content-['']">
								Data
								<span className="ml-1 text-ink-600">
									{sources.length === 0
										? "— none attached"
										: `— ${siteSources.filter((d) => sources.includes(d.id))
												.map((d) => d.label ?? d.id).join(", ")}`}
								</span>
								<span className="ml-1 text-ink-600">▾</span>
							</summary>
							<div className="mt-1 space-y-1 rounded-md border border-ink-200 bg-card p-2">
								<p className="text-micro text-ink-600">
									Attaches a live store — nothing is copied or mounted. Pick any number.
								</p>
								{siteSources.map((d) => (
									<label key={d.id}
										className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 hover:bg-ink-50">
										<input type="checkbox" className="mt-0.5" checked={sources.includes(d.id)}
											onChange={(e) => setSources((v) =>
												e.target.checked ? [...v, d.id] : v.filter((x) => x !== d.id))} />
										<span className="min-w-0">
											<span className="font-medium text-ink-700">{d.label ?? d.id}</span>
											{d.note && <span className="text-ink-600"> {d.note}</span>}
											{d.auth && (
												<span className="block text-micro text-ink-600">{d.auth}</span>
											)}
										</span>
									</label>
								))}
							</div>
						</details>
					)}
						</div>
						{siteDatasets.length > 0 && (
							<p className="mt-2 text-xs text-ink-600">
								Mounted read-only at <code className="rounded bg-ink-50 px-1">/datasets</code>:{" "}
								{siteDatasets.map((d, i) => (
									<span key={d.name} title={`${d.note ?? d.name} — ${d.files ?? 0} file(s), ${fmtBytes(d.bytes)}`}>
										{i ? ", " : ""}{d.name} <span className="text-ink-500">({fmtBytes(d.bytes)})</span>
									</span>
								))}
							</p>
						)}
					</Section>}

					<Section title="Access">
						<div className="flex flex-wrap items-end gap-3">
							<label className="text-xs text-ink-600">
								Name
								<input value={name} onChange={(e) => setName(e.target.value)}
									className="mt-1 block w-32 rounded-md border border-ink-300 px-2 py-1 text-sm" />
							</label>
							{/* USERNAME. Offered only before the first box at a site that allows choosing, and
							    fixed once set — the server refuses a second choice, so the field disappears
							    rather than inviting one. Blank keeps the name the site derived. */}
							{!legacyRate && ident?.can_choose && (
								<label className="text-xs text-ink-600">
									Username <span className="text-ink-600">(once)</span>
									<input value={wantUser} onChange={(e) => setWantUser(e.target.value)}
										placeholder={ident.user}
										className="mt-1 block w-36 rounded-md border border-ink-300 px-2 py-1 text-sm font-mono" />
								</label>
							)}
							{!legacyRate && ident && !ident.can_choose && (
								<span className="self-center text-xs text-ink-600">
									you are <code className="rounded bg-ink-50 px-1">{ident.user}</code> on {target}
								</span>
							)}
							{/* WHICH /home. Only for a host login linked to this account: those homes are
							    real directories on s0/h0, different per host, and the box runs on that host
							    as the login's own uid. */}
							{!legacyRate && ident && ident.host_homes.length > 0 && (
								<label className="text-xs text-ink-600">
									Home
									<select value={homeChoice} onChange={(e) => setHomeChoice(e.target.value)}
										className="mt-1 block rounded-md border border-ink-300 px-2 py-1 text-sm">
										<option value="">your /home on {ident.host_homes[0]}</option>
										{ident.host_homes.slice(1).map((h) => (
											<option key={h} value={h}>your /home on {h}</option>
										))}
										<option value="volume">sandbox volume</option>
									</select>
								</label>
							)}
						</div>
						{!legacyRate && <div className="mt-3">
					{!pool.enabled && (
						<p className="text-xs text-ink-600">
							<span className="font-medium text-ink-700">Public ports</span> — not available at this site. Use the
							home or office site to publish a web app, notebook or database.
						</p>
					)}
					{pool.enabled && (
						<fieldset className="text-xs text-ink-600">
							<legend className="mb-1">
								Public ports{" "}
								<span className={pool.free === 0 ? "text-ember-600" : "text-ink-600"}>
									— {pool.free ?? 0} of {pool.pool_size ?? 0} free at this site
								</span>
							</legend>
							<div className="flex flex-wrap items-center gap-2">
								{Array.from({ length: pool.max_per_sandbox ?? 2 }).map((_, i) => (
									<input key={i} value={ports[i] ?? ""} inputMode="numeric"
										onChange={(e) => setPorts((v) => {
											const n = [...v]; n[i] = e.target.value.replace(/[^0-9]/g, ""); return n;
										})}
										placeholder={i === 0 ? "8888" : "8000"}
										disabled={(pool.free ?? 0) === 0}
										className="w-24 rounded-md border border-ink-300 px-2 py-1 text-sm font-mono disabled:bg-ink-50" />
								))}
								<span className="text-ink-600">
									{(pool.free ?? 0) === 0
										? "pool full — delete a sandbox holding ports to free one"
										: `reachable as ${pool.host ?? "lum.id"}:<assigned> and https://<assigned>.sbx.lum.id`}
								</span>
							</div>
							{portsProblem(ports) && (
								<p className="mt-1 text-caption text-brick-700" role="alert" data-testid="create-ports-problem">{portsProblem(ports)}</p>
							)}
							<details className="mt-1 max-w-xl text-ink-600">
								<summary className="cursor-pointer select-none text-plum-700">How ports work</summary>
								<p className="mt-1"><strong>SSH needs no port</strong> — it already works through the gateway below. Type the port a web
								app, notebook or database listens on inside the sandbox (Jupyter 8888, a web app 8000…). Each gets
								a public address on {pool.host ?? "lum.id"} that anyone on the internet can reach — put a password
								or token on the service. You can add, remove or label ports later from the list below.
								</p>
								<p className="mt-1" data-testid="https-howto"><strong>HTTPS:</strong> every port is also served at{" "}
								<code className="rounded bg-ink-50 px-1">https://&lt;port&gt;.sbx.lum.id</code> with a real certificate — use it
								for web apps and notebooks (WebSockets work; uploads up to 1 GB). Your service keeps speaking plain HTTP
								inside the box; lum.id ends the TLS. Your lum.id login is never forwarded to it. Not HTTP (a database,
								your own sshd)? Use <code className="rounded bg-ink-50 px-1">lum.id:&lt;port&gt;</code>.
								</p>
							</details>
						</fieldset>
					)}
						</div>}
					</Section>

					<div className="flex flex-wrap items-end justify-between gap-3 border-t border-ink-200 pt-3">
						<p className="min-w-0 max-w-md text-meta text-ink-800" data-testid="create-summary">
							{legacyRate ? legacyPriceWords(legacyRate, ttl) : rentalSummary({
								site: target, mode: runMode, cores: cpu, memGi: cpuOptions.length ? memFor(cpu) : null, gpus: gpu,
								card: docker && runMode === "whole" ? dockerCard?.product ?? null
									: gpuProduct || (gpuProducts.length === 1 ? gpuProducts[0].product : gpuInfo?.model ?? null),
								size: (() => { const z = gpuSizes.find((x) => x.slice === gpuSlice); return z ? sliceLabel(z) : null; })(),
								ttlHours: ttl, docker, policy: evictPolicy, slices: dockerSlices(dockerCard?.slices ?? dockerInfo?.gpu_slices).n || undefined,
							})}
						</p>
						<div className="flex items-end gap-3">
					<label className="text-xs text-ink-600">
						Expires after
						<select value={ttl} onChange={(e) => setTtl(Number(e.target.value))}
							className="mt-1 block rounded-md border border-ink-300 px-2 py-1 text-sm">
							{/* The site's ceiling for this kind of box (ttlOptions): 48h for CPU, 24h for
							    GPU since 2026-11-27; sandbox-control enforces the same numbers. */}
							{ttlOptions.map((h) => <option key={h} value={h}>{h}h</option>)}
						</select>
					</label>
							<Button onClick={onCreate} disabled={busy || !name || (!legacyRate && !!portsProblem(ports))}>
								{waiting ? "waiting for a GPU…" : busy ? "creating…" : "Create sandbox"}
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
						{waiting && (
							<div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-lagoon-200 bg-lagoon-50 px-3 py-2 text-xs text-lagoon-800"
								role="status" data-testid="gpu-line-waiting">
								<span className="min-w-0 flex-1">{sandboxWaitingWords(waiting, target)}</span>
								<Button size="sm" variant="secondary" onClick={() => { stopWaiting.current = true; }}>Stop waiting</Button>
							</div>
						)}
					</div>
					{/* WHERE YOUR FILES GO (operator 2026-11-30: "30 days scratch cleanup. make it clear on the sandbox page"). */}
					<div className="mt-3 rounded-md border border-ink-200 bg-ink-50/60 px-3 py-2 text-xs text-ink-700" data-testid="files-note">
						<span className="font-medium text-ink-800">Where your files go. </span>
						<code className="rounded bg-card px-1">/home/&lt;you&gt;</code> is kept when the box ends.{" "}
						<code className="rounded bg-card px-1">/scratch</code> is the machine's fast local disk
						({target === "nus" ? "200" : "50"} GiB per person): it stays on that machine after the box ends, but{" "}
						<strong>a /scratch folder with no box of yours on that machine for 30 days is deleted</strong> — copy what you
						want to keep to your home or your own store folder.
						{(storesForSite(target)?.writable_own?.length ?? 0) > 0 && <>{" "}Your own folders{" "}
							{storesForSite(target)!.writable_own!.map((x, i) => (
								<Fragment key={x}>{i > 0 && ", "}<code className="rounded bg-card px-1">{x}/&lt;you&gt;</code></Fragment>
							))}{" "}are kept and are not cleaned up.</>}
					</div>
				</div>
				{/* CLAIM AN EXISTING HOST LOGIN — the alternative to choosing a name, for someone who
				    already has an account on this site's hosts. Proof, not a form: the code has to
				    appear in that login's own home, which only its owner (or root) can arrange. */}
				{ident?.can_claim && (
					<details className="mt-3 text-xs text-ink-600">
						<summary className="cursor-pointer select-none text-plum-600">
							Already have a login on {ident.hosts.join(" / ")}? Use it instead
						</summary>
						<div className="mt-2 space-y-2 rounded-md border border-ink-200 bg-ink-50 p-3">
							<div className="flex flex-wrap items-end gap-2">
								<label>
									Login
									<input value={claimName} onChange={(e) => setClaimName(e.target.value)}
										className="mt-1 block w-36 rounded-md border border-ink-300 px-2 py-1 text-sm font-mono" />
								</label>
								<button onClick={() => void onStartClaim()} disabled={claimBusy || !claimName.trim()}
									className="rounded-md border border-ink-300 bg-card px-3 py-1.5 text-sm hover:bg-ink-100 disabled:opacity-50">
									Get code
								</button>
							</div>
							{claim && (
								<div className="space-y-2">
									<div>
										Log in to {claim.hosts.join(" or ")} as <code>{claim.name}</code> and run:
									</div>
									<pre className="overflow-x-auto rounded bg-card p-2 font-mono text-micro text-ink-800">{claim.command}</pre>
									<button onClick={() => void onVerifyClaim()} disabled={claimBusy}
										className="rounded-md border border-plum-300 bg-plum-50 px-3 py-1.5 text-sm font-medium text-plum-700 hover:bg-plum-100 disabled:opacity-50">
										{claimBusy ? "checking…" : "Verify"}
									</button>
									<div className="text-ink-600">
										Then your sandboxes here use your real /home on that host, and run as {claim.name}.
										Delete <code>~/.lumid-claim</code> afterwards.
									</div>
								</div>
							)}
						</div>
					</details>
				)}
				</>)}
				</>)}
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
											<button className="rounded-md border border-ink-200 px-2 py-0.5 text-ink-700 hover:bg-ink-50 disabled:opacity-50"
												disabled={!imageSites.length} data-testid="image-new-box"
												title={imageSites.length ? undefined : "New boxes at home and the office are made on the sandbox service now, which does not start saved images yet."}
												onClick={() => {
													if (!imageSites.length) return;
													setTarget(imageSites.includes(target) ? target : imageSites[0]); setCreateKind("site");
													setImage(CUSTOM_IMAGE); setCustomImage(im.ref); setImagesOpen(false); setCreateOpen(true);
												}}>
												New box from it
											</button>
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
							{live.length === 0 ? (
								<button onClick={() => { setPortsOpen(false); setCreateOpen(true); }}
									className="mt-2 rounded-md border border-plum-300 bg-plum-50 px-3 py-1.5 text-sm font-medium text-plum-700 hover:bg-plum-100">
									New sandbox with a port
								</button>
							) : (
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

			{sbxListError && (
				<p className="mb-2 rounded-md border border-ember-200 bg-ember-50 px-3 py-2 text-caption text-ember-700" role="status" data-testid="sbx-list-error">
					{sbxListError}
				</p>
			)}
			{/* No sandboxes: say what one is and how to get one, instead of a bare
			    table header cut off at 390 px (2026-11-28 sweep). Not while a list could not be read: that is not "none". */}
			{!rows.length && !boxes.loading && !sbxListError ? (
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
			) : !rows.length ? null : (
			<>
			<div className="mb-2 flex flex-wrap items-center gap-2" data-testid="sandbox-list-filters">
				<input type="search" aria-label="Search sandboxes" value={listQuery.q} onChange={(e) => setListQuery({ ...listQuery, q: e.target.value })}
					placeholder="Search name, machine, card, owner, connect"
					className="w-full rounded-md border border-ink-300 bg-card px-2 py-1 text-sm sm:w-72" />
				<select aria-label="Type" value={listQuery.type} onChange={(e) => setListQuery({ ...listQuery, type: e.target.value as ListQuery["type"] })}
					className="rounded-md border border-ink-200 bg-card px-2 py-1 text-sm">
					<option value="">Type: any</option>
					<option value="CPU">CPU</option>
					<option value="GPU">GPU</option>
				</select>
				<select aria-label="State" value={listQuery.state} onChange={(e) => setListQuery({ ...listQuery, state: e.target.value })}
					className="rounded-md border border-ink-200 bg-card px-2 py-1 text-sm">
					<option value="">State: any</option>
					{choices(rows.map((r) => r.state.toLowerCase()), listQuery.state).map((v) => <option key={v} value={v}>{v}</option>)}
				</select>
				<select aria-label="Site" value={listQuery.site} onChange={(e) => setListQuery({ ...listQuery, site: e.target.value })}
					className="rounded-md border border-ink-200 bg-card px-2 py-1 text-sm">
					<option value="">Site: any</option>
					{choices(rows.map((r) => r.site), listQuery.site).map((v) => <option key={v} value={v}>{v}</option>)}
				</select>
				{(listQuery.q || listQuery.type || listQuery.state || listQuery.site) && (
					<>
						<span className="text-xs tabular-nums text-ink-600">{shown.length} of {rows.length}</span>
						<button type="button" className="text-xs text-plum-700 hover:underline"
							onClick={() => setListQuery({ ...NO_QUERY, sort: listQuery.sort, dir: listQuery.dir })}>Clear</button>
					</>
				)}
			</div>
			<div className="overflow-x-auto rounded-lg border border-ink-200 bg-card">
				<table className="w-full table-fixed text-sm max-lg:block">
					<colgroup><col className="w-[23%]" /><col className="w-[13%]" /><col className="w-[16%]" /><col className="w-[24%]" /><col className="w-[12%]" /><col className="w-[12%]" /></colgroup>
					<thead className="bg-ink-50 text-left text-xs uppercase text-ink-600 max-lg:hidden">
						<tr>
							{sortHead(["site", "Site"], ["name", "Shell"])}
							{sortHead(["type", "Type"])}
							{sortHead(["state", "State"])}
							{sortHead(["connect", "Connect"])}
							{sortHead(["expires", "Expires in"], ["owner", "Owner"])}
							<th className="px-2 py-2"></th>
						</tr>
					</thead>
					<tbody className="divide-y divide-ink-100 max-lg:block">
						{!shown.length && (
							<tr className="max-lg:block"><td colSpan={6} className="px-3 py-2 text-ink-600 max-lg:block">No sandboxes match.</td></tr>
						)}
						{shown.map((r) => (
							<Fragment key={r.key}>
							<tr className={`hover:bg-ink-50 max-lg:grid max-lg:grid-cols-2 ${isLive(r) ? "" : "opacity-60"}`}>
								<td className="min-w-0 break-words px-2 py-2 max-lg:col-span-2 max-lg:block">
									<SiteBadge site={r.site} />
									<div className="font-medium text-ink-900">{r.name}</div>
									<div className="break-words font-mono text-xs text-ink-600">
										{r.kind === "sandbox" ? r.sandbox?.pod : r.kind === "sbx" ? r.detail : "flowmesh ssh task"}
										{r.sandbox?.gpu_slice
											? ` · ${r.sandbox.gpu_slice_label ?? `GPU slice ${r.sandbox.gpu_slice}`}`
											: r.gpu ? ` · ${r.gpu} dedicated GPU${r.gpu > 1 ? "s" : ""}` : ""}
										{r.node ? ` · ${machineName(r.node)}` : ""}
									</div>
									{/* Only where the site's list says so (create.frozen): until then an old box is just a box. */}
									{r.kind === "sandbox" && !isSbxBox(r.name) && createForSite(r.site)?.frozen === true && (
										<div className="text-micro text-ember-700" data-testid="old-box-note">Old SSH box: {r.site} makes no new ones; it runs until it expires. New boxes come from the sandbox service.</div>
									)}
								</td>
								<td className="min-w-0 break-words px-2 py-2 text-ink-800 max-lg:block" data-testid="sandbox-type">
									{hardware.get(r.key)?.type ?? "—"}
									{hardware.get(r.key)?.gpuText && <div className="text-xs text-ink-600">{hardware.get(r.key)!.gpuText}</div>}
								</td>
								<td className="min-w-0 break-words px-2 py-2 max-lg:block">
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
								<td className="min-w-0 break-words px-2 py-2 font-mono text-xs text-ink-700 max-lg:col-span-2 max-lg:block">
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
								<td className="min-w-0 break-words px-2 py-2 text-xs text-ink-600 max-lg:block" data-testid={r.kind === "sbx" ? "sbx-due" : undefined}>
									{/* A sandbox-service box has no expiry: its time is an IDLE limit, and it pauses or is deleted then. */}
									{r.kind === "sbx" && r.sbxLife ? sbxDueWords(r.sbxLife, r.expiresAt) : expiresIn(r.expiresAt)}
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
									<div className="truncate" title={r.owner ?? "you"} data-testid="sandbox-owner">{r.owner ?? "you"}</div>
								</td>
								<td className="min-w-0 px-2 py-2 text-right max-lg:block">
									{r.kind === "sbx" ? (
										/* A sandbox-service box: Delete kills it through sbx. There is no Extend (its time is an idle limit) and
										   no Why? (that is sandbox-control's). */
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
								<tr data-testid="why-panel" className="max-lg:block">
									<td colSpan={6} className="break-words bg-ink-50/60 px-4 py-3 text-xs text-ink-800 max-lg:block">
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
			</>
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
				<GpusTab admin={isAdmin} mine refreshButton={false} />
			</section>

		</TabShell>
	);
}
