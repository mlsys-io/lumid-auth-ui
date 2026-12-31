// app-template — New app from a template, in ONE form (Round 12, 2026-12-14, operator: "a fresh user builds an MBB
// analyst agent and keeps improving it"; "ease of use is a goal too"). A published app may offer templates
// (GET /me/app-templates); each declares its own form:
//
//   {id, app, owner, title, about, dir, data, fields: [{name, label, default, choices?}]}
//
// `name` is a path into the new app's spec ("title", "agents.analyst.title", "agents.analyst.model"). The form is
// drawn FROM `fields` — nothing here knows any one template — and New app sends
// `{name, title, template: {app, owner, id}, fields: {<path>: value}}`.

import { appNameFrom, newAppProblems } from "./new-app";

export interface TemplateChoice { value: string; label: string }
export interface TemplateField { name: string; label: string; default: string; choices: TemplateChoice[] }
export interface AppTemplate { id: string; app: string; owner?: string; title: string; about: string; dir?: string; data?: unknown; fields: TemplateField[]; /** Publish the new app privately at once: it is worked on through its git repository. */ privateRepo?: boolean }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const s = (v: unknown): string => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** A model id in words: "claude-sonnet-4-6" → "Claude Sonnet 4.6" (anything else is shown as it is). */
function modelWords(model: string): string {
	const m = model.trim().match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?$/i);
	if (!m) return model.trim();
	return `Claude ${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}

/** A choice's words: its label, else a model id in words, else the value. */
function choiceOf(c: unknown): TemplateChoice | null {
	if (c == null) return null;
	if (typeof c === "object") {
		const o = obj(c);
		const value = s(o.value ?? o.id).trim();
		return value ? { value, label: s(o.label ?? o.title).trim() || modelWords(value) } : null;
	}
	const value = s(c).trim();
	return value ? { value, label: modelWords(value) } : null;
}

/** The templates in one shape (malformed ones left out). */
export function asTemplates(raw: unknown): AppTemplate[] {
	const r = obj(raw);
	const list = Array.isArray(raw) ? raw : Array.isArray(r.templates) ? r.templates : [];
	return list.map(obj).flatMap((t): AppTemplate[] => {
		const id = s(t.id).trim(), app = s(t.app).trim();
		if (!id || !app) return [];
		const fields = (Array.isArray(t.fields) ? t.fields : []).map(obj).flatMap((f): TemplateField[] => {
			const name = s(f.name).trim();
			if (!name) return [];
			return [{ name, label: s(f.label).trim() || name, default: s(f.default), choices: (Array.isArray(f.choices) ? f.choices : []).map(choiceOf).filter((c): c is TemplateChoice => !!c) }];
		});
		return [{ id, app, ...(s(t.owner).trim() ? { owner: s(t.owner).trim() } : {}), title: s(t.title).trim() || id, about: s(t.about).trim(), ...(s(t.dir).trim() ? { dir: s(t.dir).trim() } : {}), ...(t.data != null ? { data: t.data } : {}), fields, ...(t.private_repo === true ? { privateRepo: true } : {}) }];
	});
}

/** A long text (a prompt) goes under More, prefilled; so does anything past the first four. */
export function isLongField(f: TemplateField): boolean {
	return /(^|\.)prompt$/i.test(f.name) || f.default.length > 160 || f.default.includes("\n");
}

/** The form's two parts: at most four fields on show (the title first), the rest under More. */
export function templateFieldsShown(t: AppTemplate): { main: TemplateField[]; more: TemplateField[] } {
	const short = t.fields.filter((f) => !isLongField(f));
	const ordered = [...short.filter((f) => f.name === "title"), ...short.filter((f) => f.name !== "title")];
	return { main: ordered.slice(0, 4), more: [...ordered.slice(4), ...t.fields.filter(isLongField)] };
}

/** Each field's starting value: its default, else its first choice. */
export function templateDefaults(t: AppTemplate): Record<string, string> {
	return Object.fromEntries(t.fields.map((f) => [f.name, f.default || f.choices[0]?.value || ""]));
}

/** The app's title from the form (the "title" field, else the template's title). */
export const templateTitle = (t: AppTemplate, values: Record<string, string>) => (values.title ?? "").trim() || t.title;

/** Why Create is off, in words (empty = it can go). */
export function templateProblems(t: AppTemplate, values: Record<string, string>, name: string, taken: Iterable<string> = []): string[] {
	const out = newAppProblems({ title: templateTitle(t, values), name, summary: "" }, taken);
	for (const f of t.fields) {
		const v = (values[f.name] ?? "").trim();
		if (!v) out.push(`${f.label} is empty.`);
		else if (f.choices.length && !f.choices.some((c) => c.value === v)) out.push(`${f.label}: pick one of the choices.`);
	}
	return out;
}

/** The request New app sends. Only the fields the template declares travel, as strings. */
export function templateBody(t: AppTemplate, values: Record<string, string>, name: string): { name: string; title: string; template: { app: string; owner?: string; id: string }; fields: Record<string, string> } {
	return {
		name: name.trim(), title: templateTitle(t, values),
		template: { app: t.app, ...(t.owner ? { owner: t.owner } : {}), id: t.id },
		fields: Object.fromEntries(t.fields.map((f) => [f.name, (values[f.name] ?? "").trim()])),
	};
}

/** The id the title gives (shown small; editable under More). */
export const templateAppName = (t: AppTemplate, values: Record<string, string>, taken: Iterable<string>) => appNameFrom(templateTitle(t, values), taken);

/** How much the form asks of a person who keeps every default: fields on show, fields they must type. */
export function templateEffort(t: AppTemplate): { shown: number; mustType: number } {
	const { main } = templateFieldsShown(t);
	return { shown: main.length, mustType: main.filter((f) => !f.default && !f.choices.length).length };
}
