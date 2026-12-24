// Every sandbox run, on /code (operator 2026-12-24). Identity decides whose: a person sees their own, an admin everyone's.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { fetchSandboxRuns, fetchSandboxStats } from '@/api/super-admin';
import { Button } from '@/components/ui/button';
import { DataTable, DTd, DTh, DTHead, DTr } from '@/components/ui/data-table';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { ariaSort, SortButton } from '@/components/ui/sort-head';
import { StatTile } from '@/components/ui/stat-tile';
import { plainCause } from '@/lib/activity';
import {
	costWords, DEFAULT_RUNS_QUERY, durationWords, isFiltered, runsParams, sortRunsBy, gpuWordsOfRun, hoursWords, siteName, sizeWordsOfRun, startedByWords, stateWords, typeWordsOfRun,
	type SandboxBucket, type SandboxRunsPage, type SandboxRunsQuery, type SandboxRunsSort, type SandboxStats, type SandboxWindowKey,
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
					<span className="ml-2 text-micro font-normal text-ink-600">{w.never_started != null ? 'sandboxes that started, ' : ''}counted by when they were created{error ? ` · refresh failed (${error})` : ''}</span>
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
				{w.never_started != null && <span data-testid="sandbox-never-started"> · {w.never_started.toLocaleString()} never started (not counted above)</span>}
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

const STATE_CHOICES: [SandboxRunsQuery['state'], string][] = [
	['running', 'Running or starting'], ['paused', 'Paused'], ['ok', 'Ended'], ['failed', 'Failed'], ['never_started', 'Never started'],
];

const selectClass = 'h-8 rounded-md border border-border bg-card px-2 text-meta text-ink-800';

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
	return (
		<select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={selectClass}>
			<option value="">{label}: any</option>
			{options.map(([v, words]) => <option key={v} value={v}>{words}</option>)}
		</select>
	);
}

function Runs() {
	const [query, setQuery] = useState<SandboxRunsQuery>(DEFAULT_RUNS_QUERY);
	// The cursors of the pages before this one; the last is the page shown ('' = the first).
	const [trail, setTrail] = useState<string[]>(['']);
	const [typed, setTyped] = useState('');
	const [page, setPage] = useState<SandboxRunsPage | null>(null);
	const [error, setError] = useState('');
	const [loading, setLoading] = useState(true);
	const cursor = trail[trail.length - 1];
	const asked = useRef(0); // only the answer to the latest request is drawn
	const ask = useCallback((next: SandboxRunsQuery) => { setQuery(next); setTrail(['']); }, []);
	useEffect(() => {
		if (typed === query.q) return;
		const t = window.setTimeout(() => ask({ ...query, q: typed }), 300);
		return () => window.clearTimeout(t);
	}, [typed, query, ask]);
	const load = useCallback(() => {
		const n = ++asked.current;
		setLoading(true);
		return fetchSandboxRuns(cursor, 25, runsParams(query))
			.then((p) => { if (n === asked.current) { setPage(p); setError(''); } })
			.catch((e) => { if (n === asked.current) setError(cause(e)); })
			.finally(() => { if (n === asked.current) setLoading(false); });
	}, [cursor, query]);
	useEffect(() => {
		load();
		if (cursor) return; // only the first page changes under the reader
		const t = window.setInterval(load, REFRESH_MS);
		return () => window.clearInterval(t);
	}, [load, cursor]);
	// An older backend (mid-roll) ignores the params and sends no total: then no controls, unless some are already set.
	const changed = Object.keys(runsParams(query)).length > 0 || typed !== '';
	const can = page?.total !== undefined;
	const cols = page?.all ? 10 : 9;
	const head = (key: SandboxRunsSort, words: string, align?: 'right') => {
		const dir = can && query.sort === key ? query.order : null;
		return (
			<DTh align={align} aria-sort={ariaSort(dir)}>
				{can ? <SortButton dir={dir} onClick={() => ask(sortRunsBy({ ...query, q: typed }, key))}>{words}</SortButton> : words}
			</DTh>
		);
	};
	const set = (part: Partial<SandboxRunsQuery>) => ask({ ...query, q: typed, ...part });
	return (
		<section className="space-y-1.5" data-testid="sandbox-runs">
			<h3 className="eyebrow text-ink-600">Runs</h3>
			{(can || changed) && (
				<div className="flex flex-wrap items-center gap-2" data-testid="sandbox-runs-filters">
					<Input type="search" aria-label="Search runs" value={typed} maxLength={200} onChange={(e) => setTyped(e.target.value)}
						placeholder={page?.all ? 'Search person, job, app, template, server, sandbox id' : 'Search job, app, template, server, sandbox id'}
						className="h-8 w-full sm:w-80 md:text-meta" />
					<Pick label="Type" value={query.type} onChange={(v) => set({ type: v as SandboxRunsQuery['type'] })} options={[['cpu', 'CPU'], ['gpu', 'GPU']]} />
					<Pick label="State" value={query.state} onChange={(v) => set({ state: v as SandboxRunsQuery['state'] })} options={STATE_CHOICES} />
					<Pick label="Site" value={query.site} onChange={(v) => set({ site: v })}
						options={(page?.facets?.sites ?? []).map((s) => [s, siteName(s)])} />
					<Pick label="Started by" value={query.started_by} onChange={(v) => set({ started_by: v })}
						options={(page?.facets?.started_by ?? []).map((s) => [s, startedByWords(s)])} />
					{changed && <Button variant="ghost" size="sm" onClick={() => { setTyped(''); ask(DEFAULT_RUNS_QUERY); }}>Clear</Button>}
					{can && <span className="ml-auto text-caption tabular-nums text-ink-600" data-testid="sandbox-runs-total">{page.total!.toLocaleString()} {isFiltered(query) ? 'matching' : 'runs, never started included'}</span>}
					{page && !can && <span className="text-caption text-ember-700">Filtering is not available right now; showing all runs.</span>}
				</div>
			)}
			{error && <p className="text-caption text-ember-700" data-testid="sandbox-runs-error">Runs could not load ({error}).</p>}
			<DataTable>
				<DTHead>
					<tr>
						{head('created', 'When')}{page?.all && head('who', 'Who')}{head('started_by', 'Started by')}{head('type', 'Type')}
						{head('size', 'Size')}{head('where', 'Where')}{head('duration', 'Duration', 'right')}{head('state', 'State')}
						{head('cost', 'Cost', 'right')}{head('sandbox', 'Sandbox')}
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
					{page && !page.runs.length && <DTr><DTd colSpan={cols} className="text-ink-600">{isFiltered(query) ? 'No runs match.' : 'No sandbox runs yet.'}</DTd></DTr>}
					{!page && !error && <DTr><DTd colSpan={cols} className="text-ink-600">Loading…</DTd></DTr>}
				</tbody>
			</DataTable>
			<div className="flex items-center justify-end gap-2">
				<span className="text-caption tabular-nums text-ink-600">Page {trail.length}</span>
				<Button variant="secondary" size="sm" disabled={trail.length === 1 || loading} onClick={() => setTrail(trail.slice(0, -1))}>Previous</Button>
				<Button variant="secondary" size="sm" disabled={!page?.next || loading} onClick={() => page?.next && setTrail([...trail, page.next])}>Next</Button>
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
