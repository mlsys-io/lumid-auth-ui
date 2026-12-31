// The Sandboxes page's list: what each box runs on, and its search, filters and column order. The whole list is already
// in the browser (the page merges several sources), so all of this is done here.

export type ShellType = 'CPU' | 'GPU';

export interface ListRow {
	key: string;
	site: string;
	name: string;
	state: string;
	/** null = the source does not say. */
	type: ShellType | null;
	/** "2 × RTX 5090", a slice's name, or '' */
	gpuText: string;
	connect: string | null;
	owner: string | null;
	expiresAt: number | null;
	/** Anything else the row shows, for search (pod, machine, size line, ports). */
	more: (string | null | undefined)[];
}

/** Cards and model in words; model '' = not known, cards 0 = how many is not known. */
export function cardWords(cards: number, model: string): string {
	const m = model.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '');
	if (!cards) return m;
	const n = Number.isInteger(Math.round(cards * 100) / 100) ? `${Math.round(cards)}` : cards.toFixed(2);
	return m ? `${n} × ${m}` : `${n} card${cards > 1 ? 's' : ''}`;
}

export type ListSort = 'site' | 'name' | 'type' | 'state' | 'connect' | 'owner' | 'expires';

export interface ListQuery {
	q: string;
	type: '' | ShellType;
	state: string; // lowercased; '' = any
	site: string;
	sort: ListSort | null; // null = the page's own order
	dir: 'asc' | 'desc';
}

export const NO_QUERY: ListQuery = { q: '', type: '', state: '', site: '', sort: null, dir: 'asc' };

/** A click on a header: ascending, then descending, then back to the page's own order. */
export function nextSort(q: ListQuery, key: ListSort): ListQuery {
	if (q.sort !== key) return { ...q, sort: key, dir: 'asc' };
	return q.dir === 'asc' ? { ...q, dir: 'desc' } : { ...q, sort: null, dir: 'asc' };
}

const VALUE: Record<ListSort, (r: ListRow) => string | number | null> = {
	site: (r) => r.site,
	name: (r) => r.name.toLowerCase(),
	type: (r) => (r.type ? `${r.type} ${r.gpuText}`.toLowerCase() : null),
	state: (r) => r.state.toLowerCase(),
	connect: (r) => r.connect,
	owner: (r) => (r.owner ?? 'you').toLowerCase(),
	expires: (r) => r.expiresAt,
};

/** The rows to show, as indexes into `rows`. A row without the sorted value goes last either way; ties go by key. */
export function listView(rows: ListRow[], q: ListQuery): number[] {
	const needle = q.q.trim().toLowerCase();
	const out = rows.map((_, i) => i).filter((i) => {
		const r = rows[i];
		if (q.type && r.type !== q.type) return false;
		if (q.state && r.state.toLowerCase() !== q.state) return false;
		if (q.site && r.site !== q.site) return false;
		if (!needle) return true;
		return [r.name, r.site, r.state, r.type, r.gpuText, r.connect, r.owner ?? 'you', ...r.more]
			.some((f) => f?.toLowerCase().includes(needle));
	});
	if (!q.sort) return out;
	const value = VALUE[q.sort];
	const sign = q.dir === 'asc' ? 1 : -1;
	return out.sort((a, b) => {
		const x = value(rows[a]), y = value(rows[b]);
		if (x !== y) {
			if (x == null) return 1;
			if (y == null) return -1;
			return (x < y ? -1 : 1) * sign;
		}
		return rows[a].key < rows[b].key ? -1 : rows[a].key > rows[b].key ? 1 : 0;
	});
}
