// sbx-usage -- "Who has what" and the old SSH boxes, counted the way the sandbox-server grid counts (operator 2026-12-22:
// "the ui need to align in usage"). Before, Who has what listed sandbox-control boxes while the grid counted sbx
// sandboxes, so a page could show many CPU boxes beside "none running".
//
// One rule everywhere: sbx usage = the roster's live sandboxes (lib/sbx-roster-view sbxRunning) + the whole GB10 / AMD 395
// boxes sbx rents through an old site (sandbox-control rows named "sbx-" + 16 base36, the legacy-site adapter's names).
// Every other sandbox-control box is an OLD SSH box: listed apart, counted apart, never as sbx usage.
// Pure and tested (sbx-usage.test.ts); gpus-tab.tsx and the Sandboxes page only place it.
import type { SbxHeld, SbxNode } from "../api/sbxRoster";
import { rentalRows, shortCard, type AdminBoxLike, type GpuMap, type GpuMapNode, type RentalRow } from "./gpu-rental";
import { countOf, machineName } from "./fleet-view";
import { isSbxBox, type SbxSandbox } from "./legacy-gpu";
import { cardModel, rosterHosts, runningWords, sbxRunning, siteLegend, sliceCounts, stateWord, type SbxRunning } from "./sbx-roster-view";
import { sbxStateWord } from "./sbx-create";

/** The names lumid-broker's legacy-site adapter gives the boxes it makes (one rule: legacy-gpu isSbxBox). */
export const isSbxBoxName = (name: string | null | undefined): boolean => isSbxBox(name ?? "");

/** Phases that hold no machine: a box on its way out, or one still waiting in the site's line, is not "running". */
const GONE = new Set(["Terminating", "Succeeded", "Failed", "Queued"]);
export const holdsSomething = (phase: string | null | undefined): boolean => !GONE.has(phase ?? "");

/** sandbox-control's rows, split: sbx's GB10 / AMD 395 boxes vs the old SSH boxes. */
export function splitRentals(rows: RentalRow[]): { sbx: RentalRow[]; old: RentalRow[] } {
	const sbx: RentalRow[] = [], old: RentalRow[] = [];
	for (const r of rows) (isSbxBoxName(r.sandbox) ? sbx : old).push(r);
	return { sbx, old };
}

/** sbx's boxes at old sites that hold a machine now, per site: the `legacy` half of sbxRunning. */
export function legacyBySite(sbxRows: RentalRow[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const r of sbxRows) if (holdsSomething(r.phase)) out[r.site] = (out[r.site] ?? 0) + 1;
	return out;
}

/** What an old site's whole machine is called (the sbx product a renter picked). */
export function wholeMachineWord(site: string): string {
	return site === "amd" ? "Whole AMD 395" : "Whole GB10";
}

export interface UsageRow {
	key: string;
	site: string;
	/** The server (roster host) or machine (old site). */
	machine: string | null;
	/** Who holds it: a username (an old site's box) or, on a roster server, the lum.id user id or a service's words
	 *  (heldBy); the page turns an id into the person (worker-jobs whoIs). null = a broker that names no one. */
	who: string | null;
	email: string | null;
	/** The service it runs through or what it is for, under the name. */
	via?: string | null;
	/** The sandbox name, or "3 sandboxes" for a roster server. */
	sandbox: string;
	kind: "CPU" | "GPU" | "Whole GB10" | "Whole AMD 395";
	what: string;
	state: string;
	/** GPU use over the last hour in words (an old-site box), else "—". */
	use: string;
	useWarn: boolean;
	/** Epoch ms; null when nobody said. */
	due: number | null;
	/** How many sbx sandboxes this row stands for (the header adds these up). */
	count: number;
	source: "roster" | "legacy";
}

const SERVICE_WORDS: Record<string, string> = { sessions: "tutorial sessions", chatbox: "chat", mlsys: "Serving Lab", scheduler: "scheduled runs" };
/** Who holds a roster sandbox: the person a service runs it for, else the account's own user id (dashed, as lum.id lists it),
 *  else the service. `via` = the service it runs through, when a person is named. */
export function heldBy(b: Pick<SbxHeld, "accountId" | "lumidSub" | "app">): { who: string; via: string | null } {
	const a = b.accountId.replace(/^acct_/, "");
	if (/^[0-9a-f]{32}$/.test(a)) return { who: a.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"), via: null };
	const svc = a.startsWith("lumid_") ? `Lumid ${SERVICE_WORDS[a.slice(6)] ?? a.slice(6).replace(/_/g, " ")}` : a.replace(/_/g, " ");
	return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(b.lumidSub) ? { who: b.lumidSub, via: svc } : { who: svc, via: b.app || null };
}
/** What a create asked of the GPU: whole cards, or a slice's memory. */
const heldGpu = (g: Record<string, unknown>, card: string): string => {
	const mib = Number(g.mem_mib) || 0, n = Number(g.count) || 0;
	return mib ? `${Math.round(mib / 1024)} GB of ${card}` : `${n || 1} × ${card}`;
};
/** "Running", "Paused", "Pending": one roster sandbox's own state. */
const heldState = (s: string) => (s ? sbxStateWord(s) : "Running");

/** "Who has what": one row per live sandbox on a roster server, with who holds it (operator, 2026-12-23: "must show who";
 *  one row per server from a broker that only counts), then one row
 *  per GB10 / AMD 395 box sbx rents through an old site (owner known: the site records who it runs it for). */
export function whoHasWhatRows(nodes: SbxNode[] | null, sbxRows: RentalRow[], models?: Map<string, string>): UsageRow[] {
	const out: UsageRow[] = [];
	for (const n of nodes ?? []) {
		if (n.liveSandboxes <= 0) continue;
		const host = n.host || n.hostname;
		const gb = (mib: number) => Math.round(mib / 1024);
		let what = `${n.vcpuUsed} vCPU · ${gb(n.memMibUsed)} GB in use`;
		if (n.gpu) {
			const { total, free } = sliceCounts(n);
			what = `${cardModel(n, models?.get(host.toLowerCase()) ?? "")} · ${Math.max(total - free, 0)} of ${countOf(total, "slice")} in use · ${what}`;
		}
		if (n.sandboxes) {
			for (const b of n.sandboxes) {
				const by = heldBy(b);
				out.push({
					key: `roster/${b.id}`, site: n.site, machine: host, who: by.who, email: null, via: by.via, sandbox: b.name || b.id, kind: b.gpu ? "GPU" : "CPU",
					what: `${b.gpu ? `${heldGpu(b.gpu, cardModel(n, models?.get(host.toLowerCase()) ?? ""))} · ` : ""}${b.vcpu} vCPU · ${gb(b.memMib)} GB`,
					state: `${heldState(b.state)}${n.state === "active" ? "" : ` · server ${stateWord(n.state).word}`}`, use: "—", useWarn: false, due: b.endAt, count: 1, source: "roster",
				});
			}
			continue;
		}
		out.push({
			key: `roster/${n.supplier || n.site}/${host}`, site: n.site, machine: host, who: null, email: null,
			sandbox: countOf(n.liveSandboxes, "sandbox", "sandboxes"), kind: n.gpu ? "GPU" : "CPU", what,
			state: n.state === "active" ? "Running" : `Running · server ${stateWord(n.state).word}`, use: "—", useWarn: false, due: null, count: n.liveSandboxes, source: "roster",
		});
	}
	for (const r of sbxRows) {
		out.push({
			key: `legacy/${r.key}`, site: r.site, machine: r.machine, who: r.user, email: r.email, sandbox: r.sandbox,
			kind: r.site === "amd" ? "Whole AMD 395" : "Whole GB10", what: r.what, state: r.phase, use: r.use, useWarn: r.useWarn, due: r.due,
			count: holdsSomething(r.phase) ? 1 : 0, source: "legacy",
		});
	}
	return out;
}

/** The header beside "Who has what": the SAME total as the grid's summary line and the site legend. */
export function whoHasWhatTitle(running: SbxRunning | null): string {
	if (!running) return "sbx roster unavailable: running sbx sandboxes are counted for admins";
	const parts = [running.cpu ? `${running.cpu} CPU` : "", running.gpu ? `${running.gpu} GPU` : "",
		running.legacy ? `${running.legacy} whole GB10 / AMD 395` : ""].filter(Boolean);
	return `${runningWords(running.total)}${parts.length > 1 ? ` (${parts.join(" · ")})` : ""}`;
}

/** The breakdown under a running total: "3 CPU · 1 GPU · 2 whole GB10 / AMD 395" (whole machines only when any). */
export function runningParts(r: SbxRunning): string {
	return [`${r.cpu} CPU`, `${r.gpu} GPU`, r.legacy ? `${r.legacy} whole GB10 / AMD 395` : ""].filter(Boolean).join(" · ");
}

/** The heading of the apart list. */
export function oldBoxesTitle(n: number): string {
	return `Old SSH boxes (being retired) — ${n}`;
}

/** "Boxes at home and NUS end by 25 Dec 2026, 00:00 UTC." from each site's own end date (create.end_at, epoch seconds). */
export function oldBoxesEndWords(ends: { site: string; endAt?: number | null }[]): string {
	const by = new Map<number, string[]>();
	for (const e of ends) if (e.endAt) by.set(e.endAt, [...(by.get(e.endAt) ?? []), e.site === "nus" ? "NUS" : e.site]);
	return [...by].sort((a, b) => a[0] - b[0]).map(([at, s]) => {
		const d = new Date(at * 1000);
		const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
		return ` Boxes at ${s.length > 1 ? `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}` : s[0]} end by ${day}, ${d.toISOString().slice(11, 16)} UTC, and cannot be extended past that.`;
	}).join("");
}

/** The line under it: what the list is and is not. `admin` = the list carries CPU boxes too. */
export function oldBoxesNote(admin: boolean, ends: { site: string; endAt?: number | null }[] = []): string {
	return "sandbox-control boxes at home, office, NUS and the AMD lab. Not counted as sbx usage; each ends at its expiry." +
		oldBoxesEndWords(ends) +
		(admin ? "" : " GPU boxes only: CPU boxes are listed to admins.");
}

// ---- ONE merged data set, ONE selector (2026-12-22, operator: "make sure the /code sandbox usage in two tabs align") ----
// /code Overview (the summary bar, "Sandbox servers at every site") and /code Users / Keys ("Who has what"), and the
// Sandboxes page (the same grid and table, plus your own list), all read `sbxUsage(...)` over the same inputs:
//   - the sbx roster (live sandboxes per server),
//   - every site's GPU map (sbx's GB10 / AMD 395 boxes, and the machines),
//   - the admin box list (admins only: a box a GPU map does not list, e.g. a CPU-sized sbx-<16> box),
//   - your own sbx list (a GB10 / AMD 395 box of yours that neither of the two above lists yet).
// Before, the summary bar counted the GPU maps alone while "Who has what" also read the admin list, so an sbx- box that
// only the admin list carried was in one number and not the other (review of #737, gpus-tab.tsx:141 vs :222).

export interface SbxUsageInput {
	/** The roster's servers; null = the roster did not answer (or is not readable by this account). */
	nodes: SbxNode[] | null;
	/** Every old site's GPU map, in site order. */
	maps: { site: string; map: GpuMap | null }[];
	/** The admin box list (every site); null = not read (not an admin). */
	admin: AdminBoxLike[] | null;
	/** Your own sbx sandboxes (identity /me/sbx/sandboxes); null = not read. */
	mine: SbxSandbox[] | null;
	/** Your lum.id username, to name your own boxes. */
	me?: string | null;
	/** Card names by machine (lower case), from the GPU maps. */
	models?: Map<string, string>;
}

export interface SbxUsage {
	/** The one running count: total, CPU / GPU / whole GB10-395, per site. null until the roster answers. */
	running: SbxRunning | null;
	/** sbx's GB10 / AMD 395 boxes holding a machine, per site (the `legacy` half of running). */
	legacyBySite: Record<string, number>;
	/** "Who has what": one row per roster server with sandboxes, then each GB10 / AMD 395 box. */
	rows: UsageRow[];
	/** sbx's GB10 / AMD 395 boxes (every phase). */
	sbxRentals: RentalRow[];
	/** sandbox-control's own boxes: the old SSH boxes, never counted as sbx usage. */
	old: RentalRow[];
	/** The site legend of the server grid (servers and running per site). */
	legend: ReturnType<typeof siteLegend>;
	/** Old-site machines sbx rents whole (GB10, Radeon 8060S) that the roster does not list: tiles in the grid. */
	wholeMachines: { site: string; n: GpuMapNode }[];
	/** Those per site. */
	wholeBySite: Record<string, number>;
	/** Old-site machines neither sbx nor its whole-machine rentals cover ("Not in sandbox control"). */
	outside: { site: string; n: GpuMapNode }[];
	/** Running sbx sandboxes whose owner is known, per user. */
	byUser: Record<string, number>;
	/** Your own sbx sandboxes still live: on sbx servers, and whole GB10 / AMD 395 machines. */
	mine: { native: number; legacy: number; total: number };
}

const MINE_LIVE = new Set(["running", "paused", "creating", "pending", "starting", "resuming"]);

/** A GB10 / AMD 395 box of yours that no GPU map or admin list carries yet, as a rental row (same key rule). Its phase is
 *  sbx's own state in the page's words (a paused or starting box is never said to be "Running"). */
function mineAsRentals(mine: SbxSandbox[], me: string | null | undefined): RentalRow[] {
	return mine.filter((s) => s.ssh && MINE_LIVE.has((s.state ?? "").toLowerCase())).map((s) => {
		const site = s.ssh?.site ?? "";
		const name = s.ssh?.name || s.id;
		return {
			key: `${site}/${me ?? ""}/${name}`, site, machine: null, user: me ?? null, email: null, sandbox: name,
			kind: "dedicated" as const, what: "whole machine", phase: sbxStateWord(s.state), use: "—", useWarn: false,
			due: typeof s.end_at === "string" ? (Date.parse(s.end_at) || null) : typeof s.end_at === "number" ? (s.end_at > 1e12 ? s.end_at : s.end_at * 1000) : null,
		};
	});
}

/** THE selector. Every view of sandbox usage on /code and the Sandboxes page reads its numbers from this. */
export function sbxUsage(i: SbxUsageInput): SbxUsage {
	const sites = i.maps.map((m) => m.site);
	const models = i.models ?? (() => {
		const m = new Map<string, string>();
		for (const x of i.maps) for (const n of x.map?.nodes ?? []) if (n.product) m.set(machineName(n.node).toLowerCase(), shortCard(n.product));
		return m;
	})();
	const all = rentalRows(i.maps, i.admin ?? [], sites);
	const { sbx: fromSites, old } = splitRentals(all);
	// Your own GB10 / AMD 395 boxes that the sites did not list (a non-admin's map can miss a box still starting).
	const seen = new Set(fromSites.map((r) => `${r.site}/${r.sandbox}`));
	const extra = mineAsRentals(i.mine ?? [], i.me).filter((r) => isSbxBoxName(r.sandbox) && !seen.has(`${r.site}/${r.sandbox}`));
	const sbxRentals = [...fromSites, ...extra];
	const legacy = legacyBySite(sbxRentals);
	const nodes = i.nodes;
	const running = nodes ? sbxRunning(nodes, legacy) : null;
	const rows = whoHasWhatRows(nodes, sbxRentals, models);

	const hosts = rosterHosts(nodes ?? []);
	const rest = i.maps.flatMap(({ site, map }) => (map?.nodes ?? [])
		.filter((n) => !hosts.has(machineName(n.node).toLowerCase()) && !hosts.has(n.node.toLowerCase())).map((n) => ({ site, n })));
	const wholeMachines = rest.filter(({ n }) => /GB10|8060S/i.test(n.product ?? ""));
	const wholeBySite: Record<string, number> = {};
	for (const { site } of wholeMachines) wholeBySite[site] = (wholeBySite[site] ?? 0) + 1;
	const outside = rest.filter((x) => !wholeMachines.includes(x));
	const legend = nodes ? siteLegend(nodes, { servers: wholeBySite, running: legacy }) : [];

	const byUser: Record<string, number> = {};
	for (const r of rows) if (r.who && r.count) byUser[r.who] = (byUser[r.who] ?? 0) + r.count;
	const liveMine = (i.mine ?? []).filter((s) => MINE_LIVE.has((s.state ?? "").toLowerCase()));
	const mineLegacy = liveMine.filter((s) => s.ssh).length;
	const mineNative = liveMine.length - mineLegacy;
	return {
		running, legacyBySite: legacy, rows, sbxRentals, old, legend, wholeMachines, wholeBySite, outside, byUser,
		mine: { native: mineNative, legacy: mineLegacy, total: liveMine.length },
	};
}

// The numbers each view puts on screen, read off ONE SbxUsage (tested together in sbx-usage.test.ts: the same fixture
// gives the same count in every view).
/** /code Overview, the summary bar: "sbx sandboxes running now · N". */
export const summaryBarCount = (u: SbxUsage): number | null => u.running?.total ?? null;
/** Older SSH boxes still running, said beside every "running now" count: they are not sbx usage, but a bare 0 read as an
 *  idle fleet while five of them were busy (operator, 2026-12-23). "" when there are none. */
export function olderRunningWords(u: SbxUsage): string {
	const n = u.old.filter((r) => holdsSomething(r.phase)).length;
	return n ? `+ ${countOf(n, "older SSH box", "older SSH boxes")} running` : "";
}
/** "Sandbox servers at every site": the "Now:" line. */
export const serverSectionCount = (u: SbxUsage): number | null => u.running?.total ?? null;
/** The site legend under it: the chips added up. */
export const legendCount = (u: SbxUsage): number => u.legend.reduce((a, l) => a + l.running, 0);
/** "Who has what" (/code Users / Keys and the Sandboxes page): its rows added up. */
export const whoHasWhatCount = (u: SbxUsage): number => u.rows.reduce((a, r) => a + r.count, 0);
/** Per site, from the rows: the same per-site number the legend shows. */
export function rowsBySite(u: SbxUsage): Record<string, number> {
	const out: Record<string, number> = {};
	for (const r of u.rows) if (r.count) out[r.site] = (out[r.site] ?? 0) + r.count;
	return out;
}
