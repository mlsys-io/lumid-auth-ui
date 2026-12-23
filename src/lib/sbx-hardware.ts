// Where a new sandbox runs: the servers the sandbox service says this account may use (GET /me/sbx/hardware, lumid-broker
// ADR 0073), and the menus the New sandbox form builds from them. Every choice is optional and binding: the service never
// gives another machine instead. Pure and tested (sbx-hardware.test.ts).
import { cardRate, type SbxCardType, type SbxGpu, gpuAsk } from "./sbx-create";

/** One server, in the words a create takes back as server, site, cpu_model and gpu.model. */
export interface HwServer {
	server: string; site: string; cpu_model: string;
	vcpu_free: number; mem_mib_free: number;
	/** null = no GPU to rent, or cards of different models (such a server is chosen by name). */
	gpu_model: string | null;
	gpus_total: number; gpus_free_whole: number;
	slices_free: number; max_slices_per_box: number; card_mem_mib: number;
	gpu_vcpu_free: number; gpu_mem_mib_free: number;
}
/** What was picked; "" = any. */
export interface HwPick { site: string; server: string; cpu: string; gpuModel: string }
export const ANY_HW: HwPick = { site: "", server: "", cpu: "", gpuModel: "" };

const SITE_NAMES: Record<string, string> = { nus: "NUS", "gpu-office": "Office", home: "Home", cloud: "Cloud" };
export const siteName = (s: string): string => SITE_NAMES[s.toLowerCase()] ?? s;
/** Cloud servers carry a long made-up name: "cloud-g62c". */
export const serverName = (s: string): string => (/^rms-stage\d+-\w{20,}$/.test(s) ? `cloud-${s.slice(-4)}` : s);
/** "AMD EPYC 9755 128-Core Processor" -> "AMD EPYC 9755 128-Core"; the value sent back stays the full name. */
export function cpuName(m: string): string {
	return m.replace(/\((R|TM)\)/gi, "").replace(/\s+(CPU|Processor)\b/gi, "").replace(/\s+with Radeon Graphics/i, "")
		.replace(/\s+@\s+/, ", ").replace(/\s+/g, " ").trim();
}

const VALUE: Record<keyof HwPick, (s: HwServer) => string> = {
	site: (s) => s.site, server: (s) => s.server, cpu: (s) => s.cpu_model, gpuModel: (s) => s.gpu_model ?? "",
};

/** A GPU box needs a server with cards; a CPU box may run anywhere that takes one. */
const kindOk = (s: HwServer, gpu: SbxGpu) => gpu === "none" || s.gpus_total > 0;

/** The servers every choice (but `except`) allows. */
export function hwMatches(all: HwServer[], pick: HwPick, gpu: SbxGpu, except?: keyof HwPick): HwServer[] {
	return all.filter((s) => kindOk(s, gpu) && (Object.keys(VALUE) as (keyof HwPick)[]).every((k) =>
		k === except || !pick[k] || (k === "gpuModel" && gpu === "none") || VALUE[k](s) === pick[k]));
}

/** Has room for this box now, by the service's own counts. */
export function hwHasRoom(s: HwServer, gpu: SbxGpu, vcpu: number, memGi: number): boolean {
	const ask = gpuAsk(gpu);
	if (!ask) return s.vcpu_free >= vcpu && s.mem_mib_free >= memGi * 1024;
	const cards = "count" in ask ? s.gpus_free_whole >= ask.count : s.max_slices_per_box >= ask.slices;
	return cards && s.gpu_vcpu_free >= vcpu && s.gpu_mem_mib_free >= memGi * 1024;
}

/** One menu: the values the other choices leave, and whether each has room now. */
export function hwOptions(all: HwServer[], pick: HwPick, gpu: SbxGpu, key: keyof HwPick, vcpu: number, memGi: number): { value: string; room: boolean }[] {
	const out = new Map<string, boolean>();
	for (const s of hwMatches(all, pick, gpu, key)) {
		const v = VALUE[key](s);
		if (v) out.set(v, (out.get(v) ?? false) || hwHasRoom(s, gpu, vcpu, memGi));
	}
	return [...out].map(([value, room]) => ({ value, room })).sort((a, b) => a.value.localeCompare(b.value, "en", { numeric: true }));
}

/** The most one box can ask for on the servers still allowed: whole cards, and 8 GB slices of one card. */
export function hwMost(all: HwServer[], pick: HwPick): { cards: number; slices: number } {
	const m = hwMatches(all, pick, "card1");
	return { cards: Math.max(0, ...m.map((s) => s.gpus_total)), slices: Math.max(0, ...m.map((s) => cardUnits(s.card_mem_mib))) };
}
const cardUnits = (mib: number) => (mib > 0 ? Math.max(mib >= 78 * 1024 ? Math.floor(mib / 8192) : Math.round(mib / 8192), 1) : 0);

/** The card types still allowed, for the price line. */
export function hwCardTypes(all: HwServer[], pick: HwPick): SbxCardType[] {
	const out = new Map<string, SbxCardType>();
	for (const s of hwMatches(all, pick, "card1")) {
		const key = `${s.gpu_model ?? ""}/${s.card_mem_mib}`;
		const t = out.get(key) ?? { product: s.gpu_model ?? "", label: shortModel(s.gpu_model), memoryMib: s.card_mem_mib,
			units: cardUnits(s.card_mem_mib), rate: cardRate(s.gpu_model ?? "", s.card_mem_mib), wholeFree: false, hosts: [] };
		t.wholeFree ||= s.gpus_free_whole > 0;
		t.hosts.push(s.server);
		out.set(key, t);
	}
	return [...out.values()].sort((a, b) => (a.rate ?? Infinity) - (b.rate ?? Infinity) || a.memoryMib - b.memoryMib);
}
/** "RTX PRO 4000 BLACKWELL SFF EDITION" -> "RTX PRO 4000". */
export const shortModel = (m: string | null): string =>
	(m ?? "").replace(/^NVIDIA /i, "").replace(/^GEFORCE /i, "").replace(/\s+(BLACKWELL|SFF|EDITION|GENERATION)\b/gi, "").trim() || "GPU";

/** The fields a create takes; none for "any". */
export function hwBody(p: HwPick): { site?: string; server?: string; cpu_model?: string } {
	return { ...(p.site && { site: p.site }), ...(p.server && { server: p.server }), ...(p.cpu && { cpu_model: p.cpu }) };
}

/** The line under the menus: which servers it may start on, and whether one has room now. */
export function hwRoomWords(all: HwServer[], pick: HwPick, gpu: SbxGpu, vcpu: number, memGi: number): string {
	const m = hwMatches(all, pick, gpu);
	if (!m.length) return "No server has all of this. Set one of the menus back to Any.";
	const room = m.filter((s) => hwHasRoom(s, gpu, vcpu, memGi)).map((s) => serverName(s.server));
	if (!room.length) return `${m.length === 1 ? serverName(m[0].server) : `All ${m.length} matching servers`} ${m.length === 1 ? "is" : "are"} full for this size right now.`;
	const names = room.length > 6 ? `${room.slice(0, 6).join(", ")} and ${room.length - 6} more` : room.join(", ");
	return `Room now on ${names}.`;
}
