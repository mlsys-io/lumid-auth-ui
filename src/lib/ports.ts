// Words for the Sandboxes page "Public ports" control: what each site's shared pool has free, and what to do next.
import type { PortInUse, PortPool } from "../api/sandboxes";

/** One site's pool in words: "home: 10 of 16 free", "nus: not available". */
export function poolLine(site: string, pool: PortPool): string {
	if (!pool.enabled) return `${site}: not available`;
	const free = pool.free ?? 0;
	return free === 0 ? `${site}: full (${pool.pool_size ?? 0} in use)` : `${site}: ${free} of ${pool.pool_size ?? 0} free`;
}

/** Button label: free ports at the site the page is on, or why there are none. */
export function portsButtonLabel(site: string, pool: PortPool): string {
	if (!pool.enabled) return "Public ports";
	const free = pool.free ?? 0;
	return free === 0 ? "Public ports · full" : `Public ports · ${free} free`;
}

/** The next action for someone with `running` live sandboxes at sites that publish ports. */
export function portsNextStep(running: number): string {
	return running === 0
		? "You have no running sandbox at a site with public ports. Start one and type the port in the form — or add it here once it is running."
		: "Pick a running sandbox below, type the port your service listens on inside it (Jupyter 8888, a web app 8000…) and an optional label. SSH needs no port.";
}

/** The HTTPS address of a public port (2026-11-29): https://<port>.sbx.lum.id/ — the edge terminates TLS and strips
 *  the lum.id login cookie before the request reaches the box. Only the shared pool has one; null for anything else.
 *  The plain lum.id:<port> address keeps working, and is the only way to a service that does not speak HTTP. */
export function httpsUrl(nodePort: number | null | undefined): string | null {
	const p = Number(nodePort);
	const inPool = (p >= 31501 && p <= 31516) || (p >= 31523 && p <= 31538) || (p >= 31560 && p <= 31575);
	return inPool ? `https://${p}.sbx.lum.id/` : null;
}

/** One taken port in words: yours say what they are, others only that they are taken (admins: whose). */
export function inUseLine(p: PortInUse): string {
	if (p.mine) return `${p.connect} → your ${p.sandbox ?? "sandbox"}:${p.container_port ?? "?"}${p.label ? ` (${p.label})` : ""}`;
	if (p.user) return `${p.connect} → ${p.user}/${p.sandbox ?? "?"}:${p.container_port ?? "?"}${p.label ? ` (${p.label})` : ""}`;
	return `${p.connect} — taken by another sandbox`;
}

/** Why the typed ports would be refused, in words, or null. Mirrors sandbox-control: a NEW port 22 is refused
 *  (SSH goes through the gateway); one that is already published is kept. */
export function portsProblem(typed: string[], kept: number[] = []): string | null {
	const nums = typed.map((t) => t.trim()).filter(Boolean).map(Number);
	if (nums.some((n) => n === 22 && !kept.includes(22)))
		return "Port 22 is not allowed: SSH already works through the SSH gateway — no public port needed. Use ports for web apps, notebooks and databases.";
	const bad = nums.find((n) => !Number.isInteger(n) || n < 1 || n > 65535);
	if (bad !== undefined) return `Port ${bad} is out of range (1–65535).`;
	const dup = nums.find((n, i) => nums.indexOf(n) !== i);
	if (dup !== undefined) return `Port ${dup} is listed twice.`;
	return null;
}
