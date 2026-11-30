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
import { Copy as CopyIcon, Database, FileUp, Loader2, MessagesSquare, Pencil, Trash2, Warehouse } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { me, type MeDatasetFileRef } from "@/api/me";
import { LAKE_INSTANCES, instanceById, lake, type SchemaEntry, type TableEntry } from "@/api/dataLake";
import { useAppGraph } from "@/hooks/useAppGraph";
import { addData, dataIdFrom, removeData, updateData, type DataEntry } from "@/lib/app-spec";
import { appTitle } from "@/components/workflow/AppCard";
import { cn } from "@/lib/utils";

const MAX_BYTES = 256 * 1024;
const DATA_EXT = /\.(json|jsonl|csv)$/i;
const inputCls = "w-full rounded-md border border-ink-200 bg-card px-2 py-1.5 text-caption text-ink-900 placeholder:text-ink-500 focus:border-plum-400 focus:outline-none focus:ring-2 focus:ring-plum-400/20 disabled:opacity-50";
export const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);
const bytesOf = (s: string) => new Blob([s]).size;

/** "warehouse:<instance>/<schema>.<table>" → its parts. */
export function warehouseRef(source?: string): { instance: string; schema: string; table: string } | null {
	const m = /^warehouse:([a-z0-9-]+)\/([^.]+)\.(.+)$/.exec(source ?? "");
	return m ? { instance: m[1], schema: m[2], table: m[3] } : null;
}

/** Where an entry's data comes from, in words. */
export function sourceWords(e: DataEntry): string {
	const w = warehouseRef(e.source);
	if (w) return `${instanceById(w.instance)?.label ?? w.instance} · ${w.schema}.${w.table} (linked)`;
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

type Source = "warehouse" | "app" | "upload" | "describe";
const SOURCES: Array<{ k: Source; label: string; hint: string; Icon: typeof Database }> = [
	{ k: "warehouse", label: "Data Warehouse", hint: "A table in Lumid's warehouses — link it, or copy a sample", Icon: Warehouse },
	{ k: "app", label: "One of your apps", hint: "Copy a data file another app already has", Icon: CopyIcon },
	{ k: "upload", label: "Upload a file", hint: "JSON, JSONL or CSV from your computer, up to 256 KB", Icon: FileUp },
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
		setTables(null); setTable("");
		if (!schema || !instance) return;
		let live = true;
		lake.tables(instance.basePath, schema).then((r) => { if (live) setTables(r.tables ?? []); }).catch(() => { if (live) setTables([]); });
		return () => { live = false; };
	}, [schema]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		setSample(null);
		if (!table || !instance) return;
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
		await graph.save((t) => addData(t, entry), file ? [file] : undefined);
		onSaved(entry);
		toast.success(`Added ${entry.id}`, { description: "Saved with the app; workflows can read it by this name." });
		onClose();
	};

	const submit = async () => {
		setError(null);
		setBusy(true);
		try {
			const desc = description.trim() ? { description: description.trim() } : {};
			if (how === "warehouse") {
				if (!instance || !schema || !table) throw new Error("Pick a warehouse, a schema and a table.");
				const ref = `warehouse:${instance.id}/${schema}.${table}`;
				if (mode === "link") return await save({ id, source: ref, ...desc });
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
		} catch (e) {
			setError(String((e as Error)?.message ?? e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
			<DialogContent className="max-w-2xl gap-0 p-0" onInteractOutside={(e) => { if (busy) e.preventDefault(); }}>
				<header className="border-b border-ink-200 px-5 pb-3 pt-5 pr-12">
					<DialogTitle className="font-display text-h3 font-normal text-ink-900">Add data to {appTitle(app)}</DialogTitle>
					<DialogDescription className="mt-1 text-caption text-ink-600">
						Data is what your workflows read — the cases, exercises, traces or tables they run on. Where does yours come from?
					</DialogDescription>
				</header>
				<form className="max-h-[70vh] space-y-3 overflow-y-auto px-5 py-4" onSubmit={(e) => { e.preventDefault(); if (how === "describe") askChat(); else void submit(); }}>
					<div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Where the data comes from">
						{SOURCES.map(({ k, label, hint, Icon }) => (
							<button key={k} type="button" role="radio" aria-checked={how === k} onClick={() => { setHow(k); setError(null); }}
								className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors", how === k ? "border-plum-400 bg-plum-50" : "border-ink-200 hover:border-ink-300 hover:bg-ink-50")}>
								<Icon className={cn("mt-0.5 h-4 w-4 flex-shrink-0", how === k ? "text-plum-700" : "text-ink-600")} aria-hidden />
								<span className="min-w-0"><span className="block text-caption font-medium text-ink-900">{label}</span><span className="block text-micro leading-snug text-ink-600">{hint}</span></span>
							</button>
						))}
					</div>

					{how === "warehouse" && (
						<div className="space-y-2">
							<div className="grid gap-2 sm:grid-cols-3">
								<select value={inst} onChange={(e) => setInst(e.target.value)} className={inputCls} aria-label="Warehouse">
									{LAKE_INSTANCES.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
								</select>
								<select value={schema} onChange={(e) => setSchema(e.target.value)} className={inputCls} aria-label="Schema" disabled={!schemas?.length}>
									<option value="">{schemas === null ? "Reading…" : schemas.length ? "Schema…" : "No schemas"}</option>
									{(schemas ?? []).map((s) => <option key={s.schema} value={s.schema}>{s.schema} ({s.tables})</option>)}
								</select>
								<select value={table} onChange={(e) => setTable(e.target.value)} className={inputCls} aria-label="Table" disabled={!tables?.length}>
									<option value="">{!schema ? "then a table" : tables === null ? "Reading…" : tables.length ? "Table…" : "No tables"}</option>
									{(tables ?? []).map((t) => <option key={t.table} value={t.table}>{t.table}</option>)}
								</select>
							</div>
							{instance?.blurb && <p className="text-micro text-ink-600">{instance.blurb}</p>}
							{whError && <p className="text-micro text-ember-700">{whError}</p>}
							{table && (sample === null ? <p className="text-micro text-ink-600">Reading a few rows…</p> : <RowsTable rows={sample} max={5} />)}
							{table && (
								<div className="flex flex-wrap gap-3 text-caption" role="radiogroup" aria-label="Link or copy">
									<label className="inline-flex items-center gap-1.5"><input type="radio" checked={mode === "link"} onChange={() => setMode("link")} />Link it — workflows read the table where it lives; nothing is copied</label>
									<label className="inline-flex items-center gap-1.5"><input type="radio" checked={mode === "copy"} onChange={() => setMode("copy")} />Copy a sample (up to 1,000 rows) into the app</label>
								</div>
							)}
						</div>
					)}

					{how === "app" && (
						apps !== null && apps.length === 0 ? (
							<p className="rounded-md bg-ink-50 px-3 py-2 text-caption text-ink-700">You have no other apps yet. Link a table from the Data Warehouse, upload a file, or describe what you need and the chat will help you make it.</p>
						) : (
							<div className="grid gap-2 sm:grid-cols-2">
								<select value={fromApp} onChange={(e) => setFromApp(e.target.value)} className={inputCls} aria-label="App to copy from">
									<option value="">{apps === null ? "Reading your apps…" : "Choose an app…"}</option>
									{(apps ?? []).map((a) => <option key={a.name} value={a.name}>{appTitle(a.name)}</option>)}
								</select>
								<select value={fromPath} onChange={(e) => setFromPath(e.target.value)} disabled={!fromApp} className={inputCls} aria-label="File to copy">
									<option value="">{!fromApp ? "then one of its files" : files === null ? "Reading its data…" : files.length ? "Choose a file…" : "No data files in that app"}</option>
									{(files ?? []).map((f) => <option key={f.path} value={f.path}>{f.path} · {kb(f.bytes)}</option>)}
								</select>
							</div>
						)
					)}

					{how === "upload" && (
						<div className="flex items-center gap-2">
							<input ref={fileInput} type="file" accept=".json,.jsonl,.csv,application/json,text/csv" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
							<button type="button" onClick={() => fileInput.current?.click()} className="rounded-md border border-ink-200 bg-card px-2.5 py-1.5 text-caption text-ink-800 hover:bg-ink-100">Choose a file…</button>
							<span className="min-w-0 truncate text-micro text-ink-600">{upload ? `${upload.name} · ${kb(bytesOf(upload.content))}` : "JSON, JSONL or CSV, up to 256 KB"}</span>
						</div>
					)}

					{how === "describe" ? (
						<div className="space-y-1.5">
							<textarea rows={3} value={what} onChange={(e) => setWhat(e.target.value)} className={cn(inputCls, "resize-y")}
								placeholder="e.g. the three serving exercises: each with an objective, its latency limits and the workloads to run" aria-label="What the data is" />
							<p className="text-micro text-ink-600">The chat opens with this filled in; you press send. It proposes the fields and a few rows, and where the data should live.</p>
						</div>
					) : (
						<div className="grid gap-2 sm:grid-cols-2">
							<input value={name} onChange={(e) => { setNamed(true); setName(e.target.value); }} placeholder="Name, e.g. MLSys exercises" className={inputCls} aria-label="Name" />
							<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What's in it (optional)" className={inputCls} aria-label="Description" />
							<p className="text-nano text-ink-600 sm:col-span-2">Workflows refer to it as <span className="font-mono">{id}</span>{how === "warehouse" && mode === "link" ? "" : <> · saved as <span className="font-mono">data/sets/{id}</span></>}.</p>
						</div>
					)}
					{error && <p role="alert" className="text-caption text-brick-700">{error}</p>}
					<div className="flex items-center gap-2 border-t border-ink-100 pt-3">
						<button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-ink-900 px-3 py-1.5 text-caption font-medium text-white hover:bg-ink-800 disabled:opacity-50">
							{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{how === "describe" ? "Ask the chat" : busy ? "Saving…" : "Add data"}
						</button>
						<button type="button" onClick={onClose} disabled={busy} className="text-caption text-ink-600 hover:text-ink-900 hover:underline">Cancel</button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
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
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const replaceInput = useRef<HTMLInputElement>(null);

	useEffect(() => {
		let live = true;
		if (path) me.appDataFile(app, path).then((f) => { if (live) setFile(f); }).catch(() => { if (live) setFile("missing"); });
		if (wh) {
			const inst = instanceById(wh.instance);
			if (inst) lake.sample(inst.basePath, wh.schema, wh.table, 12).then((r) => { if (live) setRows(r.rows); }).catch(() => { if (live) setRows([]); });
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

	return (
		<Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
			<DialogContent className="max-w-3xl gap-0 p-0">
				<header className="border-b border-ink-200 px-5 pb-3 pt-5 pr-12">
					<DialogTitle className="flex items-center gap-2 font-display text-h3 font-normal text-ink-900"><Database className="h-4 w-4 text-plum-600" aria-hidden /><span className="font-mono text-title">{entry.id}</span></DialogTitle>
					<DialogDescription className="mt-1 text-caption text-ink-600">{sourceWords(entry)}{file && file !== "missing" ? ` · ${kb(file.bytes)}${file.from === "saved" ? " · as last saved in Studio" : ""}` : ""}</DialogDescription>
				</header>
				<div className="max-h-[70vh] space-y-3 overflow-y-auto px-5 py-4">
					<div className="flex items-center gap-2">
						<input value={desc} onChange={(e) => setDesc(e.target.value)} disabled={!editable || busy} placeholder="What's in it" className={inputCls} aria-label="Description" />
						{editable && desc !== (entry.description ?? "") && (
							<button type="button" disabled={busy} onClick={() => void run(() => graph.save((t) => updateData(t, entry.id, { description: desc.trim() })), "Description saved")}
								className="flex-shrink-0 rounded-md bg-ink-900 px-2.5 py-1.5 text-micro font-medium text-white hover:bg-ink-800 disabled:opacity-50">Save</button>
						)}
					</div>

					{path && (
						file === null ? <p className="text-caption text-ink-600">Reading the file…</p>
						: file === "missing" ? <p className="text-caption text-ink-700">This file can't be read here yet (it was added outside Studio). Workflows still read it; replace it below to see it here.</p>
						: editing ? (
							<textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={16} spellCheck={false} className={cn(inputCls, "font-mono text-micro")} aria-label="File content" />
						) : preview?.error ? <p className="text-caption text-ember-700">{preview.error}</p>
						: preview?.rows ? <RowsTable rows={preview.rows} />
						: <pre className="max-h-72 overflow-auto rounded-md border border-ink-200 bg-ink-50 p-2 text-micro text-ink-800">{(preview?.pretty ?? "").slice(0, 8000)}{(preview?.pretty?.length ?? 0) > 8000 ? "\n…" : ""}</pre>
					)}
					{wh && (rows === null ? <p className="text-caption text-ink-600">Reading a few rows from {instanceById(wh.instance)?.label ?? wh.instance}…</p> : <RowsTable rows={rows} />)}
					{wh && <p className="text-micro text-ink-600">Linked: workflows read <span className="font-mono">{wh.schema}.{wh.table}</span> where it lives. This preview is a live sample of up to 12 rows.</p>}
					{error && <p role="alert" className="text-caption text-brick-700">{error}</p>}

					{editable && (
						<div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3 text-caption">
							{path && file && file !== "missing" && !editing && bytesOf(file.content) <= 64 * 1024 && (
								<button type="button" onClick={() => { setDraft(file.content); setEditing(true); }} className="inline-flex items-center gap-1 rounded-md border border-ink-200 px-2.5 py-1 hover:bg-ink-50"><Pencil className="h-3 w-3" />Edit</button>
							)}
							{editing && (
								<>
									<button type="button" disabled={busy} onClick={() => void saveContent(draft)} className="inline-flex items-center gap-1 rounded-md bg-ink-900 px-2.5 py-1 font-medium text-white hover:bg-ink-800 disabled:opacity-50">{busy && <Loader2 className="h-3 w-3 animate-spin" />}Save changes</button>
									<button type="button" onClick={() => setEditing(false)} className="text-ink-600 hover:text-ink-900 hover:underline">Cancel</button>
								</>
							)}
							{path && !editing && (
								<>
									<input ref={replaceInput} type="file" accept=".json,.jsonl,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.text().then((c) => void saveContent(c)); }} />
									<button type="button" onClick={() => replaceInput.current?.click()} className="inline-flex items-center gap-1 rounded-md border border-ink-200 px-2.5 py-1 hover:bg-ink-50"><FileUp className="h-3 w-3" />Replace with a file…</button>
								</>
							)}
							{!editing && (
								<button type="button" disabled={busy} onClick={() => { if (!window.confirm(`Remove ${entry.id} from this app's data? Workflows that read it will stop finding it.`)) return; void run(() => graph.save((t) => removeData(t, entry.id)), `Removed ${entry.id}`).then((ok) => ok && onClose()); }}
									className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-brick-700 hover:bg-brick-50"><Trash2 className="h-3 w-3" />Remove</button>
							)}
						</div>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}
