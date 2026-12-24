// Every sandbox run, on /code (operator 2026-12-24). Identity decides whose: a person sees their own, an admin everyone's.
import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { fetchSandboxRuns, fetchSandboxStats } from '@/api/super-admin';
import { Button } from '@/components/ui/button';
import { DataTable, DTd, DTh, DTHead, DTr } from '@/components/ui/data-table';
import { Segmented } from '@/components/ui/segmented';
import { StatTile } from '@/components/ui/stat-tile';
import { plainCause } from '@/lib/activity';
import {
	costWords, durationWords, gpuWordsOfRun, hoursWords, siteName, sizeWordsOfRun, startedByWords, stateWords, typeWordsOfRun,
	type SandboxBucket, type SandboxRunsPage, type SandboxStats, type SandboxWindowKey,
} from '@/lib/sandbox-runs';

const REFRESH_MS = 60_000;

const cause = (e: any) => plainCause(e?.response?.status ? `HTTP ${e.response.status}` : e?.message);

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function Breakdown({ title, rows, name }: { title: string; rows: SandboxBucket[]; name: (b: SandboxBucket) => string }) {
	const [all, setAll] = useState(false);
	const shown = all ? rows : rows.slice(0, 8);
	return (
		<section className="min-w-0 space-y-1.5">
			<h3 className="eyebrow text-ink-600">{title}</h3>
			<DataTable>
				<DTHead>
					<tr><DTh>Name</DTh><DTh align="right">Runs</DTh><DTh align="right">Failed</DTh><DTh align="right">Hours</DTh><DTh align="right">vCPU-h</DTh><DTh align="right">GPU-h</DTh><DTh align="right">Cost</DTh></tr>
				</DTHead>
				<tbody>
					{shown.map((b) => (
						<DTr key={b.key}>
							<DTd className="max-w-[16rem] truncate" title={name(b)}>{name(b)}</DTd>
							<DTd align="right">{b.runs.toLocaleString()}</DTd>
							<DTd align="right" className={b.failed ? 'text-brick-700' : 'text-ink-500'}>{b.failed.toLocaleString()}</DTd>
							<DTd align="right">{hoursWords(b.sandbox_hours)}</DTd>
							<DTd align="right">{hoursWords(b.vcpu_hours)}</DTd>
							<DTd align="right">{hoursWords(b.gpu_hours)}</DTd>
							<DTd align="right">{costWords(b.cost_micro)}</DTd>
						</DTr>
					))}
					{!rows.length && <DTr><DTd colSpan={7} className="text-ink-600">Nothing in this window.</DTd></DTr>}
				</tbody>
			</DataTable>
			{rows.length > 8 && (
				<button type="button" className="text-caption text-gold-700 hover:underline" onClick={() => setAll(!all)}>
					{all ? 'Show fewer' : `Show all ${rows.length}`}
				</button>
			)}
		</section>
	);
}

function Stats() {
	const [data, setData] = useState<SandboxStats | null>(null);
	const [error, setError] = useState('');
	const [key, setKey] = useState<SandboxWindowKey>('24h');
	useEffect(() => {
		const load = () => fetchSandboxStats().then((d) => { setData(d); setError(''); }).catch((e) => setError(cause(e)));
		load();
		const t = window.setInterval(load, REFRESH_MS);
		return () => window.clearInterval(t);
	}, []);
	if (!data) {
		return error
			? <p className="text-caption text-ember-700" data-testid="sandbox-stats-error">Sandbox statistics could not load ({error}). Retrying every minute.</p>
			: <p className="flex items-center gap-2 text-sm italic text-ink-600"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</p>;
	}
	const w = data.windows[key];
	const t = w.total;
	const done = t.ok + t.failed;
	return (
		<div className="space-y-3" data-testid="sandbox-stats">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-sm font-medium text-ink-800">
					{data.all ? 'All sandbox runs' : 'Your sandbox runs'}
					<span className="ml-2 text-micro font-normal text-ink-600">counted by when they were created{error ? ` · refresh failed (${error})` : ''}</span>
				</h2>
				<Segmented size="sm" aria-label="Statistics window" value={key} onChange={setKey}
					options={[{ value: '24h', label: '24 hours' }, { value: '7d', label: '7 days' }, { value: 'all', label: 'All time' }]} />
			</div>
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
				<StatTile label="Runs" value={t.runs} hint={t.running ? `${t.running.toLocaleString()} running` : 'none running'} />
				<StatTile label="Sandbox-hours" value={t.sandbox_hours} format={hoursWords} />
				<StatTile label="vCPU-hours" value={t.vcpu_hours} format={hoursWords} />
				<StatTile label="GPU-hours" value={t.gpu_hours} format={hoursWords} />
				<StatTile label="Cost" value={t.cost_micro} format={costWords} />
			</div>
			<p className="text-meta tabular-nums text-ink-700" data-testid="sandbox-outcomes">
				{t.ok.toLocaleString()} ended normally · <span className={t.failed ? 'text-brick-700' : ''}>{t.failed.toLocaleString()} failed</span>
				{done > 0 && ` (${((100 * t.failed) / done).toFixed(1)}% of finished)`}
				{w.start_p50_ms != null && ` · time to start: ${(w.start_p50_ms / 1000).toFixed(1)} s median, ${((w.start_p95_ms ?? 0) / 1000).toFixed(1)} s at the 95th percentile`}
			</p>
			<div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
				<Breakdown title="By what started them" rows={w.by_started} name={(b) => startedByWords(b.key)} />
				<Breakdown title="By site" rows={w.by_site} name={(b) => siteName(b.key)} />
				<Breakdown title="By server" rows={w.by_server} name={(b) => { const [s, ...h] = b.key.split('/'); return `${siteName(s)} · ${h.join('/')}`; }} />
				{data.all && <Breakdown title="By person" rows={w.by_person ?? []} name={(b) => b.label ?? b.key} />}
			</div>
		</div>
	);
}

function Runs() {
	// The cursors of the pages before this one; the last is the page shown ('' = newest).
	const [trail, setTrail] = useState<string[]>(['']);
	const [page, setPage] = useState<SandboxRunsPage | null>(null);
	const [error, setError] = useState('');
	const [loading, setLoading] = useState(true);
	const cursor = trail[trail.length - 1];
	const load = useCallback(() => {
		setLoading(true);
		return fetchSandboxRuns(cursor)
			.then((p) => { setPage(p); setError(''); })
			.catch((e) => setError(cause(e)))
			.finally(() => setLoading(false));
	}, [cursor]);
	useEffect(() => {
		load();
		if (cursor) return; // only the newest page changes under the reader
		const t = window.setInterval(load, REFRESH_MS);
		return () => window.clearInterval(t);
	}, [load, cursor]);
	const cols = page?.all ? 10 : 9;
	return (
		<section className="space-y-1.5" data-testid="sandbox-runs">
			<h3 className="eyebrow text-ink-600">Runs, newest first</h3>
			{error && <p className="text-caption text-ember-700" data-testid="sandbox-runs-error">Runs could not load ({error}).</p>}
			<DataTable>
				<DTHead>
					<tr>
						<DTh>When</DTh>{page?.all && <DTh>Who</DTh>}<DTh>Started by</DTh><DTh>Type</DTh><DTh>Size</DTh><DTh>Where</DTh>
						<DTh align="right">Duration</DTh><DTh>State</DTh><DTh align="right">Cost</DTh><DTh>Sandbox</DTh>
					</tr>
				</DTHead>
				<tbody>
					{page?.runs.map((r) => (
						<DTr key={r.id} data-testid="sandbox-run">
							<DTd className="whitespace-nowrap" title={new Date(r.created_at).toLocaleString()}>{when(r.created_at)}</DTd>
							{page.all && (
								<DTd className="max-w-[14rem] truncate" title={r.who || r.account_id}>
									{r.who || <span className="text-ink-500">Not attributed<span className="block truncate text-nano">{r.account_id?.replace(/^acct_/, '')}</span></span>}
								</DTd>
							)}
							<DTd>
								{startedByWords(r.started_by)}
								{(r.job || r.app) && <span className="block max-w-[14rem] truncate text-nano text-ink-600">{r.job || r.app}</span>}
							</DTd>
							<DTd className="whitespace-nowrap">{typeWordsOfRun(r)}{r.gpu_cards > 0 && <span className="block text-nano text-ink-600">{gpuWordsOfRun(r)}</span>}</DTd>
							<DTd className="whitespace-nowrap">{sizeWordsOfRun(r)}<span className="block text-nano text-ink-600">{r.template}</span></DTd>
							<DTd className="whitespace-nowrap">{siteName(r.site)}{r.server && <span className="block text-nano text-ink-600">{r.server}</span>}</DTd>
							<DTd align="right" className="whitespace-nowrap">{durationWords(r.seconds)}</DTd>
							<DTd className={r.outcome === 'failed' ? 'text-brick-700' : r.outcome === 'running' ? 'text-lagoon-700' : ''}>{stateWords(r)}</DTd>
							<DTd align="right">{costWords(r.cost_micro)}</DTd>
							<DTd><span className="font-mono text-nano text-ink-600" title={r.id}>…{r.id.slice(-8)}</span></DTd>
						</DTr>
					))}
					{page && !page.runs.length && <DTr><DTd colSpan={cols} className="text-ink-600">No sandbox runs yet.</DTd></DTr>}
					{!page && !error && <DTr><DTd colSpan={cols} className="text-ink-600">Loading…</DTd></DTr>}
				</tbody>
			</DataTable>
			<div className="flex items-center justify-end gap-2">
				<span className="text-caption tabular-nums text-ink-600">Page {trail.length}</span>
				<Button variant="secondary" size="sm" disabled={trail.length === 1 || loading} onClick={() => setTrail(trail.slice(0, -1))}>Newer</Button>
				<Button variant="secondary" size="sm" disabled={!page?.next || loading} onClick={() => page?.next && setTrail([...trail, page.next])}>Older</Button>
			</div>
		</section>
	);
}

export default function SandboxRunsSection() {
	return (
		<div className="space-y-4">
			<Stats />
			<Runs />
		</div>
	);
}
