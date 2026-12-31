import apiClient from './client';
import type { DataResponse } from './types';

// Canonical scope shape is `<service>:<level>` where level is
// `read` / `write` / `admin`, plus the special `*` for global admin
// and `<service>:*` (treated as service-wide admin).
//
// Legacy flat QuantArena scopes (`read` / `trading` / `strategy` /
// `admin` / `*`) still parse correctly on the backend — existing
// tokens keep working — but new tokens should always be minted with
// the namespaced shape so the access matrix lights up.
export type Scope = string;

// Level ladder used by the picker + gate. Keep in sync with the
// backend's levelRank() in admin_users.go.
export type ScopeLevel = 'none' | 'read' | 'write' | 'admin';

export const SCOPE_SERVICES = [
	'lumid',
	'qa',
	'runmesh',
	'lumilake',
	'flowmesh',
	'xpcloud',
] as const;
export type ScopeService = (typeof SCOPE_SERVICES)[number];

export interface PATInfo {
	id: number;
	name: string;
	token_prefix: string;
	scopes: Scope[];
	status: 'active' | 'revoked' | 'expired';
	last_used_at: number;
	expires_at: number;
	revoked_at: number;
	create_time: number;
	/** "native" | "claude_code" | … — how the token was minted (identity 2026-12). */
	source?: string;
}

export interface MintPATResponse extends PATInfo {
	token: string; // cleartext — shown once
	/** "claude_code" for that preset. */
	source?: string;
}

export interface PATAccessLogEntry {
	timestamp: number;
	source: string;
	method: string;
	path: string;
	status: number;
	duration_ms: number;
	ip: string;
	user_agent: string;
}

export async function mintPAT(payload: {
	name: string;
	scopes?: Scope[];
	ttl_days?: number;
	/** Server-side recipe; "claude_code" mints mcp + xp:git for 90 days (scopes and ttl are then ignored). */
	preset?: 'claude_code';
}): Promise<MintPATResponse> {
	const r = await apiClient.post<DataResponse<MintPATResponse>>(
		'/api/v1/identity/personal-access-tokens',
		payload,
	);
	return r.data.data;
}

// ---- a terminal that typed /lumid:login ----

export interface TerminalSignIn { machine: string; state: 'pending' | 'approved' | 'denied'; started_at: string; expires_in: number }

export async function getTerminalSignIn(code: string): Promise<TerminalSignIn> {
	const r = await apiClient.get<DataResponse<TerminalSignIn>>(`/api/v1/identity/claude-code/login/${encodeURIComponent(code)}`);
	return r.data.data;
}

/** The answer. The token goes to the terminal, never through this page. */
export async function answerTerminalSignIn(code: string, approve: boolean): Promise<void> {
	await apiClient.post(`/api/v1/identity/claude-code/login/${encodeURIComponent(code)}`, { approve });
}

export async function listPATs(): Promise<PATInfo[]> {
	const r = await apiClient.get<DataResponse<{ tokens: PATInfo[] }>>(
		'/api/v1/identity/personal-access-tokens',
	);
	return r.data.data?.tokens ?? [];
}

export async function revokePAT(patId: number): Promise<void> {
	await apiClient.delete(`/api/v1/identity/personal-access-tokens/${patId}`);
}

export async function getPATAccessLog(patId: number): Promise<PATAccessLogEntry[]> {
	const r = await apiClient.get<DataResponse<{ entries: PATAccessLogEntry[] }>>(
		`/api/v1/identity/personal-access-tokens/${patId}/access-log`,
	);
	return r.data.data?.entries ?? [];
}

// Scope preset metadata — drives the mint dialog's quick-pick row.
// Scopes use the canonical `<svc>:<level>` shape so the resulting
// token lights up the access matrix correctly.
//
// `requires` signals the minimum matrix level the user needs on each
// referenced service; the picker disables presets the caller can't
// actually mint (backend will 403 anyway, but the UI should not offer
// a choice that's known to fail).
export interface ScopePreset {
	id: 'claude_code' | 'readonly' | 'trading_bot' | 'claude_proxy' | 'full' | 'custom';
	label: string;
	description: string;
	scopes: Scope[];
	/** { service: minLevel } — all must be satisfied by the caller. */
	requires: Partial<Record<ScopeService | '*', ScopeLevel>>;
	/**
	 * When set, `scopes` is REBUILT from the server's service list at this level rather than
	 * used as written. A preset that enumerates services is a second copy of a list the server
	 * already owns, and it went stale the moment `findata` was added.
	 */
	fromServices?: ScopeLevel;
	/** Made by the server's own recipe of this name: it sets the scopes, the days until it ends, and what the token is for. */
	recipe?: { name: 'claude_code'; days: number };
}

/**
 * The scopes a preset actually grants, given what the server says exists.
 *
 * Falls back to the preset's literal list when the fetch has not landed, so the dialog is never
 * empty — but once it has, the server's list wins.
 */
export function presetScopes(p: ScopePreset, g: GrantableScopes | null): Scope[] {
	if (!p.fromServices || !g?.services?.length) return p.scopes;
	return g.services.map((s) => `${s}:${p.fromServices}` as Scope);
}

export const SCOPE_PRESETS: ScopePreset[] = [
	{
		id: 'claude_code',
		label: 'Claude Code',
		description: 'The Lumid plugin and tools in Claude Code, and git on xp.io. Lasts 90 days.',
		scopes: ['mcp', 'xp:git'] as Scope[],
		requires: {},
		recipe: { name: 'claude_code', days: 90 },
	},
	{
		id: 'readonly',
		label: 'Read-only',
		description: 'Observe every service you have access to. No writes.',
		// Filled from the SERVER's service list at render time — see presetScopes().
		// Mapping the local mirror here is what kept `findata:read` out of this
		// preset for three weeks after identity started offering the service.
		scopes: SCOPE_SERVICES.map((s) => `${s}:read`),
		requires: { lumid: 'read' },
		fromServices: 'read',
	},
	{
		id: 'trading_bot',
		label: 'Trading bot',
		description: 'QuantArena read + trade. Typical for LLM trading bots.',
		scopes: ['qa:write'],
		requires: { qa: 'write' },
	},
	{
		id: 'claude_proxy',
		label: 'Claude proxy',
		description:
			'Models only: run Claude on the shared accounts at lum.id/claude. It cannot use the Lumid plugin or tools.',
		scopes: ['claude:proxy'],
		requires: {},
	},
	{
		id: 'full',
		label: 'Full access',
		description:
			'Admin-everywhere (global wildcard). Admins only — scoped to the calling user.',
		scopes: ['*'],
		requires: { '*': 'admin' },
	},
];

// ---- grantable-scopes ----

export interface GrantablePool {
	id: string;
	name: string;
	is_primary: boolean;
}

/**
 * A capability tag this caller may mint, as the SERVER describes it.
 *
 * Capability scopes cannot be derived client-side: identity's parseScope splits on the FIRST
 * colon, so `flowmesh:workflows:write` can never come out of the service x level matrix — it has
 * to be an explicit control. The list of those controls used to be a hardcoded pair in
 * tokens.tsx, which fell thirteen entries behind identity's allowlist and left
 * `flowmesh:workflows:write` — the scope a token needs to run a job end to end — impossible to
 * ask for. It is served now, already filtered by canGrant, so the page cannot offer something
 * the mint would refuse and cannot fall behind again.
 */
export interface GrantableCapability {
	scope: string;
	label: string;
	desc: string;
}

export interface GrantableScopes {
	role: 'user' | 'admin';
	services: ScopeService[];
	matrix: Record<ScopeService, ScopeLevel>;
	can_wildcard: boolean;
	/** Absent when talking to an identity older than 2026-09-15; see CAP_SCOPES_FALLBACK. */
	capabilities?: GrantableCapability[];
	// The caller's own Claude pool memberships — each is grantable as a
	// `claude-pool:<id>` scope (see identity's isClaudePoolScope). Absent /
	// empty for a user in only their primary pool with nothing else to pick.
	claude_pools?: GrantablePool[];
}

export async function getGrantableScopes(): Promise<GrantableScopes> {
	const r = await apiClient.get<DataResponse<GrantableScopes>>(
		'/api/v1/identity/grantable-scopes',
	);
	return r.data.data;
}

// Level rank — matches backend levelRank(). Used by the picker to
// decide whether a preset / individual scope is grantable.
const LEVEL_RANK: Record<ScopeLevel, number> = {
	none: 0,
	read: 1,
	write: 2,
	admin: 3,
};

export function levelSatisfies(have: ScopeLevel, want: ScopeLevel): boolean {
	return LEVEL_RANK[have] >= LEVEL_RANK[want];
}

/** Is the given preset grantable given the caller's current matrix row? */
export function canGrantPreset(p: ScopePreset, g: GrantableScopes): boolean {
	for (const [svc, want] of Object.entries(p.requires)) {
		if (svc === '*') {
			if (!g.can_wildcard) return false;
			continue;
		}
		const have = g.matrix[svc as ScopeService] ?? 'none';
		if (!levelSatisfies(have, want as ScopeLevel)) return false;
	}
	return true;
}
