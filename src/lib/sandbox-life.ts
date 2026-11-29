// Words for keeping a sandbox longer and for why one is stuck or ended (sandbox-control 2026-11-29: B3 + B5).
// Tested in api/sandboxes.test.ts.
import type { EndedBox, WhyContainer, WhyContainerState } from "../api/sandboxes";

/** The "keep it N more hours from now" choices for one box: inside its maximum, and longer than it already lasts. */
export function extendChoices(gpu: boolean, ttl: { cpu_max_hours: number; gpu_max_hours: number } | undefined,
	expiresAtMs: number | null, now: number = Date.now()): number[] {
	const cap = gpu ? ttl?.gpu_max_hours ?? 24 : ttl?.cpu_max_hours ?? 48;
	return [2, 4, 8, 12, 24, 48].filter((h) => h <= cap && now + h * 3_600_000 > (expiresAtMs ?? 0));
}

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export function ago(ms: number, now: number = Date.now()): string {
	const mins = Math.floor((now - ms) / 60_000);
	if (mins < 1) return "just now";
	if (mins < 60) return `${mins} min ago`;
	const h = Math.floor(mins / 60);
	return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
}

/** One ended box in a line: "dev — reached its time limit · 3 h ago (last state: OOMKilled)". */
export function endedLine(e: EndedBox, now: number = Date.now()): string {
	const last = e.last_state?.reason && !e.why.includes(e.last_state.reason) ? ` (last state: ${e.last_state.reason})` : "";
	return `${e.name} — ${e.why} · ${ago(e.ended_at * 1000, now)}${last}`;
}

function stateWords(s: WhyContainerState): string {
	if (s.state === "running") return "running";
	if (s.state === "waiting") return `waiting${s.reason ? `: ${s.reason}` : ""}`;
	const code = s.exit_code != null ? `, exit ${s.exit_code}` : "";
	return `ended${s.reason ? `: ${s.reason}` : ""}${code}`;
}

/** One container in a line: "sandbox: running · before: ended: OOMKilled, exit 137 · restarted 2×". */
export function containerLine(c: WhyContainer): string {
	const who = c.init ? `setup step ${c.name}` : c.name;
	const parts = [c.now ? stateWords(c.now) : "not started"];
	if (c.before) parts.push(`before: ${stateWords(c.before)}`);
	if (c.restarts) parts.push(`restarted ${c.restarts}×`);
	return `${who}: ${parts.join(" · ")}`;
}

/** "812 MB", "2.3 GB". */
export function sizeWords(bytes: number | null | undefined): string {
	if (!bytes) return "size unknown";
	return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** One saved image in a line: "my-env:v1 · 2.3 GB · saved 3 h ago". */
export function imageLine(im: { repo: string; tags: string[]; size: number | null; pushed_at: string | null }, now: number = Date.now()): string {
	const name = `${im.repo}${im.tags[0] ? `:${im.tags[0]}` : ""}${im.tags.length > 1 ? ` (+${im.tags.length - 1} tags)` : ""}`;
	const when = im.pushed_at ? ` · saved ${ago(Date.parse(im.pushed_at), now)}` : "";
	return `${name} · ${sizeWords(im.size)}${when}`;
}

/** Default image name and tag for saving a box: its name, and today's date. */
export function saveDefaults(box: string, now: Date = new Date()): { image: string; tag: string } {
	const image = box.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^[^a-z]+/, "") || "my-env";
	const tag = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
	return { image, tag };
}
