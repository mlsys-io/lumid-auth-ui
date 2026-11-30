// data-table — a small data set as a table, and back (RowsEditor's pure half).
// Tested in data-table.test.ts.

export interface Table { cols: string[]; rows: string[][] }

export const blankTable = (): Table => ({ cols: ["", ""], rows: [["", ""]] });

/** Split one CSV line, honouring "quoted, cells" and "" escapes. */
function csvCells(line: string): string[] {
	const out: string[] = [];
	let cur = "", q = false;
	for (let i = 0; i < line.length; i++) {
		const c = line[i];
		if (q) {
			if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
			else if (c === '"') q = false;
			else cur += c;
		} else if (c === '"') q = true;
		else if (c === ",") { out.push(cur); cur = ""; }
		else cur += c;
	}
	out.push(cur);
	return out.map((x) => x.trim());
}

const cellText = (v: unknown) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** A file as a table, or null when it isn't a flat one (then edit it as text). */
export function parseTable(path: string, text: string): Table | null {
	const t = text.trim();
	if (/\.csv$/i.test(path)) {
		const lines = t.split(/\r?\n/).filter((l) => l.trim());
		if (!lines.length) return blankTable();
		const cols = csvCells(lines[0]);
		return { cols, rows: lines.slice(1).map((l) => { const c = csvCells(l); return cols.map((_, i) => c[i] ?? ""); }) };
	}
	let list: unknown[];
	try {
		list = /\.jsonl$/i.test(path) ? t.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l)) : t ? JSON.parse(t) : [];
	} catch { return null; }
	if (!Array.isArray(list)) return null;
	if (!list.length) return blankTable();
	if (!list.every((r) => r && typeof r === "object" && !Array.isArray(r) && Object.values(r as object).every((v) => v == null || typeof v !== "object"))) return null;
	const cols = [...new Set(list.flatMap((r) => Object.keys(r as object)))];
	return { cols, rows: list.map((r) => cols.map((c) => cellText((r as Record<string, unknown>)[c]))) };
}

/** A typed cell back to a value: numbers and true/false stay numbers and booleans in JSON. */
const typed = (s: string): unknown => (s === "" ? null : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s === "true" ? true : s === "false" ? false : s);

/** The table as file text, in the file's own format. Blank rows are dropped. */
export function tableText(path: string, tb: Table): string {
	const cols = tb.cols.map((c) => c.trim());
	const rows = tb.rows.filter((r) => r.some((x) => x.trim()));
	if (/\.csv$/i.test(path)) {
		const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
		return [cols.map(q).join(","), ...rows.map((r) => r.map((x) => q(x.trim())).join(","))].join("\n") + "\n";
	}
	const objs = rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, typed((r[i] ?? "").trim())]).filter(([c]) => c)));
	return /\.jsonl$/i.test(path) ? objs.map((o) => JSON.stringify(o)).join("\n") + (objs.length ? "\n" : "") : JSON.stringify(objs, null, 2) + "\n";
}

/** Why the table can't be saved yet, in words (null = fine). */
export function tableProblem(tb: Table): string | null {
	const cols = tb.cols.map((c) => c.trim());
	if (!cols.some(Boolean)) return "Name at least one column.";
	if (cols.some((c) => !c)) return "Every column needs a name (or remove the empty one).";
	const dup = cols.find((c, i) => cols.indexOf(c) !== i);
	return dup ? `Two columns are called "${dup}".` : null;
}

