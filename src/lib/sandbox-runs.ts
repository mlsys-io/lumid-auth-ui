// Every sandbox run on /code: the types of identity's /me/code/sandbox-runs and
// /sandbox-stats, and the words the page shows.

export interface SandboxRun {
	id: string;
	created_at: string;
	started_at: string | null;
	ended_at: string | null;
	state: string;
	end_reason?: string;
	outcome: 'running' | 'ok' | 'failed';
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
}

export interface SandboxRunsPage {
	runs: SandboxRun[];
	next: string;
	all: boolean;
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

export const siteName = (s?: string): string => (s ? siteWords[s] ?? s : 'Not placed');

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
	const cards = Number.isInteger(r.gpu_cards) ? `${r.gpu_cards}` : r.gpu_cards.toFixed(2);
	const model = (r.gpu_model ?? '').replace(/^NVIDIA /, '');
	return model ? `${cards} × ${model}` : `${cards} card${r.gpu_cards > 1 ? 's' : ''}`;
}

/** State and exit in one line. "Ended" says the sandbox closed normally, not that its work succeeded. */
export function stateWords(r: SandboxRun): string {
	const exit = r.exit_code != null ? `exit ${r.exit_code}` : '';
	if (r.job_status) return [r.job_status, exit].filter(Boolean).join(' · ');
	if (r.outcome === 'running') return r.state;
	const why = (r.end_reason ?? '').replace(/_/g, ' ');
	if (r.outcome === 'failed') return why ? `failed: ${why}` : 'failed';
	return why && why !== 'api kill' ? `ended: ${why}` : 'ended';
}
