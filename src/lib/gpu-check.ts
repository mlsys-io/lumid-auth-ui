// gpu-check — what New experiment tells a reader BEFORE it saves a GPU experiment (round 15, tester features 2 and 6):
//  - the GPUs and sites the platform offers, from the fleet's own capacity read (`me.computeSummary`, GET /me/compute),
//    on top of the service's declared values (RTX 5080 / 5090 / PRO 4000, office / home) — GB10, the AMD boxes and the
//    `amd` / `nus` sites showed only if typed by hand;
//  - the versions the chosen GPU would refuse ("GB10 allows at most 0.5 memory use, so 0.7 / 0.8 / 0.9 are refused"),
//    from the platform's own list (`me.measureGpus`, GET /me/measure/gpus: each GPU's max_memory_share), with the small
//    table GPU_MEMORY_CAP below only as the fallback while that read is missing or failed;
//  - how long a run takes and how many are waiting, from the service's own line (`me.services()`: typical_s / waiting),
//    only when the API says.
// Pure; tested in r15-ux.test.ts.

import type { ComputeCapacity } from "@/lib/compute";
import { shortKind } from "@/lib/compute";
import type { ServiceSummary } from "@/lib/service-line";
import { aboutDuration } from "@/lib/service-line";
import type { SetupChoice } from "@/lib/setups";

/** Highest GPU-memory share a GPU accepts (0–1). Unified-memory boxes keep most of their memory for the OS
 *  (GB10: 0.5, from the platform's own refusal "(GB10) the server … allows at most 0.5"). */
export const GPU_MEMORY_CAP: Record<string, number> = { gb10: 0.5 };

/** What GET /me/measure/gpus says per GPU; read into a cap table (normalized GPU name → highest share). */
export interface MeasureGpu { gpu: string; name?: string; max_memory_share?: number | null }
export function capsFromApi(gpus: ReadonlyArray<MeasureGpu> | null | undefined): Record<string, number> {
	const out: Record<string, number> = { ...GPU_MEMORY_CAP };
	for (const g of gpus ?? []) {
		const max = Number(g.max_memory_share);
		if (g.max_memory_share == null || !Number.isFinite(max)) continue;
		for (const n of [g.gpu, g.name]) if (n) out[norm(n)] = max;
	}
	return out;
}

/** A GPU or site name compared without case, spaces or a vendor word: "AMD Radeon 8060S" and "Radeon 8060S" are one
 *  card (H3: the picker listed it twice, once as the service names it and once as the fleet does). */
const norm = (s: string) => s.toLowerCase().replace(/\b(nvidia|geforce|amd|graphics)\b/g, "").replace(/[^a-z0-9]+/g, "");
const GPU_KEY = /^(gpu|gpu_type|gpu_model|gpu_name|device)$/i;
const SITE_KEY = /^site$/i;
const MEM_KEY = /(^|_)(gpu_)?mem(ory)?(_(util|utili[sz]ation|share|fraction|frac|ratio))?$|gpu_memory/i;

const last = (c: Pick<SetupChoice, "input" | "path">) => (c.path ?? c.input).split(".").pop() ?? "";
export const isGpuChoice = (c: Pick<SetupChoice, "input" | "path">): boolean => GPU_KEY.test(last(c));
export const isSiteChoice = (c: Pick<SetupChoice, "input" | "path">): boolean => SITE_KEY.test(last(c));

/** The GPUs (not CPU) and sites the fleet lists, as the service takes them ("RTX 5080", "GB10", "office"). */
export function fleetOptions(cap: readonly ComputeCapacity[] | null | undefined): { gpus: string[]; sites: string[] } {
	const gpus = new Set<string>(), sites = new Set<string>();
	for (const c of cap ?? []) {
		if (!(c.total > 0)) continue;
		if (/^cpu$/i.test(c.kind.trim())) continue;
		gpus.add(shortKind(c.kind));
		if (c.site) sites.add(c.site);
	}
	return { gpus: [...gpus], sites: [...sites] };
}

/** The values a setting starts with picked. A GPU setting starts with ONE GPU — the one the fleet has most of among the
 *  values offered (the service's first when the fleet read is missing): the rest (GB10, the AMD boxes…) are opt-in, so a
 *  default experiment never fans out across every card (H3: 4 memory shares × 6 GPUs = 24 real tasks). Any other
 *  setting starts with its first six suggestions. */
export function defaultPicks(choice: Pick<SetupChoice, "input" | "path" | "values">, cap?: readonly ComputeCapacity[] | null): string[] {
	if (!isGpuChoice(choice) || choice.values.length < 2) return choice.values.slice(0, 6);
	const total = new Map<string, number>();
	for (const c of cap ?? []) if (c.total > 0 && !/^cpu$/i.test(c.kind.trim())) total.set(norm(shortKind(c.kind)), (total.get(norm(shortKind(c.kind))) ?? 0) + c.total);
	let best = choice.values[0], bestN = total.get(norm(best)) ?? 0;
	for (const v of choice.values) { const n = total.get(norm(v)) ?? 0; if (n > bestN) { best = v; bestN = n; } }
	return [best];
}

/** The service's own values first, then what the fleet lists that they lack (compared without case or spaces). */
export function unionValues(own: readonly string[], extra: readonly string[]): string[] {
	const seen = new Set(own.map(norm));
	return [...own, ...extra.filter((v) => !seen.has(norm(v)) && seen.add(norm(v)))];
}

/** Choices with the GPU and Site settings listing every GPU and site the fleet offers. */
export function withFleetValues(choices: SetupChoice[], cap: readonly ComputeCapacity[] | null | undefined): SetupChoice[] {
	if (!cap?.length) return choices;
	const { gpus, sites } = fleetOptions(cap);
	return choices.map((c) => (isGpuChoice(c) ? { ...c, values: unionValues(c.values, gpus) } : isSiteChoice(c) ? { ...c, values: unionValues(c.values, sites) } : c));
}

export interface Refused { id: string; description: string; gpu: string; share: number; max: number; reason: string }

/** Every leaf of an arm's settings by its last key. */
function leaves(v: unknown, out: Array<[string, unknown]> = [], key = ""): Array<[string, unknown]> {
	if (v && typeof v === "object" && !Array.isArray(v)) { for (const [k, x] of Object.entries(v as Record<string, unknown>)) leaves(x, out, k); }
	else if (key) out.push([key.split(".").pop() ?? key, v]);
	return out;
}

/** The GPU a version asks for ("GB10"), from its settings; null when it sets none. */
export function gpuOfArm(arm: Record<string, unknown>): string | null {
	const { id: _id, description: _d, ...rest } = arm;
	const g = leaves(rest).find(([k]) => GPU_KEY.test(k))?.[1];
	return typeof g === "string" && g.trim() ? g.trim() : null;
}

/** The versions whose GPU would refuse their memory share. */
export function refusedVersions(arms: ReadonlyArray<Record<string, unknown> & { id: string; description?: string }>, fixedGpu = "", caps: Record<string, number> = GPU_MEMORY_CAP): Refused[] {
	const out: Refused[] = [];
	for (const a of arms) {
		const { id, description, ...rest } = a;
		const ls = leaves(rest);
		const gpu = String(ls.find(([k]) => GPU_KEY.test(k))?.[1] ?? fixedGpu ?? "");
		const share = Number(ls.find(([k]) => MEM_KEY.test(k))?.[1]);
		const max = caps[norm(gpu)];
		if (gpu && max != null && Number.isFinite(share) && share > max) {
			out.push({ id, description: String(description ?? id), gpu, share, max, reason: `${gpu} allows at most ${max} memory use, so ${share} is refused` });
		}
	}
	return out;
}

/** One sentence for the form: names the GPU, the ceiling and the refused values. */
export function refusedWords(refused: readonly Refused[]): string | null {
	if (!refused.length) return null;
	const gpus = [...new Set(refused.map((r) => r.gpu))];
	const shares = [...new Set(refused.map((r) => r.share))].sort((a, b) => a - b);
	const maxes = [...new Set(refused.map((r) => r.max))];
	const n = refused.length;
	return `${gpus.join(" and ")} allows at most ${maxes.join(" or ")} memory use, so ${n} version${n === 1 ? "" : "s"} (${shares.join(", ")}) would be refused when run.`;
}

/** "About 4 min a run · 2 waiting ahead of you", from the service's own line; null when it says neither. */
export function estimateWords(s: Pick<ServiceSummary, "typical_s" | "waiting" | "busy" | "capacity" | "eta_s"> | null | undefined, versions: number): string | null {
	if (!s) return null;
	const parts: string[] = [];
	const each = aboutDuration(s.typical_s);
	if (each) parts.push(`${each} a run`);
	if (each && versions > 1 && s.typical_s && (s.capacity ?? 1) > 0) {
		const total = aboutDuration((s.typical_s * versions) / Math.max(1, s.capacity ?? 1));
		if (total) parts.push(`${versions} versions in ${total} at best`);
	}
	if (typeof s.waiting === "number" && s.waiting > 0) parts.push(`${s.waiting} waiting ahead of you`);
	else if (typeof s.busy === "number" && typeof s.capacity === "number" && s.capacity > 0) parts.push(s.busy >= s.capacity ? "all busy now" : "free now");
	return parts.length ? parts.join(" · ") : null;
}
