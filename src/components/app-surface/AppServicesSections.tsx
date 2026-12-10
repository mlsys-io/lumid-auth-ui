// Manage → "Services this app uses" and "Services it offers" (2026-12-10,
// Phase 2 of Services). Uses = the spec's `services:` (an alias for another
// app's service, with this app's setup — real inputs of the service; what it
// leaves out comes from the service's own default). Offers = modules that run
// on a Lumid executor or declare a supply; identity registers them on publish
// and keeps ONE line each. A section with nothing in it renders nothing.
// Words: lib/app-services (tested). Setup edits are comment-preserving spec
// edits through Manage's mutate (base_sha, one retry on 1409).

import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Gauge, Pause, Play, Plug, SlidersHorizontal, Store } from "lucide-react";
import type { parseDocument } from "yaml";
import { me } from "@/api/me";
import { Button } from "@/components/ui/button";
import { FormDialog, FormFooter, Field, fieldCls } from "@/components/ui/form-dialog";
import { LimitsDialog, PauseDialog } from "@/components/services/ServiceControls";
import { plainCause } from "@/lib/activity";
import { cn } from "@/lib/utils";
import {
	catalogRowFor, executorWords, offerRow, offerStatusWords, servicesOffered, servicesUsed, setupFields, setupFromFields,
	setupWords, useWords, type CatalogRow, type ServiceOffer, type ServiceUse, type SetupField,
} from "@/lib/app-services";
import { appTitleOf, fieldLabel, type ServiceDetail } from "@/lib/service-line";
import { ManageSection } from "./ManageSection";

type Doc = ReturnType<typeof parseDocument>;
/** Manage's spec edit; resolves false when it failed (it has said why). */
type Mutate = (fn: (d: Doc) => void, okMsg: string) => Promise<boolean>;

/** /me/services' app rows; null while reading or when identity can't be reached (then nothing busy is said). */
function useCatalog(): { rows: CatalogRow[] | null; reload: () => void } {
	const [rows, setRows] = useState<CatalogRow[] | null>(null);
	const [tick, setTick] = useState(0);
	useEffect(() => {
		let live = true;
		me.services().then((r) => { if (live) setRows(r.apps ?? []); }).catch(() => { if (live) setRows(null); });
		return () => { live = false; };
	}, [tick]);
	return { rows, reload: useCallback(() => setTick((n) => n + 1), []) };
}

export default function AppServicesSections({ app, spec, readOnly, saving, mutate }: {
	app: string; spec: Record<string, unknown> | null; readOnly: boolean; saving: boolean; mutate: Mutate;
}) {
	const uses = servicesUsed(spec);
	const offers = servicesOffered(spec);
	const { rows, reload } = useCatalog();
	if (!uses.length && !offers.length) return null;
	return (
		<>
			{uses.length > 0 && <UsesSection uses={uses} rows={rows} spec={spec} readOnly={readOnly} saving={saving} mutate={mutate} />}
			{offers.length > 0 && <OffersSection app={app} offers={offers} rows={rows} onChanged={reload} />}
		</>
	);
}

function UsesSection({ uses, rows, spec, readOnly, saving, mutate }: {
	uses: ServiceUse[]; rows: CatalogRow[] | null; spec: Record<string, unknown> | null; readOnly: boolean; saving: boolean; mutate: Mutate;
}) {
	const [editing, setEditing] = useState<ServiceUse | null>(null);
	return (
		<ManageSection icon={<Plug className="h-3.5 w-3.5" />} title="Services this app uses" data-services-uses
			hint="Other apps' services its workflows measure with, under this app's name for each. Its setup fills only what a step leaves out.">
			<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
				{uses.map((u) => {
					const row = catalogRowFor(u.use, rows);
					return (
						<li key={u.alias} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2" data-service-use={u.alias}>
							<div className="min-w-[12rem] flex-1">
								<div className="text-meta font-medium text-ink-800">{useWords(u, row)}</div>
								<div className="text-micro text-ink-600">{setupWords(u.setup)}</div>
							</div>
							<Button type="button" size="sm" variant="secondary" disabled={readOnly || saving} onClick={() => setEditing(u)}>
								<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />Setup
							</Button>
						</li>
					);
				})}
			</ul>
			{editing && (
				<SetupDialog use={editing} row={catalogRowFor(editing.use, rows)} bare={typeof (spec?.services as Record<string, unknown> | undefined)?.[editing.alias] === "string"}
					mutate={mutate} onClose={() => setEditing(null)} />
			)}
		</ManageSection>
	);
}

/** Change one used service's setup. Fields: what this app sets, then the
 *  service's own defaults (blank = the default applies), plus any other input
 *  the service takes. */
function SetupDialog({ use, row, bare, mutate, onClose }: {
	use: ServiceUse; row: CatalogRow | null; bare: boolean; mutate: Mutate; onClose: () => void;
}) {
	const [detail, setDetail] = useState<ServiceDetail | null>(null);
	const [fields, setFields] = useState<SetupField[]>(() => setupFields(use.setup));
	const [adding, setAdding] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		if (!row) return;
		let live = true;
		me.serviceDetail(row.id).then((d) => {
			if (!live) return;
			setDetail(d);
			setFields((cur) => {
				const have = new Set(cur.map((f) => f.name));
				return [...cur, ...setupFields({}, d.default_setup).filter((f) => !have.has(f.name))];
			});
		}).catch(() => { /* no detail: edit what the app sets */ });
		return () => { live = false; };
	}, [row]);
	const defaults = detail?.default_setup ?? {};
	const more = Object.keys(detail?.inputs ?? {}).filter((k) => !fields.some((f) => f.name === k));

	const save = async () => {
		const { setup, problem } = setupFromFields(fields);
		if (problem || !setup) { setError(problem ?? "Couldn't read the setup"); return; }
		setBusy(true); setError(null);
		try {
			const saved = await mutate((d) => {
				if (bare) d.setIn(["services", use.alias], Object.keys(setup).length ? { use: use.use, setup } : use.use);
				else if (Object.keys(setup).length) d.setIn(["services", use.alias, "setup"], setup);
				else d.deleteIn(["services", use.alias, "setup"]);
			}, `Saved ${use.alias}'s setup.`);
			if (saved) onClose();
		} catch (e) {
			setError(plainCause(String((e as Error)?.message ?? e)));
		} finally {
			setBusy(false);
		}
	};
	const shown = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
	return (
		<FormDialog title={`${use.alias}'s setup`} busy={busy} onClose={onClose} onSubmit={() => void save()}
			description={row ? `${row.title}${row.owner_app ? `, from ${appTitleOf(row.owner_app)}` : ""}. A blank setting takes the service's own; a step's own value always wins.`
				: `${use.use}. A blank setting takes the service's own; a step's own value always wins.`}
			footer={<FormFooter error={error} busy={busy} onCancel={onClose} submit action="Save setup" busyAction="Saving…" />}>
			{fields.length === 0 && <p className="text-caption text-ink-600">This app sets nothing, so the service&apos;s own setup applies.</p>}
			{fields.map((f, i) => {
				const words = detail?.inputs?.[f.name];
				const def = f.name in defaults ? `The service's default: ${shown(defaults[f.name])}` : null;
				const hint = [words, def].filter(Boolean).join(" · ") || undefined;
				const id = `setup-${f.name}`;
				const set = (text: string) => { setFields((cur) => cur.map((x, j) => (j === i ? { ...x, text } : x))); setError(null); };
				return (
					<Field key={f.name} label={f.label} optional htmlFor={id} hint={hint}>
						{f.json
							? <textarea id={id} rows={3} spellCheck={false} className={cn(fieldCls, "resize-y font-mono text-caption")} value={f.text} onChange={(e) => set(e.target.value)} />
							: <input id={id} className={fieldCls} value={f.text} onChange={(e) => set(e.target.value)} />}
					</Field>
				);
			})}
			{more.length > 0 && (
				<Field label="Set another of its inputs" optional htmlFor="setup-more">
					<div className="flex gap-2">
						<select id="setup-more" className={fieldCls} value={adding} onChange={(e) => setAdding(e.target.value)}>
							<option value="">Choose one…</option>
							{more.map((k) => <option key={k} value={k}>{fieldLabel(k)}</option>)}
						</select>
						<Button type="button" size="sm" variant="secondary" disabled={!adding}
							onClick={() => { setFields((cur) => [...cur, ...setupFields({}, { [adding]: "" })]); setAdding(""); }}>Add</Button>
					</div>
				</Field>
			)}
		</FormDialog>
	);
}

function OffersSection({ app, offers, rows, onChanged }: { app: string; offers: ServiceOffer[]; rows: CatalogRow[] | null; onChanged: () => void }) {
	return (
		<ManageSection icon={<Store className="h-3.5 w-3.5" />} title="Services it offers" data-services-offers
			hint={<>Shared with everyone who installs an app that uses them, one line each: each person&apos;s quota first, then first come, first served. <Link to="/studio/research-fleet/services" className="font-medium text-gold-700 hover:underline">All services</Link></>}>
			<ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
				{offers.map((o) => <OfferRow key={o.id} offer={o} row={offerRow(app, o, rows)} onChanged={onChanged} />)}
			</ul>
		</ManageSection>
	);
}

function OfferRow({ offer, row, onChanged }: { offer: ServiceOffer; row: CatalogRow | null; onChanged: () => void }) {
	const [dialog, setDialog] = useState<"limits" | "pause" | null>(null);
	const [resuming, setResuming] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const w = offerStatusWords(offer, row);
	const runs = executorWords(offer.executor);
	const resume = async () => {
		if (!row) return;
		setResuming(true); setError(null);
		try { await me.patchService(row.id, { paused: false }); onChanged(); }
		catch (e) { setError(plainCause(String((e as Error)?.message ?? e))); }
		finally { setResuming(false); }
	};
	return (
		<li className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-3 py-2" data-service-offer={offer.id}>
			<Gauge className="mt-0.5 h-4 w-4 flex-shrink-0 text-gold-700" aria-hidden />
			<div className="min-w-[12rem] flex-1 space-y-0.5">
				<div className="text-meta font-medium text-ink-800">{row?.title ?? offer.title}</div>
				{runs && <div className="text-micro text-ink-600">{runs}</div>}
				<div className={cn("text-caption", row ? "text-ink-800" : "text-ink-600")} data-offer-status>{w.status}</div>
				{w.limits && <div className="text-micro text-ink-600">{w.limits}</div>}
				{error && <div className="text-caption text-brick-700" role="alert">Couldn&apos;t resume it: {error}</div>}
			</div>
			{row?.can_manage && (
				<div className="flex flex-wrap items-center gap-1.5">
					<Button type="button" size="sm" variant="secondary" onClick={() => setDialog("limits")}>
						<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />Limits
					</Button>
					{row.paused ? (
						<Button type="button" size="sm" variant="secondary" disabled={resuming} onClick={() => void resume()}>
							<Play className="h-3.5 w-3.5" aria-hidden />Resume
						</Button>
					) : (
						<Button type="button" size="sm" variant="secondary" onClick={() => setDialog("pause")}>
							<Pause className="h-3.5 w-3.5" aria-hidden />Pause
						</Button>
					)}
				</div>
			)}
			{row && dialog === "limits" && <LimitsDialog service={row} onClose={() => setDialog(null)} onSaved={onChanged} />}
			{row && dialog === "pause" && <PauseDialog service={row} onClose={() => setDialog(null)} onSaved={onChanged} />}
		</li>
	);
}
