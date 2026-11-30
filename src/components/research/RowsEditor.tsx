// RowsEditor — type a small data set as a table (2026-11-30, operator: "the data
// edit, why two steps? you may just use a form"). Columns across the top (their
// names are editable), one row per line, + Add row / + Add column, × to remove.
// Used by Add data ("Type it in") and a data entry's Edit, so adding and editing
// are the same form. Files that aren't a flat table (nested JSON) keep the text
// editor — parseTable says so.

import { Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";

import { blankTable, type Table } from "@/lib/data-table";
export { blankTable, parseTable, tableProblem, tableText, type Table } from "@/lib/data-table";

const cell = "w-full min-w-24 rounded-md border border-transparent bg-transparent px-2 py-1 text-caption text-ink-900 placeholder:text-ink-400 hover:border-ink-200 focus:border-gold-400 focus:bg-card focus:outline-none focus:ring-2 focus:ring-gold-400/15";

export default function RowsEditor({ value, onChange, disabled }: { value: Table; onChange: (t: Table) => void; disabled?: boolean }) {
	const { cols, rows } = value;
	const setCol = (i: number, v: string) => onChange({ cols: cols.map((c, j) => (j === i ? v : c)), rows });
	const setCell = (r: number, i: number, v: string) => onChange({ cols, rows: rows.map((row, k) => (k === r ? row.map((x, j) => (j === i ? v : x)) : row)) });
	const addRow = () => onChange({ cols, rows: [...rows, cols.map(() => "")] });
	const addCol = () => onChange({ cols: [...cols, ""], rows: rows.map((r) => [...r, ""]) });
	const dropRow = (r: number) => onChange({ cols, rows: rows.filter((_, k) => k !== r) });
	const dropCol = (i: number) => onChange({ cols: cols.filter((_, j) => j !== i), rows: rows.map((r) => r.filter((_, j) => j !== i)) });
	return (
		<div className="space-y-2" data-rows-editor>
			<div className="max-h-80 overflow-auto rounded-lg border border-ink-200">
				<table className="w-full border-collapse">
					<thead className="sticky top-0 z-10 bg-ink-50">
						<tr>
							{cols.map((c, i) => (
								<th key={i} className="border-b border-ink-200 p-1 text-left align-bottom">
									<div className="flex items-center gap-0.5">
										<input value={c} onChange={(e) => setCol(i, e.target.value)} disabled={disabled} placeholder={`column ${i + 1}`}
											aria-label={`Column ${i + 1} name`} className={cn(cell, "font-mono font-medium")} />
										{cols.length > 1 && !disabled && (
											<button type="button" onClick={() => dropCol(i)} aria-label={`Remove column ${c || i + 1}`} className="rounded p-0.5 text-ink-500 hover:bg-ink-100 hover:text-brick-700"><X className="h-3 w-3" /></button>
										)}
									</div>
								</th>
							))}
							<th className="w-8 border-b border-ink-200 p-1">
								{!disabled && <button type="button" onClick={addCol} aria-label="Add a column" title="Add a column" className="rounded p-1 text-gold-700 hover:bg-gold-50"><Plus className="h-3.5 w-3.5" /></button>}
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row, r) => (
							<tr key={r} className="border-b border-ink-100 last:border-0">
								{cols.map((_, i) => (
									<td key={i} className="p-1">
										<input value={row[i] ?? ""} onChange={(e) => setCell(r, i, e.target.value)} disabled={disabled} aria-label={`Row ${r + 1}, ${cols[i] || `column ${i + 1}`}`} className={cn(cell, "font-mono")} />
									</td>
								))}
								<td className="p-1 text-center">
									{!disabled && <button type="button" onClick={() => dropRow(r)} aria-label={`Remove row ${r + 1}`} className="rounded p-0.5 text-ink-500 hover:bg-ink-100 hover:text-brick-700"><X className="h-3 w-3" /></button>}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{!disabled && (
				<button type="button" onClick={addRow} className="inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline">
					<Plus className="h-3.5 w-3.5" />Add row
				</button>
			)}
		</div>
	);
}
