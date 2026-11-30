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

// Visible boxes (not borderless cells): which box is a column NAME and which is a
// VALUE must be obvious at a glance (2026-11-30, operator: "column and value
// obscure where to put what"). Names sit in a tinted labelled row; each row below
// is labelled "Row N"; empty boxes say what goes in them.
const cell = "w-full min-w-28 rounded-md border px-2 py-1 text-caption text-ink-900 placeholder:text-ink-500 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-400/15 disabled:opacity-60";
const label = "whitespace-nowrap px-2 py-1 text-left text-micro font-medium";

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
			<p className="text-caption text-ink-700">
				<span className="font-medium text-plum-800">Top row: the column names</span> (e.g. city, lat, lon). <span className="font-medium text-ink-900">Each row below: one item</span> — its value under each column.
			</p>
			<div className="max-h-80 overflow-auto rounded-lg border border-ink-200">
				<table className="w-full border-collapse">
					<thead className="sticky top-0 z-10 bg-plum-50">
						<tr>
							<th className={cn(label, "border-b border-plum-200 text-plum-800")} scope="row">Column names</th>
							{cols.map((c, i) => (
								<th key={i} className="border-b border-plum-200 p-1 text-left align-bottom">
									<div className="flex items-center gap-0.5">
										<input value={c} onChange={(e) => setCol(i, e.target.value)} disabled={disabled} placeholder={i === 0 ? "name, e.g. city" : "column name"}
											aria-label={`Column ${i + 1} name`} className={cn(cell, "border-plum-200 bg-card font-mono font-medium")} />
										{cols.length > 1 && !disabled && (
											<button type="button" onClick={() => dropCol(i)} aria-label={`Remove column ${c || i + 1}`} title="Remove this column" className="rounded p-0.5 text-ink-500 hover:bg-plum-100 hover:text-brick-700"><X className="h-3 w-3" /></button>
										)}
									</div>
								</th>
							))}
							<th className="w-8 border-b border-plum-200 p-1">
								{!disabled && <button type="button" onClick={addCol} aria-label="Add a column" title="Add a column" className="rounded p-1 text-plum-700 hover:bg-plum-100"><Plus className="h-3.5 w-3.5" /></button>}
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row, r) => (
							<tr key={r} className="border-b border-ink-100 last:border-0">
								<th scope="row" className={cn(label, "text-ink-600")}>Row {r + 1}</th>
								{cols.map((_, i) => (
									<td key={i} className="p-1">
										<input value={row[i] ?? ""} onChange={(e) => setCell(r, i, e.target.value)} disabled={disabled} placeholder={cols[i]?.trim() ? `${cols[i].trim()} value` : "value"}
											aria-label={`Row ${r + 1}, ${cols[i] || `column ${i + 1}`}`} className={cn(cell, "border-ink-200 bg-card font-mono")} />
									</td>
								))}
								<td className="p-1 text-center">
									{!disabled && <button type="button" onClick={() => dropRow(r)} aria-label={`Remove row ${r + 1}`} title="Remove this row" className="rounded p-0.5 text-ink-500 hover:bg-ink-100 hover:text-brick-700"><X className="h-3 w-3" /></button>}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{!disabled && (
				<div className="flex items-center gap-4">
					<button type="button" onClick={addRow} className="inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:underline">
						<Plus className="h-3.5 w-3.5" />Add row
					</button>
					<button type="button" onClick={addCol} className="inline-flex items-center gap-1 text-caption font-medium text-plum-700 hover:underline">
						<Plus className="h-3.5 w-3.5" />Add column
					</button>
				</div>
			)}
		</div>
	);
}
