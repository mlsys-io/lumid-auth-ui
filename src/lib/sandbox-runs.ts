// Every sandbox run on /code: the types of identity's /me/code/sandbox-runs and
// /sandbox-stats, and the words the page shows.

export interface SandboxRun {
	id: string;
	created_at: string;
	started_at: string | null;
	ended_at: string | null;
	state: string;
	end_reason?: string;
	/** waiting: no server had room. The request and its retries are one entry. */
	outcome: 'running' | 'ok' | 'failed' | 'waiting';
	tries?: number;
	wait_seconds?: number; // first try to last
	job_status?: string;
	exit_code?: number;
	account_id?: string; // admins only
	who: string; // email; '' = no person known
	started_by: string;
	job?: string;
	app?: string;
	template: string;
	vcpu: number;
	mem_mib: number;
	gpu_cards: number;
	gpu_model?: string;
	site?: string;
	server?: string;
	seconds: number;
	cost_micro: number;
	start_ms?: number;
	docker?: boolean;
	beside_of?: string; // the sandbox it was started beside, on the same server
	stack?: string;
}

export type SandboxRunsSort = 'created' | 'who' | 'started_by' | 'type' | 'size' | 'where' | 'duration' | 'state' | 'cost' | 'sandbox';

/** What the list is asked for; identity and the broker filter and sort over every run. '' = any / default. */
export interface SandboxRunsQuery {
	sort: SandboxRunsSort;
	order: 'asc' | 'desc';
	type: '' | 'cpu' | 'gpu' | 'docker';
	state: '' | 'running' | 'paused' | 'ok' | 'failed' | 'waiting' | 'never_started';
	site: string;
	started_by: string;
	q: string;
}

export const DEFAULT_RUNS_QUERY: SandboxRunsQuery = { sort: 'created', order: 'desc', type: '', state: '', site: '', started_by: '', q: '' };

const BIG_FIRST: SandboxRunsSort[] = ['created', 'duration', 'cost', 'size'];

/** A header click: flip the column shown, or take a new one in its natural direction. */
export function sortRunsBy(q: SandboxRunsQuery, sort: SandboxRunsSort): SandboxRunsQuery {
	if (q.sort === sort) return { ...q, order: q.order === 'asc' ? 'desc' : 'asc' };
	return { ...q, sort, order: BIG_FIRST.includes(sort) ? 'desc' : 'asc' };
}

export const isFiltered = (q: SandboxRunsQuery): boolean => !!(q.type || q.state || q.site || q.started_by || q.q.trim());

/** The query's params, leaving out what is default. */
export function runsParams(q: SandboxRunsQuery): Record<string, string> {
	const out: Record<string, string> = {};
	if (q.sort !== DEFAULT_RUNS_QUERY.sort || q.order !== DEFAULT_RUNS_QUERY.order) Object.assign(out, { sort: q.sort, order: q.order });
	for (const k of ['type', 'state', 'site', 'started_by'] as const) if (q[k]) out[k] = q[k];
	if (q.q.trim()) out.q = q.q.trim();
	return out;
}

export interface SandboxRunsPage {
	runs: SandboxRun[];
	next: string;
	all: boolean;
	/** Matches and the choices in scope; absent from a backend that cannot filter yet. */
	total?: number;
	facets?: { sites: string[]; started_by: string[] };
}

export interface SandboxBucket {
	key: string;
	label?: string;
	runs: number;
	running: number;
	ok: number;
	failed: number;
	sandbox_hours: number;
	vcpu_hours: number;
	gpu_hours: number;
	cost_micro: number;
}

export interface SandboxWindow {
	/** Sandboxes that never started, in no other figure; absent from an older backend, which counts them in total. */
	never_started?: number;
	/** Requests that waited for room, retries counted once; absent from an older backend. */
	waits?: number;
	wait_tries?: number;
	total: SandboxBucket;
	by_started: SandboxBucket[];
	by_site: SandboxBucket[];
	by_server: SandboxBucket[];
	by_person?: SandboxBucket[];
	start_p50_ms: number | null;
	start_p95_ms: number | null;
}

export type SandboxWindowKey = '24h' | '7d' | 'all';

export interface SandboxStats {
	windows: Record<SandboxWindowKey, SandboxWindow>;
	as_of: string;
	all: boolean;
}

const STARTED_BY: Record<string, string> = {
	job: 'Scheduled job',
	evaluation: 'Evaluation',
	app_session: 'App run',
	app_cycle: 'App cycle',
	chat: 'Chat',
	lumid: 'lum.id (Studio, Claude Code)',
	api_key: 'API key',
	console: 'Web console',
	ssh: 'SSH',
	test: 'Test / benchmark',
	service: 'Platform service',
};

export const startedByWords = (k: string): string => STARTED_BY[k] ?? k;

const siteWords: Record<string, string> = { cloud: 'Cloud', nus: 'NUS', office: 'Office', home: 'Home', 'gpu-office': 'Office GPU', amd: 'AMD' };

export const siteName = (s?: string): string => (s && s !== 'none' ? siteWords[s] ?? s : 'Not placed');

export function durationWords(seconds: number): string {
	if (!seconds || seconds < 0) return '—';
	if (seconds < 60) return `${Math.round(seconds)} s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)} m ${Math.round(seconds % 60)} s`;
	if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} m`;
	return `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h`;
}

export function hoursWords(h: number): string {
	if (!h) return '0';
	if (h < 10) return h.toFixed(2);
	if (h < 1000) return h.toFixed(1);
	return Math.round(h).toLocaleString('en-US');
}

/** Cost in micro-USD. A cost under a cent is not shown as $0.00. */
export function costWords(micro: number): string {
	if (!micro) return '$0';
	const usd = micro / 1e6;
	if (usd < 0.01) return '<$0.01';
	return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function sizeWordsOfRun(r: SandboxRun): string {
	const gib = r.mem_mib / 1024;
	return `${r.vcpu} vCPU · ${Number.isInteger(gib) ? gib : gib.toFixed(1)} GiB`;
}

export const typeWordsOfRun = (r: SandboxRun): 'GPU' | 'CPU' => (r.gpu_cards ? 'GPU' : 'CPU');

/** Cards and model of a GPU run ('' for CPU). A share of one card is a fraction. */
export function gpuWordsOfRun(r: SandboxRun): string {
	if (!r.gpu_cards) return '';
	const cards = Number.isInteger(Math.round(r.gpu_cards * 100) / 100) ? `${Math.round(r.gpu_cards)}` : r.gpu_cards.toFixed(2);
	const model = (r.gpu_model ?? '').replace(/^NVIDIA /, '');
	return model ? `${cards} × ${model}` : `${cards} card${r.gpu_cards > 1 ? 's' : ''}`;
}

/** What the run is part of: a stack, or the sandbox it was started beside ('' for a run on its own). */
export function partOfWords(r: SandboxRun): string {
	if (r.stack) return `stack ${r.stack}`;
	return r.beside_of ? `beside …${r.beside_of.slice(-8)}` : '';
}

/** State and exit in one line. "Ended" says the sandbox closed normally, not that its work succeeded. */
export function stateWords(r: SandboxRun): string {
	const exit = r.exit_code != null ? `exit ${r.exit_code}` : '';
	if (r.outcome === 'waiting') {
		const tries = r.tries ?? 1;
		return tries > 1 ? `waited for room: ${tries} tries over ${durationWords(Math.max(1, r.wait_seconds ?? 0))}` : 'no room';
	}
	if (r.job_status) return [r.job_status, exit].filter(Boolean).join(' · ');
	if (r.outcome === 'running') return r.state;
	const why = (r.end_reason ?? '').replace(/_/g, ' ');
	if (r.outcome === 'failed') return why ? `failed: ${why}` : 'failed';
	return why && why !== 'api kill' ? `ended: ${why}` : 'ended';
}
