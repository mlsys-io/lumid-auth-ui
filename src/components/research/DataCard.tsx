// DataCard — what data this app uses, and a quiet way to add some (2026-11-30,
// step 2 of building an app from a blank one: "add the exercise data").
//
// An app's `data:` entries are what its workflows read. Before this, adding one
// meant hand-editing the spec, and a data FILE could not be saved at all. Here,
// in place (never a dialog):
//   - Copy from one of your apps: pick an app, then one of its data files (its
//     datasets listing — e.g. MLSys Research's exercise templates); the file is
//     copied into this app, so it keeps working if the other app changes.
//   - Upload a file: a JSON / JSONL / CSV from your computer (≤ 256 KB).
// Either way the file lands in data/sets/<id>.<ext> and a `data:` entry points
// at it ("path:data/sets/<id>.<ext>"), saved together in one spec edit.

import { useEffect, useMemo, useRef, useState } from "react";
import { Database, FileUp, Loader2, Plus, Copy as CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { me, type MeDatasetFileRef } from "@/api/me";
import { useAppGraph } from "@/hooks/useAppGraph";
import { addData, dataIdFrom, type DataEntry } from "@/lib/app-spec";
import { appTitle } from "@/components/workflow/AppCard";
import { cn } from "@/lib/utils";

const MAX_BYTES = 256 * 1024;
const DATA_EXT = /\.(json|jsonl|csv)$/i;
const inputCls = "w-full rounded-md border border-ink-200 bg-card px-2 py-1 text-caption text-ink-900 placeholder:text-ink-500 focus:border-plum-400 focus:outline-none focus:ring-2 focus:ring-plum-400/20";

const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);

/** Where an entry's data comes from, in words. */
function sourceWords(e: DataEntry): string {
	if (e.copied_from) return `copied from ${e.copied_from.split("/")[0] ? appTitle(e.copied_from.split("/")[0]) : e.copied_from}`;
	const src = e.source ?? "";
	if (src.startsWith("path:")) return src.slice(5);
	return src || "no source yet";
}

export default function DataCard({ app, editable, frame = "card", onHide }: {
	app: string; editable: boolean;
	/** "card": a bordered card (the empty research space); "tile": inside a dashboard tile body. */
	frame?: "card" | "tile";
	onHide?: () => void;
}) {
	const graph = useAppGraph(app);
	const saved = graph.graph?.spec.dataEntries ?? [];
	// Entries just saved, shown until the spec (applied by the scheduler a few
	// seconds later) catches up — nothing flickers back.
	const [held, setHeld] = useState<DataEntry[]>([]);
	useEffect(() => { setHeld((h) => h.filter((x) => !saved.some((e) => e.id === x.id))); }, [saved]);
	const entries = [...saved, ...held.filter((x) => !saved.some((e) => e.id === x.id))];
	const [adding, setAdding] = useState(false);
	void onHide;

	const body = (
		<div className="space-y-1.5">
			{entries.length === 0 && !adding && (
				<p className="text-caption text-ink-700">No data yet. Workflows read the data you add here — copy a file from one of your apps, or upload one.</p>
			)}
			{entries.length > 0 && (
				<ul className="space-y-0.5">
					{entries.map((e) => (
						<li key={e.id} className="flex items-baseline gap-1.5 text-caption">
							<Database className="h-3 w-3 flex-shrink-0 translate-y-0.5 text-plum-600" aria-hidden />
							<span className="font-mono text-ink-900">{e.id}</span>
							<span className="min-w-0 truncate text-micro text-ink-600" title={[e.description, sourceWords(e)].filter(Boolean).join(" · ")}>
								{[e.description, sourceWords(e)].filter(Boolean).join(" · ")}
							</span>
						</li>
					))}
				</ul>
			)}
			{adding ? (
				<AddDataForm app={app} taken={entries.map((e) => e.id)} onCancel={() => setAdding(false)}
					onSave={async (entry, file) => {
						await graph.save((t) => addData(t, entry), [file]);
						setHeld((h) => [...h, entry]);
						setAdding(false);
						toast.success(`Added ${entry.id}`, { description: "Saved with the app; workflows can read it now." });
					}} />
			) : editable ? (
				<button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-micro font-medium text-plum-700 hover:underline">
					<Plus className="h-3 w-3" aria-hidden />Add data
				</button>
			) : null}
		</div>
	);
	if (frame === "tile") return body;
	return (
		<div className="rounded-xl border border-ink-200 bg-card px-3 py-2.5 shadow-e1">
			<div className="mb-1 flex items-center gap-1.5">
				<h3 className="eyebrow">Data</h3>
			</div>
			{body}
		</div>
	);
}

function AddDataForm({ app, taken, onSave, onCancel }: {
	app: string; taken: string[];
	onSave: (entry: DataEntry, file: { path: string; content: string }) => Promise<void>;
	onCancel: () => void;
}) {
	const [how, setHow] = useState<"copy" | "upload">("copy");
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// Copy: the user's other apps and the chosen app's data files.
	const [apps, setApps] = useState<Array<{ name: string; title: string }> | null>(null);
	const [fromApp, setFromApp] = useState("");
	const [files, setFiles] = useState<MeDatasetFileRef[] | null>(null);
	const [fromPath, setFromPath] = useState("");
	// Upload: the file read in the browser.
	const [upload, setUpload] = useState<{ name: string; content: string } | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);

	useEffect(() => {
		me.listApps().then((r) => setApps((r.apps ?? []).filter((a) => a.name !== app).map((a) => ({ name: a.name, title: appTitle(a.name) })))).catch(() => setApps([]));
	}, [app]);
	useEffect(() => {
		setFiles(null); setFromPath("");
		if (!fromApp) return;
		let live = true;
		me.appDatasets(fromApp)
			.then((r) => { if (live) setFiles((r.datasets ?? []).flatMap((g) => g.files).filter((f) => DATA_EXT.test(f.name))); })
			.catch(() => { if (live) setFiles([]); });
		return () => { live = false; };
	}, [fromApp]);
	// The name follows the chosen file until typed.
	const [named, setNamed] = useState(false);
	useEffect(() => {
		if (named) return;
		const f = how === "copy" ? fromPath.split("/").pop() : upload?.name;
		if (f) setName(f.replace(DATA_EXT, "").replace(/[_-]+/g, " "));
	}, [fromPath, upload, how, named]);
	const id = useMemo(() => dataIdFrom(name || "data", taken), [name, taken]);

	const pickFile = (f: File | undefined) => {
		setError(null);
		if (!f) return;
		if (!DATA_EXT.test(f.name)) { setError("Choose a .json, .jsonl or .csv file."); return; }
		if (f.size > MAX_BYTES) { setError(`That file is ${kb(f.size)}; the limit is 256 KB.`); return; }
		f.text().then((content) => setUpload({ name: f.name, content })).catch(() => setError("Couldn't read that file."));
	};

	const submit = async () => {
		setError(null);
		setBusy(true);
		try {
			let content = "", ext = "json", copied: string | undefined;
			if (how === "copy") {
				if (!fromApp || !fromPath) throw new Error("Pick an app and one of its files.");
				const f = await me.appDatasetFile(fromApp, fromPath);
				if (f.truncated) throw new Error(`${f.name} is too big to copy here (${kb(f.bytes)}) — download it and upload it instead.`);
				content = f.content;
				ext = (fromPath.match(DATA_EXT)?.[1] ?? "json").toLowerCase();
				copied = `${fromApp}/${fromPath}`;
			} else {
				if (!upload) throw new Error("Choose a file to upload.");
				content = upload.content;
				ext = (upload.name.match(DATA_EXT)?.[1] ?? "json").toLowerCase();
			}
			if (new Blob([content]).size > MAX_BYTES) throw new Error("The file is over 256 KB.");
			if (ext === "json") { try { JSON.parse(content); } catch { throw new Error("That file isn't valid JSON."); } }
			const path = `data/sets/${id}.${ext}`;
			await onSave({ id, source: `path:${path}`, ...(description.trim() ? { description: description.trim() } : {}), ...(copied ? { copied_from: copied } : {}) }, { path, content });
		} catch (e) {
			setError(String((e as Error)?.message ?? e));
		} finally {
			setBusy(false);
		}
	};

	return (
		<form className="space-y-1.5 rounded-lg border border-ink-100 bg-ink-50/60 p-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
			<div className="flex gap-1" role="radiogroup" aria-label="Where the data comes from">
				{([["copy", "From one of your apps", CopyIcon], ["upload", "Upload a file", FileUp]] as const).map(([k, label, Icon]) => (
					<button key={k} type="button" role="radio" aria-checked={how === k} onClick={() => { setHow(k); setError(null); }}
						className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro", how === k ? "bg-ink-800 text-white" : "text-ink-700 hover:bg-ink-100")}>
						<Icon className="h-3 w-3" aria-hidden />{label}
					</button>
				))}
			</div>
			{how === "copy" ? (
				<div className="grid gap-1.5 sm:grid-cols-2">
					<select value={fromApp} onChange={(e) => setFromApp(e.target.value)} className={inputCls} aria-label="App to copy from">
						<option value="">{apps === null ? "Reading your apps…" : "Choose an app…"}</option>
						{(apps ?? []).map((a) => <option key={a.name} value={a.name}>{a.title}</option>)}
					</select>
					<select value={fromPath} onChange={(e) => setFromPath(e.target.value)} disabled={!fromApp} className={inputCls} aria-label="File to copy">
						<option value="">{!fromApp ? "then one of its files" : files === null ? "Reading its data…" : files.length ? "Choose a file…" : "No data files in that app"}</option>
						{(files ?? []).map((f) => <option key={f.path} value={f.path}>{f.path} · {kb(f.bytes)}</option>)}
					</select>
				</div>
			) : (
				<div className="flex items-center gap-2">
					<input ref={fileInput} type="file" accept=".json,.jsonl,.csv,application/json,text/csv" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
					<button type="button" onClick={() => fileInput.current?.click()} className="rounded-md border border-ink-200 bg-card px-2 py-1 text-micro text-ink-800 hover:bg-ink-100">Choose a file…</button>
					<span className="min-w-0 truncate text-micro text-ink-600">{upload ? `${upload.name} · ${kb(new Blob([upload.content]).size)}` : "JSON, JSONL or CSV, up to 256 KB"}</span>
				</div>
			)}
			<div className="grid gap-1.5 sm:grid-cols-2">
				<input value={name} onChange={(e) => { setNamed(true); setName(e.target.value); }} placeholder="Name, e.g. MLSys exercises" className={inputCls} aria-label="Name" />
				<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What's in it (optional)" className={inputCls} aria-label="Description" />
			</div>
			<p className="text-nano text-ink-600">Saved as <span className="font-mono">data/sets/{id}</span> in this app; workflows refer to it as <span className="font-mono">{id}</span>.</p>
			{error && <p role="alert" className="text-micro text-brick-700">{error}</p>}
			<div className="flex items-center gap-2 text-micro">
				<button type="submit" disabled={busy} className="inline-flex items-center gap-1 rounded-md bg-ink-900 px-2 py-0.5 font-medium text-white hover:bg-ink-800 disabled:opacity-50">
					{busy && <Loader2 className="h-3 w-3 animate-spin" />}{busy ? "Saving…" : "Add it"}
				</button>
				<button type="button" onClick={onCancel} className="text-ink-600 hover:text-ink-900 hover:underline">Cancel</button>
			</div>
		</form>
	);
}
