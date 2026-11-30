// DataCard — what data this app uses: a list you can open (view / edit) and a
// way to add more (2026-11-30). The forms are pop-ups (DataDialog): "Add data"
// offers the Data Warehouse, one of your apps, an upload, or describing it to
// the chat; clicking an entry shows a preview and lets you edit, replace or
// remove it. Saved entries are held on screen until the scheduler applies the
// spec edit, so nothing flickers back.

import { useEffect, useState } from "react";
import { Database, Plus } from "lucide-react";
import { useAppGraph } from "@/hooks/useAppGraph";
import type { DataEntry } from "@/lib/app-spec";
import { AddDataDialog, DataEntryDialog, sourceWords } from "@/components/research/DataDialog";

export default function DataCard({ app, editable, frame = "card", addClass }: {
	app: string; editable: boolean;
	/** The "Add data" button's look (a setup step colours it with its own hue). */
	addClass?: string;
	/** "card": a bordered card; "tile": inside a dashboard tile body; "bare": no frame, no heading. */
	frame?: "card" | "tile" | "bare";
}) {
	const graph = useAppGraph(app);
	const saved = graph.graph?.spec.dataEntries ?? [];
	const [held, setHeld] = useState<DataEntry[]>([]);
	useEffect(() => { setHeld((h) => h.filter((x) => !saved.some((e) => e.id === x.id))); }, [saved]);
	const entries = [...saved, ...held.filter((x) => !saved.some((e) => e.id === x.id))];
	const [adding, setAdding] = useState(false);
	const [open, setOpen] = useState<DataEntry | null>(null);

	const body = (
		<div className="space-y-1.5">
			{entries.length === 0 && (
				<p className="text-caption text-ink-700">No data yet. Data is what your workflows read — link a Data Warehouse table, copy from one of your apps, upload a file, or describe it to the chat.</p>
			)}
			{entries.length > 0 && (
				<ul className="-mx-1 space-y-0.5">
					{entries.map((e) => (
						<li key={e.id}>
							<button type="button" onClick={() => setOpen(e)} className="flex w-full items-baseline gap-1.5 rounded px-1 py-0.5 text-left text-caption hover:bg-ink-50" title="View or edit">
								<Database className="h-3 w-3 flex-shrink-0 translate-y-0.5 text-plum-600" aria-hidden />
								<span className="font-mono text-ink-900">{e.id}</span>
								<span className="min-w-0 truncate text-micro text-ink-600">{[e.description, sourceWords(e)].filter(Boolean).join(" · ")}</span>
								<span className="ml-auto flex-shrink-0 text-micro text-ink-600">›</span>
							</button>
						</li>
					))}
				</ul>
			)}
			{editable && (
				<button type="button" onClick={() => setAdding(true)} data-setup-action="data" className={addClass ?? "inline-flex items-center gap-1 text-micro font-medium text-plum-700 hover:underline"}>
					<Plus className="h-3.5 w-3.5" aria-hidden />Add data
				</button>
			)}
			{adding && <AddDataDialog app={app} taken={entries.map((e) => e.id)} onClose={() => setAdding(false)} onSaved={(e) => setHeld((h) => [...h, e])} />}
			{open && <DataEntryDialog app={app} entry={open} editable={editable} onClose={() => setOpen(null)} />}
		</div>
	);
	if (frame !== "card") return body;
	return (
		<div className="rounded-xl border border-ink-200 bg-card px-3 py-2.5 shadow-e1">
			<h3 className="eyebrow mb-1">Data</h3>
			{body}
		</div>
	);
}
