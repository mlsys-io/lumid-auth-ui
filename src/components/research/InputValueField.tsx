// An input's value, picked from what the services declare (2026-12-09, operator on the
// Inputs node: "protocol-v1.21 and 1.20 - if so why not choose from dropdown menu?").
//
// InputValueField: a select of the declared values (each with its words, e.g.
// "protocol-v1.21 — RTX 5080 (…)") plus "Other…" for anything else; a plain text box
// when no service lists values. OverridesField: an input that holds several settings
// as one JSON object (Simulate's `overrides`) — one select per declared setting
// ("Max concurrency", "Model", …), with the JSON a fold away.

import { useState } from "react";
import { valueWords, type InputChoice, type ServiceKnob } from "@/lib/measure-service";
import { cn } from "@/lib/utils";

const OTHER = "__other__";

export function InputValueField({ id, value, onChange, choices, unset = "not set — the service's default", className }: {
	id?: string; value: string; onChange: (v: string) => void; choices: InputChoice[];
	/** What an empty value means, as the first option. */ unset?: string; className?: string;
}) {
	const listed = choices.some((c) => String(c.value) === value);
	const [other, setOther] = useState(false);
	if (!choices.length) return <input id={id} value={value} onChange={(e) => onChange(e.target.value)} className={className} />;
	const sel = other || (!listed && value.trim() !== "") ? OTHER : value;
	return (
		<div className="space-y-1" data-input-choices>
			<select id={id} value={sel} onChange={(e) => { if (e.target.value === OTHER) setOther(true); else { setOther(false); onChange(e.target.value); } }}
				className={cn(className, "font-sans")}>
				<option value="">{unset}</option>
				{choices.map((c) => <option key={String(c.value)} value={String(c.value)}>{String(c.value)}{c.words ? ` — ${c.words}` : ""}</option>)}
				<option value={OTHER}>Other…</option>
			</select>
			{sel === OTHER && (
				<input aria-label="Another value" value={value} placeholder="another value" autoFocus={other}
					onChange={(e) => onChange(e.target.value)} className={className} data-input-other />
			)}
		</div>
	);
}

/** `value` is the input's text (a JSON object, "{}" for none set). */
export function OverridesField({ id, value, onChange, knobs, className }: {
	id?: string; value: string; onChange: (v: string) => void; knobs: ServiceKnob[]; className?: string;
}) {
	let obj: Record<string, unknown> | null = null;
	try {
		const p: unknown = value.trim() ? JSON.parse(value) : {};
		obj = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : null;
	} catch { obj = null; }
	const raw = <input id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cn(className, "font-mono")} aria-label="As JSON" />;
	if (!knobs.length) return raw;
	if (!obj) {
		return (
			<div className="space-y-1">
				{raw}
				<p className="text-micro text-brick-700">This isn&apos;t a JSON object ({"{"}&quot;setting&quot;: value{"}"}), so its settings can&apos;t be listed. Fix it or clear it.</p>
			</div>
		);
	}
	const set = (name: string, picked: string) => {
		const next = { ...obj };
		if (picked === "") delete next[name];
		else next[name] = JSON.parse(picked) as unknown;
		onChange(JSON.stringify(next));
	};
	const extra = Object.keys(obj).filter((k) => !knobs.some((x) => x.name === k));
	return (
		<div className="space-y-1.5" data-overrides>
			{knobs.map((k) => {
				const cur = k.name in obj! ? JSON.stringify(obj![k.name]) : "";
				const known = k.values.some((v) => JSON.stringify(v) === cur);
				return (
					<div key={k.name} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-2" data-override={k.name}>
						<label htmlFor={`${id}-${k.name}`} className="truncate text-caption text-ink-800" title={k.about ? `${k.name}: ${k.about}` : k.name}>{k.title}</label>
						<select id={`${id}-${k.name}`} value={cur} onChange={(e) => set(k.name, e.target.value)} className={cn(className, "font-sans")}>
							<option value="">the service&apos;s default</option>
							{k.values.map((v) => {
								const w = valueWords(k.about, v, k.values);
								return <option key={JSON.stringify(v)} value={JSON.stringify(v)}>{String(v)}{w ? ` — ${w}` : ""}</option>;
							})}
							{cur && !known && <option value={cur}>{String(obj![k.name])}</option>}
						</select>
					</div>
				);
			})}
			{extra.length > 0 && <p className="text-micro text-ink-600">Also set: {extra.map((k) => `${k} = ${JSON.stringify(obj![k])}`).join(", ")}</p>}
			<details className="text-micro text-ink-600">
				<summary className="cursor-pointer select-none">Edit as JSON</summary>
				<div className="mt-1">{raw}</div>
			</details>
		</div>
	);
}
