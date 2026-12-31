// sbx-roster-view -- the roster (api/sbxRoster.ts) in plain words: servers grouped by site, one row each, slots and
// what is committed. Pure and tested (sbx-roster-view.test.ts); the panel (admin/fm/sbx-servers.tsx) only places it.
import type { SbxNode } from "../api/sbxRoster";
import { countOf, siteName } from "./fleet-view";
import { shortCard, type GpuMapNode } from "./gpu-rental";

/** Sites in the order people read them; any other site follows, by name. */
export const SITE_ORDER = ["home", "office", "nus", "cloud"];

/** Only a server that is active takes new work; the rest offer no free slots or cards, whatever they last reported. */
export const takesWork = (n: SbxNode) => n.state === "active";

export type ChipKind = "free" | "whole" | "slice" | "down";
export interface CardChip { key: string; kind: ChipKind; title: string }

export type EngineKind = "gvisor" | "microvm";
/** One kind of sandbox a server runs and its part of the CPU bar: the vCPUs its sandboxes use, and that as a part of the server's
 *  vCPUs. Both kinds take from the same cores, so there is no "its half" (operator, 2026-12-27: each server shows its use by kind). */
export interface EngineUse { kind: EngineKind; label: string; used: number; pct: number; sandboxes: number }
const ENGINES: readonly (readonly [EngineKind, string, string])[] = [["gvisor", "gVisor", "gvisor"], ["microvm", "microVM", "firecracker"]];
/** Every kind the server runs, gVisor first, also one that runs nothing now; none when the server has not said. */
export function engineUse(n: SbxNode): EngineUse[] {
	const cap = n.vcpuCap || n.vcpuTotal;
	return ENGINES.flatMap(([kind, label, runtime]) => n.runtimes.filter((r) => r.runtime === runtime)
		.map((r) => ({ kind, label, used: r.vcpuUsed, pct: cap > 0 ? Math.min(100, (r.vcpuUsed / cap) * 100) : 0, sandboxes: r.sandboxes })));
}

export interface ServerView {
	key: string;
	hostname: string;
	kind: "CPU" | "GPU";
	stateWord: string;
	/** ok = taking work, warn = not taking new work or starting, bad = not answering. */
	stateTone: "ok" | "warn" | "bad";
	runtime: string;
	slotsUsed: number;
	slotsTotal: number;
	slotsText: string;
	vcpuPct: number;
	/** All the vCPUs it may hand out. */
	vcpuCap: number;
	/** The tile's CPU bar, one part per kind of sandbox the server runs; empty when the server has not said. */
	engines: EngineUse[];
	vcpuText: string;
	memPct: number;
	memText: string;
	liveText: string;
	chips: CardChip[];
	cardsText: string;
}

const pct = (a: number, b: number) => (b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : 0);
const gib = (mib: number) => { const g = mib / 1024; return Number.isInteger(g) || g >= 100 ? String(Math.round(g)) : g.toFixed(1); };

/** "gvisor" -> "gVisor"; a runtime the node has not reported is left out rather than guessed. */
export function runtimeWord(r: string): string {
	return r === "gvisor" ? "gVisor" : r === "firecracker" ? "Firecracker" : "";
}

export function stateWord(state: string): { word: string; tone: ServerView["stateTone"] } {
	switch (state) {
		case "active": return { word: "taking work", tone: "ok" };
		case "admitting": return { word: "starting up", tone: "warn" };
		case "cordoned": return { word: "not taking new work", tone: "warn" };
		case "draining": return { word: "emptying out", tone: "warn" };
		case "lost": return { word: "not answering", tone: "bad" };
		default: return { word: state || "unknown", tone: "warn" };
	}
}

/** One chip per card: free, rented whole, a slice or share (taken or not), or down (unhealthy). */
export function cardChips(n: SbxNode): CardChip[] {
	return (n.gpu?.cards ?? []).map((c) => {
		const label = `card ${c.index}${c.memoryMib ? ` · ${gib(c.memoryMib)} GB` : ""}`;
		if (!c.healthy) return { key: `c${c.index}`, kind: "down" as const, title: `${label}, set aside (used outside sandboxes, or needs a check)` };
		if (c.shared) return { key: `c${c.index}`, kind: "slice" as const, title: `${label}, sliced, ${c.inUse ? "in use" : "free"}` };
		if (c.inUse) return { key: `c${c.index}`, kind: "whole" as const, title: `${label}, rented whole` };
		return { key: `c${c.index}`, kind: "free" as const, title: `${label}, free` };
	});
}

/** "1 of 2 cards free" and/or "2 of 3 slices free": the sliced cards count apart from the whole ones. */
export function cardsText(n: SbxNode): string {
	const cards = n.gpu?.cards ?? [];
	if (!cards.length) return "";
	const up = takesWork(n);
	const ok = cards.filter((c) => c.healthy);
	const free = (list: typeof cards) => (up ? list.filter((c) => !c.inUse).length : 0);
	const whole = ok.filter((c) => !c.shared);
	const slices = ok.filter((c) => c.shared);
	const parts: string[] = [];
	if (whole.length) parts.push(`${free(whole)} of ${countOf(whole.length, "card")} free`);
	if (slices.length) parts.push(`${free(slices)} of ${countOf(slices.length, "slice")} free`);
	if (cards.length > ok.length) parts.push(`${cards.length - ok.length} set aside`);
	return parts.join(" · ");
}

export function serverView(n: SbxNode): ServerView {
	const st = stateWord(n.state);
	const slotsTotal = n.slotsFree + n.liveSandboxes;
	const up = takesWork(n);
	return {
		key: `${n.supplier || n.site}/${n.host || n.hostname}`,
		hostname: n.host || n.hostname,
		kind: n.gpu ? "GPU" : "CPU",
		stateWord: st.word,
		stateTone: st.tone,
		runtime: runtimeWord(n.runtime),
		slotsUsed: n.liveSandboxes,
		slotsTotal,
		slotsText: `${n.liveSandboxes} of ${slotsTotal} in use${up ? ` · ${n.slotsFree} free` : ""}`,
		vcpuPct: pct(n.vcpuUsed, n.vcpuCap || n.vcpuTotal),
		vcpuCap: n.vcpuCap || n.vcpuTotal,
		engines: engineUse(n),
		vcpuText: `${n.vcpuUsed} of ${n.vcpuCap || n.vcpuTotal} vCPU in use`,
		memPct: pct(n.memMibUsed, n.memMibCap || n.memMibTotal),
		memText: `${gib(n.memMibUsed)} of ${gib(n.memMibCap || n.memMibTotal)} GB in use`,
		liveText: n.liveSandboxes === 0 ? "no sandboxes" : countOf(n.liveSandboxes, "sandbox", "sandboxes") + " running",
		chips: cardChips(n),
		cardsText: cardsText(n),
	};
}

/** Free capacity across a set of servers; a server that is not taking work counts in the totals, never as free. */
export interface Capacity { servers: number; slotsFree: number; slotsTotal: number; cardsFree: number; cardsTotal: number; live: number }
export function capacityOf(nodes: SbxNode[]): Capacity {
	const c: Capacity = { servers: nodes.length, slotsFree: 0, slotsTotal: 0, cardsFree: 0, cardsTotal: 0, live: 0 };
	for (const n of nodes) {
		c.slotsTotal += n.slotsFree + n.liveSandboxes;
		c.live += n.liveSandboxes;
		const cards = (n.gpu?.cards ?? []).filter((x) => x.healthy);
		c.cardsTotal += cards.length;
		if (takesWork(n)) {
			c.slotsFree += n.slotsFree;
			c.cardsFree += cards.filter((x) => !x.inUse).length;
		}
	}
	return c;
}

/** "5 slots free of 12" and, when it has GPUs, " · 2 of 4 GPU cards free". */
export function capacityLine(c: Capacity): string {
	const slots = `${c.slotsFree} of ${countOf(c.slotsTotal, "slot")} free`;
	return c.cardsTotal ? `${slots} · ${c.cardsFree} of ${countOf(c.cardsTotal, "GPU card")} free` : slots;
}

export interface SiteGroup { site: string; label: string; nodes: SbxNode[]; servers: ServerView[]; capacity: Capacity; summary: string }

/** Servers by site (Home, Office, NUS, Cloud, then any other), each site's servers by hostname. */
export function groupBySite(nodes: SbxNode[]): SiteGroup[] {
	const by = new Map<string, SbxNode[]>();
	for (const n of nodes) by.set(n.site, [...(by.get(n.site) ?? []), n]);
	const rank = (s: string) => { const i = SITE_ORDER.indexOf(s); return i < 0 ? SITE_ORDER.length : i; };
	return [...by.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((site) => {
		const list = [...(by.get(site) ?? [])].sort((a, b) => (a.host || a.hostname).localeCompare(b.host || b.hostname, undefined, { numeric: true }));
		const capacity = capacityOf(list);
		return {
			site, label: siteName(site) || "Other", nodes: list, servers: list.map(serverView), capacity,
			summary: `${countOf(list.length, "server")} · ${capacityLine(capacity)}`,
		};
	});
}

/** The line over the whole panel: "9 servers at 4 sites · 14 of 30 slots free · 3 of 6 GPU cards free · 9 sandboxes running". */
export function totalLine(nodes: SbxNode[]): string {
	if (!nodes.length) return "No sandbox servers reported.";
	const c = capacityOf(nodes);
	const sites = new Set(nodes.map((n) => n.site)).size;
	const parts = [`${countOf(c.servers, "server")} at ${countOf(sites, "site")}`, capacityLine(c), `${countOf(c.live, "sandbox", "sandboxes")} running`];
	return parts.join(" · ");
}

/** Why the roster is not drawn, in one short line. */
export function unavailableNote(reason: "forbidden" | "not-ready" | "error"): string {
	return reason === "forbidden" ? "Server details are shown to admins only"
		: "The server list isn't available right now";
}


// ---- CPU quota and use, per site -------------------------------------------------------------------------------

/** The sandbox the "room for" line counts, the dialog's default size: 2 vCPU, 4 GiB. */
export const ROOM_VCPU = 2;
export const ROOM_MEM_MIB = 4096;

export interface SiteUsage {
	site: string;
	label: string;
	servers: number;
	/** Servers taking new work; the numbers below count only these (a draining or lost one offers nothing). */
	active: number;
	vcpuTotal: number;
	vcpuCommitted: number;
	vcpuPct: number;
	vcpuText: string;
	memPct: number;
	memText: string;
	live: number;
	liveText: string;
	/** How many more 2 vCPU / 4 GB sandboxes the site's CPU servers take now; GPU servers keep their own reserve and are not counted. */
	room: number;
	roomText: string;
}

/** What a site offers and uses: cap = cores x overbook of the servers taking work; used = cores of sandboxes running now. */
const capOf = (n: SbxNode) => ({ cpu: n.vcpuCap || n.vcpuTotal, mem: n.memMibCap || n.memMibTotal });
/** Servers whose room counts: every one when the broker says what is open on it, else CPU servers only (an older broker
 *  does not say what a GPU server keeps back for its slices). */
const hasRoom = (n: SbxNode) => takesWork(n) && (!n.gpu || n.vcpuOpen !== null);
const roomOf = (n: SbxNode) => {
	// A warm slot is 2 GB: a 4 GB sandbox cannot use it, so it is not added here.
	if (n.vcpuOpen !== null && n.memMibOpen !== null) return Math.min(Math.floor(n.vcpuOpen / ROOM_VCPU), Math.floor(n.memMibOpen / ROOM_MEM_MIB));
	const c = capOf(n);
	const headroom = Math.max(0, Math.min(Math.floor((c.cpu - n.vcpuCommitted) / ROOM_VCPU), Math.floor((c.mem - n.memMibCommitted) / ROOM_MEM_MIB)));
	return n.slotsFree + headroom;   // warm slots are ready this second; the headroom is what the placer can still add
};

/** CPU cores, memory and running sandboxes per site: what is in use of what the active servers can take. */
export function siteUsage(nodes: SbxNode[]): SiteUsage[] {
	return groupBySite(nodes).map((g) => {
		const up = g.nodes.filter(takesWork);
		const cpuCap = up.reduce((a, n) => a + capOf(n).cpu, 0);
		const cpuUsed = up.reduce((a, n) => a + n.vcpuUsed, 0);
		const memCap = up.reduce((a, n) => a + capOf(n).mem, 0);
		const memUsed = up.reduce((a, n) => a + n.memMibUsed, 0);
		const live = g.nodes.reduce((a, n) => a + n.liveSandboxes, 0);
		const room = up.filter(hasRoom).reduce((a, n) => a + roomOf(n), 0);
		return {
			site: g.site, label: g.label, servers: g.nodes.length, active: up.length,
			vcpuTotal: cpuCap, vcpuCommitted: cpuUsed, vcpuPct: pct(cpuUsed, cpuCap),
			vcpuText: `${cpuUsed} of ${cpuCap} vCPU in use`,
			memPct: pct(memUsed, memCap),
			memText: `${gib(memUsed)} of ${gib(memCap)} GB in use`,
			live, liveText: live === 0 ? "none running" : `${live} running`,
			room, roomText: !up.some(hasRoom) ? "GPU servers only (see GPU machines)" : room > 0 ? `room for ${room} more (${ROOM_VCPU} vCPU · ${ROOM_MEM_MIB / 1024} GB each)` : "no room for a new one",
		};
	});
}

/** The whole fleet in one line each: the CPU sandbox cap and use, and the GPU sandbox cap and use. */
export interface FleetTotals {
	cpu: { servers: number; capCores: number; physCores: number; usedCores: number; capGb: number; usedGb: number; running: number; coresText: string; memText: string; runningText: string; pct: number };
	gpu: { servers: number; slicesTotal: number; slicesUsed: number; cardsTotal: number; cardsUsed: number; running: number; slicesText: string; cardsText: string; runningText: string; pct: number } | null;
}
export function fleetTotals(nodes: SbxNode[]): FleetTotals {
	const up = nodes.filter(takesWork);
	// CPU pool (operator 2026-12-22): a GPU server's cores are the same pool CPU sandboxes draw on, so every server taking work counts.
	const cpuNodes = up;
	const capCores = cpuNodes.reduce((a, n) => a + capOf(n).cpu, 0), usedCores = cpuNodes.reduce((a, n) => a + n.vcpuUsed, 0);
	const capMem = cpuNodes.reduce((a, n) => a + capOf(n).mem, 0), usedMem = cpuNodes.reduce((a, n) => a + n.memMibUsed, 0);
	const cpuRunning = nodes.reduce((a, n) => a + n.liveSandboxes - gpuLive(n), 0);
	const gpuNodes = nodes.filter((n) => n.gpu);
	let gpu: FleetTotals["gpu"] = null;
	if (gpuNodes.length) {
		let sT = 0, sF = 0, cT = 0, cU = 0;
		for (const n of gpuNodes.filter(takesWork)) {
			const c = sliceCounts(n); sT += c.total; sF += c.free;
			const healthy = (n.gpu?.cards ?? []).filter((x) => x.healthy);
			cT += healthy.length; cU += healthy.filter((x) => x.inUse || x.shared).length;
		}
		const running = gpuNodes.reduce((a, n) => a + gpuLive(n), 0);
		gpu = {
			servers: gpuNodes.length, slicesTotal: sT, slicesUsed: sT - sF, cardsTotal: cT, cardsUsed: cU, running,
			slicesText: `${sT - sF} of ${sT} slices in use`, cardsText: `${cU} of ${countOf(cT, "card")} touched (whole or sliced)`,
			runningText: running === 0 ? "none running" : `${running} running`, pct: pct(sT - sF, sT),
		};
	}
	return {
		cpu: {
			servers: cpuNodes.length, capCores, physCores: cpuNodes.reduce((a, n) => a + n.vcpuTotal, 0), usedCores, capGb: Math.round(capMem / 1024), usedGb: Math.round(usedMem / 1024), running: cpuRunning,
			coresText: `${usedCores} of ${capCores} vCPU in use`, memText: `${gib(usedMem)} of ${gib(capMem)} GB in use`,
			runningText: cpuRunning === 0 ? "none running" : `${cpuRunning} running`, pct: pct(usedCores, capCores),
		},
		gpu,
	};
}

// ---- GPU servers: cards cut into 8 GB slices --------------------------------------------------------------------

/** A slice is one 8 GiB-class share of a card (the broker's ADR 0056 rule: the nearest whole number of 8 GiB). */
export const SLICE_MIB = 8192;
export const sliceUnits = (cardMib: number) => Math.max(Math.round(cardMib / SLICE_MIB), 1);
/** A card's 8 GB slices: the broker's own count when the roster sends it (`units`: H200 NVL 17, H100 NVL 11 -- floored for
 *  those models), else the nearest whole number of 8 GB (home / office cards). Cells, totals and words all use this. */
export const cardUnits = (c: { memoryMib: number; units?: number; sliceCap?: number }): number => {
	const u = c.units && c.units > 0 ? c.units : sliceUnits(c.memoryMib);
	return c.sliceCap && c.sliceCap > 0 ? Math.min(u, c.sliceCap) : u;   // s0 runs at most 8 on a card, h0 6
};

export interface SliceCell { key: string; kind: "free" | "taken" | "down"; title: string }

/** How many slice dots one line of a server tile holds. A tile is at least 8rem wide (about 114 px inside its padding) and
 *  a dot is at least 2 px (its border). Drawn as one plain row a dot is followed by a 2 px gap, so 28 fit (110 px); grouped
 *  by card the gap inside a card is 1 px (4 px between cards), so 34 fit (two 17-dot cards: 104 px). */
export const DOTS_ONE_ROW = 28;
export const DOTS_PER_LINE = 34;
/** How a GPU box's dots sit in its tile. One plain row while they all fit (every box but s0 today: h0 is 22, an office box
 *  12), drawn exactly as before. Past that (s0: 4 cards x 17 = 68 dots, operator 2026-12-22 "s0 gpu dots can take two
 *  lines") the dots are `grouped`: each card's dots stay together, `perLine` cards to a line, the lines as even as they can
 *  be (4 cards -> 2 + 2, never 3 + 1). Before, all 68 sat in one row at their 2 px minimum and ran 150 px out of the tile
 *  over its neighbour. */
export interface SliceLayout { grouped: boolean; lines: number; perLine: number; cards: { card: number; cells: SliceCell[] }[] }
export function sliceLayout(cards: { card: number; cells: SliceCell[] }[]): SliceLayout {
	const dots = cards.reduce((a, c) => a + c.cells.length, 0);
	if (cards.length <= 1 || dots <= DOTS_ONE_ROW) return { grouped: false, lines: 1, perLine: Math.max(cards.length, 1), cards };
	const widest = Math.max(...cards.map((c) => c.cells.length), 1);
	const fit = Math.max(1, Math.floor(DOTS_PER_LINE / widest));
	// Too many for one row, so never one line of slivers: s0's 4 x 8 would "fit" 34 and draw 32 dots 2 px wide.
	const lines = Math.max(2, Math.ceil(cards.length / fit));
	return { grouped: true, lines, perLine: Math.ceil(cards.length / lines), cards };
}

export interface GpuServerView {
	key: string;
	host: string;
	site: string;
	siteLabel: string;
	stateWord: string;
	stateTone: ServerView["stateTone"];
	/** "2 × RTX 6000 Ada · 48 GB" (the model when known, else just the memory) */
	cardsText: string;
	/** "22 cores" */
	coresText: string;
	/** "0 in use" */
	coresUseText: string;
	coresPct: number;
	/** "6 slices of 8 GB on each card, or a whole card" */
	splitText: string;
	cells: SliceCell[];
	/** The same cells, card by card, and how many cards go on one line of the tile (sliceLayout). */
	layout: SliceLayout;
	slicesTotal: number;
	slicesFree: number;
	slicesText: string;
	wholeFree: number;
	wholeTotal: number;
	wholeText: string;
	vcpuPct: number;
	vcpuText: string;
	memPct: number;
	memText: string;
	liveText: string;
}

/** Slice counts: the broker's own when it sends them, else worked out from the cards (a card in use counts none free). */
export function sliceCounts(n: SbxNode): { total: number; free: number } {
	const g = n.gpu;
	if (!g) return { total: 0, free: 0 };
	const healthy = g.cards.filter((c) => c.healthy);
	const total = g.slicesTotal > 0 ? g.slicesTotal : healthy.reduce((a, c) => a + cardUnits(c), 0);
	const est = healthy.filter((c) => !c.inUse && !c.shared).reduce((a, c) => a + cardUnits(c), 0);
	const free = takesWork(n) ? Math.min(g.slicesTotal > 0 ? g.slicesFree : est, total) : 0;
	return { total, free };
}

/** The card's name: the roster's own `product` first (h0 / s0 have no k8s gpu-operator to name it), then `model` (the k8s
 *  GPU map's, by machine name), else "GPU". */
export function cardModel(n: SbxNode, model = ""): string {
	const own = (n.gpu?.cards ?? []).map((c) => c.product).find((p) => !!p);
	return own ? shortCard(own) : model || "GPU";
}

/** `model` = the card's name from the k8s GPU map, used only when the roster's cards name none. */
export function gpuServerView(n: SbxNode, model = ""): GpuServerView | null {
	const g = n.gpu;
	if (!g) return null;
	const st = stateWord(n.state);
	const { total, free } = sliceCounts(n);
	const cards = g.cards;
	const healthy = cards.filter((c) => c.healthy);
	const wholeFree = takesWork(n) ? healthy.filter((c) => !c.inUse && !c.shared).length : 0;
	// Cells: one per slice, card by card. Whole-rented cards are all taken, free cards all free; the taken slices left over
	// (total - free) land on the shared cards in order.
	let taken = Math.max(total - free, 0);
	for (const c of healthy) if (c.inUse && !c.shared) taken -= cardUnits(c);
	taken = Math.max(taken, 0);
	const cells: SliceCell[] = [];
	const byCard: SliceLayout["cards"] = [];
	for (const c of cards) {
		const u = cardUnits(c);
		const from = cells.length;
		for (let i = 0; i < u; i++) {
			const key = `c${c.index}s${i}`;
			if (!c.healthy) { cells.push({ key, kind: "down", title: `card ${c.index}, set aside (used outside sandboxes, or needs a check)` }); continue; }
			let kind: SliceCell["kind"] = "free";
			if (!takesWork(n)) kind = "down";
			else if (c.inUse && !c.shared) kind = "taken";
			else if (c.shared && taken > 0) { kind = "taken"; taken--; }
			cells.push({ key, kind, title: `card ${c.index} · slice ${i + 1} of ${u} · ${kind === "free" ? "free" : kind === "taken" ? "in use" : "not available"}` });
		}
		byCard.push({ card: c.index, cells: cells.slice(from) });
	}
	const gbs = [...new Set(cards.map((c) => Math.round(c.memoryMib / 1024)))];
	const per = [...new Set(cards.map((c) => cardUnits(c)))];
	return {
		key: `${n.supplier || n.site}/${n.host || n.hostname}`,
		host: n.host || n.hostname, site: n.site, siteLabel: siteName(n.site) || "Other",
		stateWord: st.word, stateTone: st.tone,
		cardsText: `${cards.length} × ${cardModel(n, model)} · ${gbs.length === 1 ? `${gbs[0]} GB` : gbs.join("/") + " GB"}`,
		coresText: `${n.vcpuTotal} vCPU`,
		coresUseText: `${n.vcpuUsed} in use`,
		coresPct: pct(n.vcpuUsed, n.vcpuCap || n.vcpuTotal),
		splitText: `${per.length === 1 ? per[0] : per.join("/")} slices of 8 GB per card, or a whole card`,
		cells, layout: sliceLayout(byCard), slicesTotal: total, slicesFree: free,
		slicesText: `${free} of ${total} slices free`,
		wholeFree, wholeTotal: healthy.length,
		wholeText: `${wholeFree} of ${countOf(healthy.length, "card")} free whole`,
		vcpuPct: pct(n.vcpuUsed, n.vcpuCap || n.vcpuTotal), vcpuText: `${n.vcpuUsed} of ${n.vcpuCap || n.vcpuTotal} vCPU in use`,
		memPct: pct(n.memMibUsed, n.memMibCap || n.memMibTotal), memText: `${gib(n.memMibUsed)} of ${gib(n.memMibCap || n.memMibTotal)} GB in use`,
		liveText: n.liveSandboxes === 0 ? "no sandboxes" : countOf(n.liveSandboxes, "sandbox", "sandboxes") + " running",
	};
}

/** GPU servers by site order, then name. */
export function gpuServers(nodes: SbxNode[], models?: Map<string, string>): GpuServerView[] {
	const rank = (s: string) => { const i = SITE_ORDER.indexOf(s); return i < 0 ? SITE_ORDER.length : i; };
	return nodes.filter((n) => n.gpu).sort((a, b) => rank(a.site) - rank(b.site) || (a.host || a.hostname).localeCompare(b.host || b.hostname, undefined, { numeric: true }))
		.flatMap((n) => { const v = gpuServerView(n, models?.get((n.host || n.hostname).toLowerCase()) ?? ""); return v ? [v] : []; });
}

/** The line over the GPU table: "12 of 27 slices free · 5 of 7 whole cards free". */
export function gpuTotalLine(vs: GpuServerView[]): string {
	if (!vs.length) return "";
	const f = vs.reduce((a, v) => a + v.slicesFree, 0), t = vs.reduce((a, v) => a + v.slicesTotal, 0);
	const wf = vs.reduce((a, v) => a + v.wholeFree, 0), wt = vs.reduce((a, v) => a + v.wholeTotal, 0);
	return `${f} of ${t} slices free · ${wf} of ${countOf(wt, "whole card")} free`;
}

/** What is in use of what sbx may hand out, said once: "In use: CPU 14 of 192 vCPU · memory 12 of 112 GB · GPU 3 of 12 slices".
 *  How many run is the "Now:" line's to say, not this one's (operator, 2026-12-23: "optimize the narrative"). */
export function totalUsageLine(nodes: SbxNode[]): string {
	if (!nodes.length) return "No sandbox servers reported.";
	const t = fleetTotals(nodes);
	return [`In use: CPU ${t.cpu.usedCores} of ${t.cpu.capCores} vCPU`, `memory ${t.cpu.usedGb} of ${t.cpu.capGb} GB`,
		t.gpu ? `GPU ${t.gpu.slicesUsed} of ${countOf(t.gpu.slicesTotal, "slice")}` : ""].filter(Boolean).join(" · ");
}

// ---- sbx sandboxes running now: ONE count for the summary line, the site legend, "Who has what" and the Sandboxes page ----

/** A server's live sandboxes that hold a GPU: by the sandbox, since a GPU server also runs CPU sandboxes. A broker that only
 *  counts (no list) falls back to the kind of server. */
const gpuLive = (n: SbxNode) => (n.sandboxes ? Math.min(n.sandboxes.filter((b) => !!b.gpu).length, n.liveSandboxes) : n.gpu ? n.liveSandboxes : 0);

/** Running sbx sandboxes: the roster's live sandboxes (without and with a GPU), plus `legacy` = per site, the whole GB10 /
 *  AMD 395 boxes sbx rents through an old site's sandbox-control (they are on no roster server). */
export interface SbxRunning { cpu: number; gpu: number; legacy: number; total: number; bySite: Record<string, number> }
export function sbxRunning(nodes: SbxNode[], legacyBySite: Record<string, number> = {}): SbxRunning {
	const r: SbxRunning = { cpu: 0, gpu: 0, legacy: 0, total: 0, bySite: {} };
	for (const n of nodes) {
		r.gpu += gpuLive(n); r.cpu += n.liveSandboxes - gpuLive(n);
		r.bySite[n.site] = (r.bySite[n.site] ?? 0) + n.liveSandboxes;
	}
	for (const [site, k] of Object.entries(legacyBySite)) {
		r.legacy += k;
		r.bySite[site] = (r.bySite[site] ?? 0) + k;
	}
	r.total = r.cpu + r.gpu + r.legacy;
	return r;
}

/** "9 sandboxes running" / "none running". */
export function runningWords(n: number): string {
	return n === 0 ? "none running" : `${countOf(n, "sandbox", "sandboxes")} running`;
}

/** Every name a roster server goes by (lower case): a machine the roster lists is drawn as its sbx tile and nowhere else,
 *  even while its agent reports no GPU yet. */
export function rosterHosts(nodes: SbxNode[]): Set<string> {
	const out = new Set<string>();
	for (const n of nodes) for (const h of [n.host, n.hostname]) if (h) out.add(h.toLowerCase());
	return out;
}

/** A server whose agent offers no GPU while the site's own GPU map shows one (gx10-bed5: an older sandbox holds its card): the
 *  tile names the card and says who has it, never plain "CPU". null = the map shows no GPU there, or the agent offers it. */
export function heldGpuText(n: SbxNode, m: Pick<GpuMapNode, "product" | "cards" | "whole"> | undefined): { text: string; title: string } | null {
	if (n.gpu || !m?.product || m.cards < 1) return null;
	const card = `${m.cards} × ${shortCard(m.product)}`;
	return m.whole.taken > 0
		? { text: `${card} · in use`, title: `${card}: an older sandbox, made outside this list, is using it. New sandboxes here get CPU only.` }
		: { text: `${card} · not offered`, title: `${card}: not open to sandboxes yet. New sandboxes here get CPU only.` };
}

// ---- one flat list, colour-coded by site -----------------------------------------------------------------------------

/** Known sites keep a fixed chart slot (0..7 = chart-1..8) so a colour never moves when another site appears or goes away. */
const SITE_SLOT: Record<string, number> = { home: 0, office: 1, nus: 2, cloud: 3, amd: 4, vast: 5 };
export const SITE_SLOTS = 8;

/** The chart slot (0..7) of a site: fixed for the known ones, a stable hash of the name for any other. Same site, same colour. */
export function siteSlot(site: string): number {
	const s = site.trim().toLowerCase();
	if (s in SITE_SLOT) return SITE_SLOT[s];
	let h = 0;
	for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
	return h % SITE_SLOTS;
}

/** Every server of every site in one list: by site (Home, Office, NUS, Cloud, then others by name), then hostname.
 *  Sorted by site so each colour forms a run and the list stays steady between refreshes (load order would reshuffle it). */
export function flatServers(nodes: SbxNode[]): { site: string; label: string; node: SbxNode; view: ServerView }[] {
	return groupBySite(nodes).flatMap((g) => g.nodes.map((node, i) => ({ site: g.site, label: g.label, node, view: g.servers[i] })));
}

/** One legend chip per site that has servers: its name, colour slot, servers and sandboxes running (both shown), and the
 *  per-site numbers in the tooltip. `extra` = the GB10 / AMD 395 machines in the grid (servers) and the boxes sbx rents on
 *  them (running), per site; a site with only those still gets its chip. Running = sbxRunning(...).bySite, the same count. */
export function siteLegend(nodes: SbxNode[], extra: { servers?: Record<string, number>; running?: Record<string, number> } = {}):
	{ site: string; label: string; slot: number; servers: number; running: number; title: string }[] {
	const usage = siteUsage(nodes);
	const rank = (s: string) => { const i = SITE_ORDER.indexOf(s); return i < 0 ? SITE_ORDER.length : i; };
	const sites = [...new Set([...usage.map((u) => u.site), ...Object.keys(extra.servers ?? {}), ...Object.keys(extra.running ?? {})])]
		.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
	return sites.map((site) => {
		const u = usage.find((x) => x.site === site);
		const xs = extra.servers?.[site] ?? 0;
		const running = (u?.live ?? 0) + (extra.running?.[site] ?? 0);
		const label = u?.label ?? (siteName(site) || "Other");
		const whole = xs ? ` · ${countOf(xs, "whole-machine server")}` : "";
		return {
			site, label, slot: siteSlot(site), servers: (u?.servers ?? 0) + xs, running,
			title: u
				? `${label}: ${u.active} of ${u.servers} ${u.servers === 1 ? "server" : "servers"} taking work${whole} · ${u.vcpuText} · ${u.memText} · ${runningWords(running)} · ${u.roomText}`
				: `${label}: ${xs ? countOf(xs, "whole-machine server") : "no sbx servers"} · ${runningWords(running)}`,
		};
	});
}

/** The summary's extra part: room for new CPU sandboxes across all sites, apart for the servers only listed accounts may use. */
export function fleetWorkLine(nodes: SbxNode[]): string {
	const can = nodes.filter(hasRoom);
	const sum = (ns: SbxNode[]) => ns.reduce((a, n) => a + roomOf(n), 0);
	const all = sum(can.filter((n) => n.openToAll)), listed = sum(can.filter((n) => !n.openToAll));
	const size = `(${ROOM_VCPU} vCPU · ${ROOM_MEM_MIB / 1024} GB each)`;
	const sites = [...new Set(can.filter((n) => !n.openToAll).map((n) => siteName(n.site) || "Other"))].join(", ");
	if (!can.length) return "GPU servers only";
	if (!all && !listed) return "no room for a new one";
	if (!all) return `room for ${listed} more ${size} at ${sites}, for listed accounts only`;
	return `room for ${all} more ${size}${listed ? `, plus ${listed} at ${sites} for listed accounts` : ""}`;
}

/** "33 servers, all taking work, and 9 GB10 / AMD 395 machines that rent only whole": the whole machines are said apart, or "42
 *  servers, 33 taking work" reads as nine broken ones; "rented whole" read as nine taken (operator, 2026-12-23). */
export function serverCountWords(nodes: SbxNode[], whole: number): string {
	const up = nodes.filter(takesWork).length;
	return `${countOf(nodes.length, "server")}, ${up === nodes.length ? "all" : up} taking work${whole ? `, and ${countOf(whole, "GB10 / AMD 395 machine")} that ${whole === 1 ? "rents" : "rent"} only whole` : ""}`;
}

/** The two kinds of sandbox over the servers taking work, for the legend: gVisor and microVM (Firecracker). A server that runs both
 *  is counted in both, each with its own use; a kind no server runs is left out. */
export interface CpuPool { kind: EngineKind; label: string; servers: number; pct: number; vcpuText: string; memText: string; title: string }
export function cpuPools(nodes: SbxNode[]): CpuPool[] {
	return ENGINES.flatMap(([kind, label, runtime]) => {
		const on = nodes.filter(takesWork).flatMap((n) => n.runtimes.filter((r) => r.runtime === runtime).map((r) => ({ n, r })));
		if (!on.length) return [];
		const add = (f: (x: (typeof on)[number]) => number) => on.reduce((a, x) => a + f(x), 0);
		const cap = add((x) => capOf(x.n).cpu), used = add((x) => x.r.vcpuUsed);
		const vcpuText = `${used} of ${cap} vCPU`, memText = `${gib(add((x) => x.r.memMibUsed))} of ${gib(add((x) => capOf(x.n).mem))} GB`;
		return [{ kind, label, servers: on.length, pct: pct(used, cap), vcpuText, memText,
			title: `${label}: on ${countOf(on.length, "server")} · ${vcpuText} · ${memText} in use · ${runningWords(add((x) => x.r.sandboxes))}` }];
	});
}
