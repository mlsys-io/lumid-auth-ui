// sbx-roster-view -- the roster (api/sbxRoster.ts) in plain words: servers grouped by site, one row each, slots and
// what is committed. Pure and tested (sbx-roster-view.test.ts); the panel (admin/fm/sbx-servers.tsx) only places it.
import type { SbxNode } from "../api/sbxRoster";
import { countOf, siteName } from "./fleet-view";

/** Sites in the order people read them; any other site follows, by name. */
export const SITE_ORDER = ["home", "office", "nus", "cloud"];

/** Only a server that is active takes new work; the rest offer no free slots or cards, whatever they last reported. */
export const takesWork = (n: SbxNode) => n.state === "active";

export type ChipKind = "free" | "whole" | "slice" | "down";
export interface CardChip { key: string; kind: ChipKind; title: string }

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
		if (!c.healthy) return { key: `c${c.index}`, kind: "down" as const, title: `${label}, not healthy` };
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
	if (cards.length > ok.length) parts.push(`${cards.length - ok.length} not healthy`);
	return parts.join(" · ");
}

export function serverView(n: SbxNode): ServerView {
	const st = stateWord(n.state);
	const slotsTotal = n.slotsFree + n.liveSandboxes;
	const up = takesWork(n);
	return {
		key: `${n.supplier || n.site}/${n.hostname}`,
		hostname: n.hostname,
		kind: n.gpu ? "GPU" : "CPU",
		stateWord: st.word,
		stateTone: st.tone,
		runtime: runtimeWord(n.runtime),
		slotsUsed: n.liveSandboxes,
		slotsTotal,
		slotsText: `${n.liveSandboxes} of ${slotsTotal} in use${up ? ` · ${n.slotsFree} free` : ""}`,
		vcpuPct: pct(n.vcpuCommitted, n.vcpuTotal),
		vcpuText: `${n.vcpuCommitted} of ${n.vcpuTotal} cores reserved`,
		memPct: pct(n.memMibCommitted, n.memMibTotal),
		memText: `${gib(n.memMibCommitted)} of ${gib(n.memMibTotal)} GB reserved`,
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
		const list = [...(by.get(site) ?? [])].sort((a, b) => a.hostname.localeCompare(b.hostname, undefined, { numeric: true }));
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
	return reason === "forbidden" ? "sbx roster unavailable: CPU server details are shown to admins"
		: "sbx roster unavailable: CPU and GPU server slots will appear here once it is connected";
}
