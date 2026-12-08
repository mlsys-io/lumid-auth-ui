// DataDialog — add data to an app, and view / edit what it has (2026-11-30).
//
// Operator, on step 2 of building an app from a blank one: "add data can do pop
// up form … what's the plan when there's no prior app? need guidance for new
// data. also how to connect to our own Data Warehouse? initialize from there?
// … in non-init scenarios, how to view and edit data?"
//
// AddDataDialog says what data is for, then offers four ways in:
//   - Data Warehouse: pick a table in one of Lumid's warehouses. LINK it (the
//     default — workflows read it where it lives; nothing is copied; the
//     warehouse's rule is that data never moves by default) or COPY a sample of
//     up to 1,000 rows into the app (small reference tables).
//   - One of your apps: copy one of its data files.
//   - Upload a file: JSON / JSONL / CSV up to 256 KB.
//   - Describe it: not sure yet — the chat asks what the workflows will read
//     and drafts it with you (pre-filled; you press send).
// DataEntryDialog shows one entry: a preview of its file (as Studio last saved
// it, identity GET /me/apps/:app/data-file) or of the linked table (a live
// capped sample), its description (editable), edit a small file in place or
// replace it, and remove the entry.

import { useEffect, useMemo, useRef, useState } from "react";
import { Copy as CopyIcon, Database, FilePlus2, FileUp, MessagesSquare, Pencil, Plus, Trash2, Warehouse } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChoiceCard, Field, FormDialog, FormFooter, fieldCls } from "@/components/ui/form-dialog";
import { me, type MeDatasetFileRef } from "@/api/me";
import { LAKE_INSTANCES, instanceById, lake, type SchemaEntry, type TableEntry } from "@/api/dataLake";
import { useAppGraph } from "@/hooks/useAppGraph";
import { addData, dataIdFrom, removeData, updateData, type DataEntry } from "@/lib/app-spec";
import { appTitle } from "@/components/workflow/AppCard";
import RowsEditor, { blankTable, parseTable, tableProblem, tableText, type Table } from "@/components/research/RowsEditor";
import { cn } from "@/lib/utils";

const MAX_BYTES = 256 * 1024;
/** Files saved from this page moments ago, by "<app>:<path>" — shown while the write applies. */
const justSaved = new Map<string, string>();
const DATA_EXT = /\.(json|jsonl|csv)$/i;
export const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);
const bytesOf = (s: string) => new Blob([s]).size;

/** "warehouse:<instance>/<schema>.<table>" → its parts. Wildcards (2026-11-30):
 *  "<schema>.*" = every table in a schema, "*" = the whole warehouse. */
export function warehouseRef(source?: string): { instance: string; schema: string; table: string } | null {
	const all = /^warehouse:([a-z0-9-]+)\/\*$/.exec(source ?? "");
	if (all) return { instance: all[1], schema: "*", table: "*" };
	const m = /^warehouse:([a-z0-9-]+)\/([^.]+)\.(.+)$/.exec(source ?? "");
	return m ? { instance: m[1], schema: m[2], table: m[3] } : null;
}

/** A warehouse ref in words: one table, every table in a schema, or the whole warehouse. */
function whWords(w: { instance: string; schema: string; table: string }): string {
	const inst = instanceById(w.instance)?.label ?? w.instance;
	return w.schema === "*" ? `all of ${inst}` : w.table === "*" ? `${inst} · every table in ${w.schema}` : `${inst} · ${w.schema}.${w.table}`;
}

/** Where an entry's data comes from, in words. */
export function sourceWords(e: DataEntry): string {
	const w = warehouseRef(e.source);
	if (w) return `${whWords(w)} (linked)`;
	const cw = warehouseRef(e.copied_from);
	if (cw) return `sample of ${instanceById(cw.instance)?.label ?? cw.instance} · ${cw.schema}.${cw.table}`;
	if (e.copied_from) return `copied from ${appTitle(e.copied_from.split("/")[0])}`;
	const src = e.source ?? "";
	return src.startsWith("path:") ? src.slice(5) : src || "no source yet";
}

/** Rows → CSV (header from the union of keys, values quoted when needed). */
function toCsv(rows: Record<string, unknown>[]): string {
	const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
	const cell = (v: unknown) => {
		const t = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
		return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
	};
	return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}

/** A small table of rows (first `max`), for previews. */
function RowsTable({ rows, max = 12 }: { rows: Record<string, unknown>[]; max?: number }) {
	const cols = [...new Set(rows.slice(0, max).flatMap((r) => Object.keys(r)))].slice(0, 8);
	if (!rows.length) return <p className="text-micro text-ink-600">No rows.</p>;
	return (
		<div className="max-h-56 overflow-auto rounded-md border border-ink-200">
			<table className="w-full text-micro">
				<thead className="sticky top-0 bg-ink-50 text-ink-700"><tr>{cols.map((c) => <th key={c} className="whitespace-nowrap px-2 py-1 text-left font-medium">{c}</th>)}</tr></thead>
				<tbody>
					{rows.slice(0, max).map((r, i) => (
						<tr key={i} className="border-t border-ink-100">
							{cols.map((c) => <td key={c} className="max-w-[14rem] truncate whitespace-nowrap px-2 py-0.5 font-mono text-ink-800">{r[c] == null ? "" : typeof r[c] === "object" ? JSON.stringify(r[c]) : String(r[c])}</td>)}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** Parse a file's text for a preview: JSON (pretty), JSONL / CSV (rows). */
function parsePreview(path: string, text: string): { rows?: Record<string, unknown>[]; pretty?: string; error?: string } {
	try {
		if (/\.json$/i.test(path)) return { pretty: JSON.stringify(JSON.parse(text), null, 2) };
		if (/\.jsonl$/i.test(path)) return { rows: text.split("\n").filter((l) => l.trim()).slice(0, 50).map((l) => JSON.parse(l)) };
		const lines = text.split("\n").filter((l) => l.trim());
		const head = lines[0]?.split(",") ?? [];
		return { rows: lines.slice(1, 51).map((l) => Object.fromEntries(l.split(",").map((v, i) => [head[i] ?? `col${i + 1}`, v]))) };
	} catch (e) {
		return { error: `Couldn't read it as ${path.split(".").pop()?.toUpperCase()}: ${String((e as Error).message).split("\n")[0]}` };
	}
}

/** True when a data file holds no rows yet (an empty list, a CSV with only its header, blank). */
export function isEmptyData(path: string, text: string): boolean {
	const t = text.trim();
	if (!t) return true;
	if (/\.json$/i.test(path)) return t === "[]" || t === "{}";
	if (/\.csv$/i.test(path)) return t.split("\n").filter((l) => l.trim()).length <= 1;
	return false;
}

/** What to type when filling a file by hand, per format. */
export function formatHint(path: string): string {
	if (/\.csv$/i.test(path)) return "The first line is the column names; then one row per line, values separated by commas.";
	if (/\.jsonl$/i.test(path)) return "One JSON object per line, e.g. {\"task\": \"9.1\", \"limit_ms\": 2000}.";
	return "A JSON list of rows, e.g. [{\"task\": \"9.1\", \"limit_ms\": 2000}].";
}

type Source = "warehouse" | "app" | "upload" | "type" | "describe";
const SOURCES: Array<{ k: Source; label: string; hint: string; Icon: typeof Database }> = [
	{ k: "warehouse", label: "Data Warehouse", hint: "A table in Lumid's warehouses — link it, or copy a sample", Icon: Warehouse },
	{ k: "app", label: "One of your apps", hint: "Copy a data file another app already has", Icon: CopyIcon },
	{ k: "upload", label: "Upload a file", hint: "JSON, JSONL or CSV from your computer, up to 256 KB", Icon: FileUp },
	{ k: "type", label: "Type it in", hint: "A small table you fill in right here — columns and rows. Leave it empty to fill in later", Icon: FilePlus2 },
	{ k: "describe", label: "Describe it", hint: "Not sure yet — the chat asks what your workflows read and drafts it with you", Icon: MessagesSquare },
];

export function AddDataDialog({ app, taken, onClose, onSaved }: {
	app: string; taken: string[]; onClose: () => void;
	onSaved: (entry: DataEntry) => void;
}) {
	const graph = useAppGraph(app);
	const [how, setHow] = useState<Source>("warehouse");
	const [name, setName] = useState("");
	const [named, setNamed] = useState(false);
	const [description, setDescription] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const id = useMemo(() => dataIdFrom(name || "data", taken), [name, taken]);
	const suggest = (n: string) => { if (!named && n) setName(n.replace(DATA_EXT, "").replace(/[_-]+/g, " ")); };

	// ── Data Warehouse ──
	const [inst, setInst] = useState(LAKE_INSTANCES[0]?.id ?? "");
	const instance = instanceById(inst);
	const [schemas, setSchemas] = useState<SchemaEntry[] | null>(null);
	const [schema, setSchema] = useState("");
	const [tables, setTables] = useState<TableEntry[] | null>(null);
	const [table, setTable] = useState("");
	const [sample, setSample] = useState<Record<string, unknown>[] | null>(null);
	const [mode, setMode] = useState<"link" | "copy">("link");
	const [whError, setWhError] = useState<string | null>(null);
	useEffect(() => {
		if (how !== "warehouse" || !instance) return;
		let live = true;
		setSchemas(null); setSchema(""); setWhError(null);
		lake.schemas(instance.basePath).then((r) => { if (live) setSchemas(r.schemas ?? []); })
			.catch((e) => { if (live) { setSchemas([]); setWhError(`${instance.label} didn't answer (${String((e as Error)?.message ?? e).slice(0, 80)}).`); } });
		return () => { live = false; };
	}, [how, inst]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		setTables(null); setTable(schema === "*" ? "*" : "");
		if (!schema || schema === "*" || !instance) return;
		let live = true;
		lake.tables(instance.basePath, schema).then((r) => { if (live) setTables(r.tables ?? []); }).catch(() => { if (live) setTables([]); });
		return () => { live = false; };
	}, [schema]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		setSample(null);
		if (!table || !instance) return;
		// A wildcard previews what it covers (tables, or schemas) instead of rows.
		if (table === "*") {
			suggest(schema === "*" ? instance.id : schema);
			setMode("link");
			setSample(schema === "*"
				? (schemas ?? []).map((x) => ({ schema: x.schema, tables: x.tables }))
				: (tables ?? []).map((t) => ({ table: t.table })));
			return;
		}
		suggest(table);
		let live = true;
		lake.sample(instance.basePath, schema, table, 5).then((r) => { if (live) setSample(r.rows); }).catch(() => { if (live) setSample([]); });
		return () => { live = false; };
	}, [table]); // eslint-disable-line react-hooks/exhaustive-deps

	// ── One of your apps ──
	const [apps, setApps] = useState<Array<{ name: string }> | null>(null);
	const [fromApp, setFromApp] = useState("");
	const [files, setFiles] = useState<MeDatasetFileRef[] | null>(null);
	const [fromPath, setFromPath] = useState("");
	useEffect(() => {
		if (how !== "app" || apps) return;
		me.listApps().then((r) => setApps((r.apps ?? []).filter((a) => a.name !== app).map((a) => ({ name: a.name })))).catch(() => setApps([]));
	}, [how]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		setFiles(null); setFromPath("");
		if (!fromApp) return;
		let live = true;
		me.appDatasets(fromApp).then((r) => { if (live) setFiles((r.datasets ?? []).flatMap((g) => g.files).filter((f) => DATA_EXT.test(f.name))); })
			.catch(() => { if (live) setFiles([]); });
		return () => { live = false; };
	}, [fromApp]);
	useEffect(() => { if (fromPath) suggest(fromPath.split("/").pop() ?? ""); }, [fromPath]); // eslint-disable-line react-hooks/exhaustive-deps

	// ── Upload ──
	const [upload, setUpload] = useState<{ name: string; content: string } | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	const pickFile = (f: File | undefined) => {
		setError(null);
		if (!f) return;
		if (!DATA_EXT.test(f.name)) { setError("Choose a .json, .jsonl or .csv file."); return; }
		if (f.size > MAX_BYTES) { setError(`That file is ${kb(f.size)}; the limit is 256 KB.`); return; }
		f.text().then((content) => { setUpload({ name: f.name, content }); suggest(f.name); }).catch(() => setError("Couldn't read that file."));
	};

	// ── Type it in: one form, a table (2026-11-30: "why two steps? just use a form") ──
	const [typedTable, setTypedTable] = useState<Table>(blankTable);

	// ── Describe ──
	const [what, setWhat] = useState("");
	const askChat = () => {
		window.dispatchEvent(new CustomEvent("studio:ask", { detail: {
			prompt: `Help me create the data for ${appTitle(app)}${what.trim() ? `: ${what.trim()}` : ""}. Ask me what my workflows will read, propose the fields and a few example rows, and tell me whether it should come from the Data Warehouse, another app, or a file I make.`,
			context: { app },
		} }));
		onClose();
	};

	const save = async (entry: DataEntry, file?: { path: string; content: string }) => {
		if (file) justSaved.set(`${app}:${file.path}`, file.content);
		await graph.save((t) => addData(t, entry), file ? [file] : undefined);
		onSaved(entry);
		toast.success(`Added ${entry.id}`, { description: how === "type" && !typedTable.rows.some((r) => r.some((x) => x.trim())) ? "No rows yet — open it from the Data card to add some." : "Saved with the app; workflows can read it by this name." });
		onClose();
	};

	const submit = async () => {
		setError(null);
		setBusy(true);
		try {
			const desc = description.trim() ? { description: description.trim() } : {};
			if (how === "warehouse") {
				if (!instance || !schema || !table) throw new Error("Pick a warehouse, a schema and a table (or all).");
				const ref = schema === "*" ? `warehouse:${instance.id}/*` : `warehouse:${instance.id}/${schema}.${table}`;
				if (mode === "link" || table === "*") return await save({ id, source: ref, ...desc });
				const r = await lake.sample(instance.basePath, schema, table, 1000);
				let rows = r.rows;
				let csv = toCsv(rows);
				while (bytesOf(csv) > MAX_BYTES && rows.length > 10) { rows = rows.slice(0, Math.floor(rows.length * 0.8)); csv = toCsv(rows); }
				const path = `data/sets/${id}.csv`;
				return await save({ id, source: `path:${path}`, copied_from: ref, ...desc, ...(desc.description ? {} : { description: `${rows.length} rows of ${schema}.${table}` }) }, { path, content: csv });
			}
			if (how === "app") {
				if (!fromApp || !fromPath) throw new Error("Pick an app and one of its files.");
				const f = await me.appDatasetFile(fromApp, fromPath);
				if (f.truncated) throw new Error(`${f.name} is too big to copy here (${kb(f.bytes)}) — download it and upload it instead.`);
				const ext = (fromPath.match(DATA_EXT)?.[1] ?? "json").toLowerCase();
				if (ext === "json") JSON.parse(f.content);
				const path = `data/sets/${id}.${ext}`;
				return await save({ id, source: `path:${path}`, copied_from: `${fromApp}/${fromPath}`, ...desc }, { path, content: f.content });
			}
			if (how === "upload") {
				if (!upload) throw new Error("Choose a file to upload.");
				const ext = (upload.name.match(DATA_EXT)?.[1] ?? "json").toLowerCase();
				if (ext === "json") { try { JSON.parse(upload.content); } catch { throw new Error("That file isn't valid JSON."); } }
				const path = `data/sets/${id}.${ext}`;
				return await save({ id, source: `path:${path}`, ...desc }, { path, content: upload.content });
			}
			if (how === "type") {
				if (!name.trim()) throw new Error("Give it a name first.");
				const why = tableProblem(typedTable);
				if (why) throw new Error(why);
				const path = `data/sets/${id}.csv`;
				return await save({ id, source: `path:${path}`, ...desc }, { path, content: tableText(path, typedTable) });
			}
		} catch (e) {
			setError(String((e as Error)?.message ?? e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<FormDialog size="lg" title={`Add data to ${appTitle(app)}`} busy={busy} onClose={onClose}
			onSubmit={() => { if (how === "describe") askChat(); else void submit(); }}
			description="Data is what your workflows read — the cases, exercises, traces or tables they run on. Where does yours come from?"
			footer={<FormFooter error={error} busy={busy} onCancel={onClose} submit
				action={how === "describe" ? "Ask the chat" : "Add data"} busyAction="Saving…"
				actionIcon={how === "describe" ? <MessagesSquare className="h-3.5 w-3.5" /> : undefined} />}>
			<div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Where the data comes from">
				{SOURCES.map(({ k, label, hint, Icon }, i) => (
					<ChoiceCard key={k} checked={how === k} onPick={() => { setHow(k); setError(null); }} icon={Icon} label={label} hint={hint}
						className={i === SOURCES.length - 1 && SOURCES.length % 2 ? "sm:col-span-2" : undefined} />
				))}
			</div>

			{how === "warehouse" && (
				<>
					<Field label="Table" hint={instance?.blurb}>
						<div className="grid gap-2 sm:grid-cols-3">
							<select value={inst} onChange={(e) => setInst(e.target.value)} className={fieldCls} aria-label="Warehouse">
								{LAKE_INSTANCES.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
							</select>
							<select value={schema} onChange={(e) => setSchema(e.target.value)} className={fieldCls} aria-label="Schema" disabled={!schemas?.length}>
								<option value="">{schemas === null ? "Reading…" : schemas.length ? "Schema…" : "No schemas"}</option>
								{!!schemas?.length && <option value="*">* all schemas (the whole warehouse)</option>}
								{(schemas ?? []).map((s) => <option key={s.schema} value={s.schema}>{s.schema} ({s.tables})</option>)}
							</select>
							<select value={schema === "*" ? "*" : table} onChange={(e) => setTable(e.target.value)} className={fieldCls} aria-label="Table" disabled={schema === "*" || !tables?.length}>
								<option value="">{!schema ? "then a table" : tables === null ? "Reading…" : tables.length ? "Table…" : "No tables"}</option>
								{(schema === "*" || !!tables?.length) && <option value="*">* all tables{schema && schema !== "*" ? ` in ${schema}` : ""}</option>}
								{(tables ?? []).map((t) => <option key={t.table} value={t.table}>{t.table}</option>)}
							</select>
						</div>
					</Field>
					{whError && <p className="text-caption text-ember-700">{whError}</p>}
					{table && (sample === null ? <p className="text-caption text-ink-600">Reading a few rows…</p> : <RowsTable rows={sample} max={table === "*" ? 12 : 5} />)}
					{table === "*" && <p className="text-caption text-ink-600">Linked as a whole — workflows can read {schema === "*" ? "any table in this warehouse" : `any table in ${schema}`}, where it lives. A wildcard can't be copied.</p>}
					{table && table !== "*" && (
						<div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Link or copy">
							<ChoiceCard checked={mode === "link"} onPick={() => setMode("link")} label="Link it" hint="Workflows read the table where it lives; nothing is copied." />
							<ChoiceCard checked={mode === "copy"} onPick={() => setMode("copy")} label="Copy a sample" hint="Up to 1,000 rows, saved into the app." />
						</div>
					)}
				</>
			)}

			{how === "app" && (
				apps !== null && apps.length === 0 ? (
					<p className="rounded-lg bg-ink-50 px-3 py-2 text-caption text-ink-700">You have no other apps yet. Link a table from the Data Warehouse, upload a file, or describe what you need and the chat will help you make it.</p>
				) : (
					<div className="grid gap-3 sm:grid-cols-2">
						<Field label="From app" htmlFor="data-from-app">
							<select id="data-from-app" value={fromApp} onChange={(e) => setFromApp(e.target.value)} className={fieldCls}>
								<option value="">{apps === null ? "Reading your apps…" : "Choose an app…"}</option>
								{(apps ?? []).map((a) => <option key={a.name} value={a.name}>{appTitle(a.name)}</option>)}
							</select>
						</Field>
						<Field label="File" htmlFor="data-from-file">
							<select id="data-from-file" value={fromPath} onChange={(e) => setFromPath(e.target.value)} disabled={!fromApp} className={fieldCls}>
								<option value="">{!fromApp ? "then one of its files" : files === null ? "Reading its data…" : files.length ? "Choose a file…" : "No data files in that app"}</option>
								{(files ?? []).map((f) => <option key={f.path} value={f.path}>{f.path} · {kb(f.bytes)}</option>)}
							</select>
						</Field>
					</div>
				)
			)}

			{how === "upload" && (
				<Field label="File" hint="JSON, JSONL or CSV, up to 256 KB.">
					<div className="flex items-center gap-2">
						<input ref={fileInput} type="file" accept=".json,.jsonl,.csv,application/json,text/csv" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
						<Button type="button" variant="secondary" size="sm" onClick={() => fileInput.current?.click()}><FileUp className="h-3.5 w-3.5" />Choose a file…</Button>
						{upload && <span className="min-w-0 truncate text-caption text-ink-700">{upload.name} · {kb(bytesOf(upload.content))}</span>}
					</div>
				</Field>
			)}

			{how === "type" && (
				<Field label="The table" hint="Name the columns along the top, then one row per line. Saved as a CSV; edit it any time from the Data card.">
					<RowsEditor value={typedTable} onChange={setTypedTable} />
				</Field>
			)}
			{how === "describe" ? (
				<Field label="What is the data?" htmlFor="data-describe" hint="The chat opens with this filled in; you press send. It proposes the fields and a few rows, and where the data should live.">
					<textarea id="data-describe" rows={3} value={what} onChange={(e) => setWhat(e.target.value)} className={cn(fieldCls, "resize-y")}
						placeholder="e.g. the three serving exercises: each with an objective, its latency limits and the workloads to run" />
				</Field>
			) : (
				<div className="grid gap-3 sm:grid-cols-2">
					<Field label="Name" htmlFor="data-name"
						hint={<>Workflows refer to it as <span className="font-mono">{id}</span>{how === "warehouse" && mode === "link" ? "" : <> · saved as <span className="font-mono">data/sets/{id}</span></>}.</>}>
						<input id="data-name" value={name} onChange={(e) => { setNamed(true); setName(e.target.value); }} placeholder="e.g. MLSys exercises" className={fieldCls} />
					</Field>
					<Field label="What's in it" optional htmlFor="data-desc">
						<input id="data-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. 3 exercises with their limits" className={fieldCls} />
					</Field>
				</div>
			)}
		</FormDialog>
	);
}

export function DataEntryDialog({ app, entry, editable, onClose }: { app: string; entry: DataEntry; editable: boolean; onClose: () => void }) {
	const graph = useAppGraph(app);
	const path = entry.source?.startsWith("path:") ? entry.source.slice(5) : null;
	const wh = warehouseRef(entry.source);
	const [file, setFile] = useState<{ content: string; bytes: number; saved_at?: string; from: string } | null | "missing">(null);
	const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
	const [desc, setDesc] = useState(entry.description ?? "");
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	// A flat table is edited as a table (the same form as "Type it in"); anything else as text.
	const [grid, setGrid] = useState<Table | null>(null);
	const startEdit = (content: string, asText = false) => {
		const tb = asText || !path ? null : parseTable(path, content);
		setGrid(tb && !tb.rows.length ? { cols: tb.cols, rows: [tb.cols.map(() => "")] } : tb);
		setDraft(content);
		setEditing(true);
	};
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const replaceInput = useRef<HTMLInputElement>(null);

	useEffect(() => {
		let live = true;
		// A set added moments ago may still be saving (the write applies in a few
		// seconds): show what was just saved rather than "can't be read".
		const fresh = path ? justSaved.get(`${app}:${path}`) : undefined;
		const fallback = () => (fresh != null ? { content: fresh, bytes: bytesOf(fresh), from: "just added" } : "missing" as const);
		if (path) me.appDataFile(app, path).then((f) => { if (live) setFile(f); }).catch(() => { if (live) setFile(fallback()); });
		if (wh) {
			const inst = instanceById(wh.instance);
			// A wildcard link shows what it covers: the warehouse's schemas, or a schema's tables.
			if (inst && wh.schema === "*") lake.schemas(inst.basePath).then((r) => { if (live) setRows((r.schemas ?? []).map((x) => ({ schema: x.schema, tables: x.tables }))); }).catch(() => { if (live) setRows([]); });
			else if (inst && wh.table === "*") lake.tables(inst.basePath, wh.schema).then((r) => { if (live) setRows((r.tables ?? []).map((t) => ({ table: t.table }))); }).catch(() => { if (live) setRows([]); });
			else if (inst) lake.sample(inst.basePath, wh.schema, wh.table, 12).then((r) => { if (live) setRows(r.rows); }).catch(() => { if (live) setRows([]); });
		}
		return () => { live = false; };
	}, [app, path, entry.source]); // eslint-disable-line react-hooks/exhaustive-deps
	const preview = useMemo(() => (path && file && file !== "missing" ? parsePreview(path, file.content) : null), [path, file]);

	const run = async (fn: () => Promise<unknown>, done: string) => {
		setBusy(true); setError(null);
		try { await fn(); toast.success(done); return true; }
		catch (e) { setError(String((e as Error)?.message ?? e)); return false; }
		finally { setBusy(false); }
	};
	const saveContent = async (content: string) => {
		if (!path) return;
		if (bytesOf(content) > MAX_BYTES) { setError("Over 256 KB."); return; }
		if (/\.json$/i.test(path)) { try { JSON.parse(content); } catch (e) { setError(`Not valid JSON: ${String((e as Error).message).split("\n")[0]}`); return; } }
		if (await run(() => graph.save((t) => t, [{ path, content }]), `Saved ${entry.id}`)) {
			setFile({ content, bytes: bytesOf(content), from: "saved", saved_at: new Date().toISOString() });
			setEditing(false);
		}
	};

	const descChanged = editable && desc.trim() !== (entry.description ?? "").trim();
	const dirty = descChanged || editing;
	// One Save for both edits (the description and the file), in one spec edit.
	const saveAll = async () => {
		let files: { path: string; content: string }[] | undefined;
		let text = draft;
		if (editing && path && grid) {
			const why = tableProblem(grid);
			if (why) { setError(why); return; }
			text = tableText(path, grid);
		}
		if (editing && path) {
			if (bytesOf(text) > MAX_BYTES) { setError("Over 256 KB."); return; }
			if (/\.json$/i.test(path)) { try { JSON.parse(text); } catch (e) { setError(`Not valid JSON: ${String((e as Error).message).split("\n")[0]}`); return; } }
			files = [{ path, content: text }];
		}
		if (await run(() => graph.save((t) => (descChanged ? updateData(t, entry.id, { description: desc.trim() }) : t), files), `Saved ${entry.id}`)) {
			if (files) { setFile({ content: text, bytes: bytesOf(text), from: "saved", saved_at: new Date().toISOString() }); setEditing(false); }
		}
	};
	const canEditFile = editable && !!path && !!file && file !== "missing" && bytesOf(file.content) <= 64 * 1024;

	return (
		<FormDialog size="xl" busy={busy} onClose={onClose} onSubmit={() => { if (dirty) void saveAll(); }} label={entry.id}
			title={<span className="inline-flex items-center gap-2"><Database className="h-4 w-4 text-plum-600" aria-hidden /><span className="font-mono text-title">{entry.id}</span></span>}
			description={`${sourceWords(entry)}${file && file !== "missing" ? ` · ${kb(file.bytes)}${file.from === "saved" ? " · as last saved in Studio" : ""}` : ""}`}
			footer={<FormFooter error={error} busy={busy}
				cancelLabel={dirty ? "Cancel" : "Close"} onCancel={editing ? () => setEditing(false) : onClose}
				action={editable && dirty ? "Save changes" : undefined} submit busyAction="Saving…"
				left={editable && !editing && (
					<Button type="button" variant="ghost" size="sm" className="text-brick-700 hover:bg-brick-50" disabled={busy}
						onClick={() => { if (!window.confirm(`Remove ${entry.id} from this app's data? Workflows that read it will stop finding it.`)) return; void run(() => graph.save((t) => removeData(t, entry.id)), `Removed ${entry.id}`).then((ok) => ok && onClose()); }}>
						<Trash2 className="h-3.5 w-3.5" />Remove
					</Button>
				)} />}>
			<Field label="What's in it" htmlFor="data-entry-desc">
				<input id="data-entry-desc" value={desc} onChange={(e) => setDesc(e.target.value)} disabled={!editable || busy} placeholder="e.g. 3 exercises with their limits" className={fieldCls} />
			</Field>

			<div className="space-y-1.5">
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-meta font-medium text-ink-800">{wh ? "A live sample" : editing ? "Editing the file" : "Contents"}</span>
					{editable && path && !editing && (
						<span className="ml-auto flex items-center gap-2">
							{canEditFile && (
								<Button type="button" variant="secondary" size="sm" onClick={() => startEdit(file.content)}><Pencil className="h-3.5 w-3.5" />Edit</Button>
							)}
							<input ref={replaceInput} type="file" accept=".json,.jsonl,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.text().then((c) => void saveContent(c)); }} />
							<Button type="button" variant="secondary" size="sm" onClick={() => replaceInput.current?.click()} disabled={busy}><FileUp className="h-3.5 w-3.5" />Replace with a file…</Button>
						</span>
					)}
				</div>
				{path && (
					file === null ? <p className="text-caption text-ink-600">Reading the file…</p>
					: file === "missing" ? <p className="text-caption text-ink-700">This file can't be read here yet — it may still be saving (try again in a few seconds), or it was added outside Studio. Workflows still read it.</p>
					: editing ? (
						grid ? (
							<>
								<RowsEditor value={grid} onChange={setGrid} disabled={busy} />
								<button type="button" onClick={() => startEdit(grid ? tableText(path, grid) : draft, true)} className="text-micro text-ink-600 underline-offset-2 hover:text-ink-900 hover:underline">Edit as text instead</button>
							</>
						) : (
							<>
								<textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={16} spellCheck={false} className={cn(fieldCls, "font-mono text-micro")} aria-label="File content" />
								<p className="text-micro text-ink-600">{formatHint(path)}</p>
							</>
						)
					) : isEmptyData(path, file.content) ? (
						<p className="rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-2 text-caption text-ink-700">
							Empty so far{/\.csv$/i.test(path) && file.content.trim() ? <> — columns <span className="font-mono">{file.content.trim()}</span></> : ""}. {editable ? "Press Edit to add rows, or Replace with a file." : "Rows appear here once they're added."}
						</p>
					) : preview?.error ? <p className="text-caption text-ember-700">{preview.error}</p>
					: preview?.rows ? <RowsTable rows={preview.rows} />
					: <pre className="max-h-72 overflow-auto rounded-lg border border-ink-200 bg-ink-50 p-2 text-micro text-ink-800">{(preview?.pretty ?? "").slice(0, 8000)}{(preview?.pretty?.length ?? 0) > 8000 ? "\n…" : ""}</pre>
				)}
				{wh && (rows === null ? <p className="text-caption text-ink-600">Reading a few rows from {instanceById(wh.instance)?.label ?? wh.instance}…</p> : <RowsTable rows={rows} />)}
				{wh && <p className="text-micro text-ink-600">{wh.table === "*"
					? <>Linked: workflows can read {wh.schema === "*" ? "any table in this warehouse" : <>any table in <span className="font-mono">{wh.schema}</span></>}, where it lives. Listed above: what it covers.</>
					: <>Linked: workflows read <span className="font-mono">{wh.schema}.{wh.table}</span> where it lives. This is a live sample of up to 12 rows.</>}</p>}
			</div>
		</FormDialog>
	);
}

/** Which of the app's data a workflow reads (2026-11-30, operator: "there's also
 *  a data section — what's the relationship with the Add data we already have?").
 *  The SAME entries as the app's Data card, ticked per workflow; "+ Add data"
 *  opens the same pop-up, and what it adds is ticked at once. Ids a workflow
 *  names that aren't entries (older specs) stay listed so nothing is dropped. */
export function WorkflowDataPicker({ app, entries, value, onChange, editable = true }: {
	app: string; entries: DataEntry[]; value: string[]; onChange: (ids: string[]) => void; editable?: boolean;
}) {
	const [held, setHeld] = useState<DataEntry[]>([]);
	const [adding, setAdding] = useState(false);
	const all = [...entries, ...held.filter((h) => !entries.some((e) => e.id === h.id))];
	const extra = value.filter((id) => !all.some((e) => e.id === id));
	// Every set can be opened (2026-11-30, operator: "the data added, cannot view").
	const [viewing, setViewing] = useState<DataEntry | null>(null);
	const rows: Array<{ id: string; words: string; entry?: DataEntry }> = [
		...all.map((e) => ({ id: e.id, words: [e.description, sourceWords(e)].filter(Boolean).join(" · "), entry: e })),
		...extra.map((id) => ({ id, words: "named by this workflow; not in the app's data list" })),
	];
	const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
	return (
		<div className="space-y-2">
			<p className="text-caption text-ink-600">
				Which of this app's data it reads{rows.length ? " — one or more, or No data if its steps fetch what they need each run." : ". This app has no data yet: add some, or keep No data if its steps fetch what they need each run."}
			</p>
			{(rows.length > 0 || editable) && (
				<ul className="divide-y divide-ink-100 overflow-hidden rounded-lg border border-ink-200" role="group" aria-label="Data it reads">
					{/* No data is an answer, not a gap (2026-12-01, operator: "should be
					    able to use no data"): a workflow whose steps call a web API needs none. */}
					{editable && (
						<li>
							<label className={cn("flex cursor-pointer items-baseline gap-2.5 px-3 py-2 text-meta", value.length === 0 ? "bg-gold-50/60" : "bg-card hover:bg-ink-50")} data-no-data>
								<input type="checkbox" checked={value.length === 0} onChange={() => { if (value.length) onChange([]); }} className="translate-y-0.5 accent-gold-700" />
								<span className="shrink-0 whitespace-nowrap font-medium text-ink-900">No data</span>
								<span className="min-w-0 truncate text-caption text-ink-600" title="Its steps fetch what they need each run (a web request, an API)">its steps fetch what they need</span>
							</label>
						</li>
					)}
					{rows.map((r) => (
						<li key={r.id}>
							<label className={cn("flex cursor-pointer items-baseline gap-2.5 px-3 py-2 text-meta", value.includes(r.id) ? "bg-gold-50/60" : "bg-card hover:bg-ink-50")}>
								<input type="checkbox" checked={value.includes(r.id)} onChange={() => toggle(r.id)} disabled={!editable} className="translate-y-0.5 accent-gold-700" />
								<Database className="h-3.5 w-3.5 flex-shrink-0 translate-y-0.5 text-lagoon-700" aria-hidden />
								<span className="shrink-0 font-mono text-ink-900">{r.id}</span>
								<span className="min-w-0 truncate text-caption text-ink-600">{r.words}</span>
								{r.entry && (
									<button type="button" onClick={(e) => { e.preventDefault(); setViewing(r.entry!); }} data-view-data
										className="ml-auto flex-shrink-0 rounded-md px-2 py-0.5 text-caption font-medium text-lagoon-700 hover:bg-lagoon-50">View</button>
								)}
							</label>
						</li>
					))}
				</ul>
			)}
			{editable && (
				<button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-lagoon-300 bg-lagoon-50 px-2.5 py-1 text-caption font-medium text-lagoon-800 transition-colors hover:bg-lagoon-100">
					<Plus className="h-3.5 w-3.5" aria-hidden />Add data
				</button>
			)}
			{viewing && <DataEntryDialog app={app} entry={viewing} editable={editable} onClose={() => setViewing(null)} />}
			{adding && <AddDataDialog app={app} taken={rows.map((r) => r.id)} onClose={() => setAdding(false)}
				onSaved={(e) => { setHeld((h) => [...h, e]); onChange([...new Set([...value, e.id])]); }} />}
		</div>
	);
}
