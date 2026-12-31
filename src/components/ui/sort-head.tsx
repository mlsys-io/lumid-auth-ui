// A column header that sorts: the button inside a <th>. The <th> carries aria-sort (ariaSort).
import { ArrowDown, ArrowUp } from 'lucide-react';

export type SortDir = 'asc' | 'desc';

export const ariaSort = (dir: SortDir | null): 'ascending' | 'descending' | undefined =>
	dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined;

export function SortButton({ dir, onClick, children }: { dir: SortDir | null; onClick: () => void; children: React.ReactNode }) {
	const Icon = dir === 'asc' ? ArrowUp : ArrowDown;
	return (
		<button type="button" onClick={onClick} className="inline-flex items-center gap-1 uppercase tracking-[inherit] hover:text-ink-900">
			{children}
			<Icon aria-hidden className={`h-3 w-3 ${dir ? '' : 'invisible'}`} />
		</button>
	);
}
