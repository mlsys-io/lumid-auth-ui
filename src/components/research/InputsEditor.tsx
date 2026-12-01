// InputsEditor — the Inputs tab of New / Edit workflow (2026-12-01, operator:
// "need a better way to identify, specify inputs").
//
// What a run can set, one row each: name · kind · default. The rows ARE the
// step graph's top-level `inputs:` (lib/workflow-inputs writes them back,
// comments kept). Names steps read that nobody declared are listed with "Make it
// an input" — before, they were only a red diagnostic on the canvas and no run
// could set them. Run asks for these values; Try it uses the defaults here.

import { useMemo, useState } from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { fieldCls } from "@/components/ui/form-dialog";
import { inputNameProblem, readGraphInputs, undeclaredReads, writeGraphInputs, type InputKind, type WfInput } from "@/lib/workflow-inputs";

const KINDS: Array<{ k: InputKind; label: string; hint: string }> = [
	{ k: "text", label: "Text", hint: "one value, e.g. Singapore" },
	{ k: "number", label: "Number", hint: "one number, e.g. 3" },
	{ k: "list", label: "List", hint: "one value per line — the run does each" },
	{ k: "web", label: "Web data", hint: "an https address lum.id fetches when the run starts (fleet steps have no internet)" },
];

export function InputsEditor({ text, onChange, readOnly }: { text: string; onChange: (text: string) => void; readOnly?: boolean }) {
	// The kind someone picked wins over the one read from the value, so an empty
	// "Number" or "List" doesn't read back as Text while it is being filled in.
	const [picked, setPicked] = useState<Record<string, InputKind>>({});
	const inputs = useMemo(() => readGraphInputs(text).map((x) => (picked[x.name] ? { ...x, kind: picked[x.name] } : x)), [text, picked]);
	const missing = useMemo(() => undeclaredReads(text), [text]);
	const stepIds = useMemo(() => {
		const ids = [...text.matchAll(/^\s*-\s*id:\s*([A-Za-z0-9_.-]+)/gm)].map((m) => m[1]);
		return ids;
	}, [text]);
	const write = (next: WfInput[]) => onChange(writeGraphInputs(text, next));
	const set = (i: number, patch: Partial<WfInput>) => write(inputs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
	const add = (name = "") => write([...inputs, { name: name || freshName(inputs), kind: "text", value: "" }]);

	return (
		<section aria-label="Inputs" className="space-y-3" data-inputs-editor>
			<p className="text-caption text-ink-600">
				What a run can set. <span className="font-medium text-ink-800">Run</span> asks for these values; <span className="font-medium text-ink-800">Try it</span> uses the defaults here. A step reads an input by listing its name in the step's inputs.
			</p>

			{missing.length > 0 && (
				<ul className="space-y-1.5" data-undeclared-inputs>
					{missing.map((m) => (
						<li key={m.name} className="flex flex-wrap items-center gap-2 rounded-lg border border-ember-200 bg-ember-50 px-3 py-2 text-caption text-ink-800">
							<AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 text-ember-700" aria-hidden />
							<span className="min-w-0 flex-1">
								<span className="font-mono">{m.readBy.join(", ")}</span> {m.readBy.length === 1 ? "reads" : "read"} <span className="font-mono font-medium">{m.name}</span>, which isn't a step or an input — no run can set it.
							</span>
							{!readOnly && (
								<button type="button" onClick={() => add(m.name)} data-make-input={m.name}
									className="rounded-md border border-ember-300 bg-card px-2 py-0.5 text-caption font-medium text-ember-800 hover:bg-ember-100">
									Make it an input
								</button>
							)}
						</li>
					))}
				</ul>
			)}

			{inputs.length === 0 && missing.length === 0 && (
				<p className="rounded-lg border border-dashed border-ink-200 px-3 py-3 text-caption text-ink-600">
					No inputs: every run does the same thing. Add one when a run should take a value — a city, a date, a list of cases.
				</p>
			)}

			{inputs.length > 0 && (
				<div className="overflow-hidden rounded-lg border border-ink-200">
					<div className="hidden grid-cols-[10rem_8rem_minmax(0,1fr)_2rem] gap-2 border-b border-ink-100 bg-ink-50 px-3 py-1.5 text-micro font-medium uppercase tracking-wide text-ink-600 sm:grid">
						<span>Name</span><span>Kind</span><span>Default</span><span />
					</div>
					<ul className="divide-y divide-ink-100">
						{inputs.map((inp, i) => {
							const problem = inputNameProblem(inp.name, [...stepIds, ...inputs.filter((_, j) => j !== i).map((x) => x.name)]);
							const kind = KINDS.find((k) => k.k === inp.kind)!;
							return (
								<li key={i} className="grid grid-cols-1 gap-2 px-3 py-2 sm:grid-cols-[10rem_8rem_minmax(0,1fr)_2rem] sm:items-start" data-input-row={inp.name}>
									<div>
										{/* Committed on blur: an emptied name mid-typing would drop the row. */}
										<input key={`${i}:${inp.name}`} defaultValue={inp.name} disabled={readOnly}
											onBlur={(e) => {
												const name = e.target.value.trim().replace(/\s+/g, "_");
												if (!name || name === inp.name) { e.target.value = inp.name; return; }
												if (picked[inp.name]) setPicked((p) => ({ ...p, [name]: p[inp.name] }));
												set(i, { name });
											}}
											onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
											aria-label="Input name" placeholder="name" className={cn(fieldCls, "py-1.5 font-mono", problem && "border-brick-300")} />
										{problem && <p className="mt-1 text-micro text-brick-700">{problem}</p>}
									</div>
									<select value={inp.kind} disabled={readOnly} onChange={(e) => { const k = e.target.value as InputKind; setPicked((p) => ({ ...p, [inp.name]: k })); set(i, { kind: k }); }}
										aria-label={`Kind of ${inp.name || "this input"}`} title={kind.hint} className={cn(fieldCls, "py-1.5")}>
										{KINDS.map((k) => <option key={k.k} value={k.k}>{k.label}</option>)}
									</select>
									<div>
										{inp.kind === "list" ? (
											<textarea value={inp.value} disabled={readOnly} rows={Math.min(6, Math.max(2, inp.value.split("\n").length))}
												onChange={(e) => set(i, { value: e.target.value })} aria-label={`Default of ${inp.name || "this input"}`}
												placeholder={"Paris\nOslo"} className={cn(fieldCls, "py-1.5 font-mono")} />
										) : (
											<input value={inp.value} disabled={readOnly} onChange={(e) => set(i, { value: e.target.value })}
												inputMode={inp.kind === "number" ? "decimal" : undefined}
												aria-label={`Default of ${inp.name || "this input"}`}
												placeholder={inp.kind === "web" ? "https://api.example.com/…" : inp.kind === "number" ? "3" : "Singapore"}
												className={cn(fieldCls, "py-1.5", inp.kind === "web" && "font-mono")} />
										)}
										<p className="mt-1 text-micro text-ink-600">{kind.hint}</p>
									</div>
									{!readOnly && (
										<button type="button" onClick={() => write(inputs.filter((_, j) => j !== i))} aria-label={`Remove ${inp.name || "this input"}`}
											className="justify-self-start rounded p-1.5 text-ink-600 hover:text-brick-700 sm:justify-self-end">
											<Trash2 className="h-3.5 w-3.5" />
										</button>
									)}
								</li>
							);
						})}
					</ul>
				</div>
			)}

			{!readOnly && (
				<button type="button" onClick={() => add()} data-add-input
					className="inline-flex items-center gap-1 text-caption font-medium text-gold-700 hover:text-gold-800">
					<Plus className="h-3.5 w-3.5" />Add input
				</button>
			)}
		</section>
	);
}

function freshName(taken: WfInput[]): string {
	const names = new Set(taken.map((t) => t.name));
	for (let n = 1; ; n++) {
		const name = n === 1 ? "input" : `input_${n}`;
		if (!names.has(name)) return name;
	}
}
